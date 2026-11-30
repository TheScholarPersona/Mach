/**
 * Zeitstrahl und Verlauf (Stufe G2, ADR-0031): Journal-Einträge → lesbare Einträge mit Titel, Feldnamen und Werten.
 * Rein lesend; Daten kommen aus der Data Engine (SQL nur dort, Regel 3).
 */
import { decodeFileRef } from '@forge/field-types';
import type { SqlTx } from '@forge/ports';
import { journalEvents, recordChanges, recordLabels, recordStates, type AppModel, type JournalEvent, type TableModel, type TimelineKind } from '@forge/data-engine';
import { markdownPlainText } from '@forge/view-model';

export type RecordState = 'alive' | 'trash' | 'gone';

export interface TimelineItem extends Omit<JournalEvent, 'fields'> {
  appName: string;
  tableName: string | null;
  /** Aktueller Anzeigename des Eintrags (auch im Papierkorb); null bei Veröffentlichungen. */
  title: string | null;
  /** Zustand des Eintrags heute. */
  state: RecordState | null;
  fields: { id: string; label: string }[];
}

export interface TimelineQuery {
  appId?: string;
  kinds?: TimelineKind[];
  /** Weiterblättern: `next` der vorigen Seite. */
  before?: number;
  limit?: number;
}

export async function buildTimeline(tx: SqlTx, models: readonly AppModel[], q: TimelineQuery): Promise<{ items: TimelineItem[]; next: number | null }> {
  const byApp = new Map(models.map((m) => [m.def.app.id, m] as const));
  const appIds = q.appId ? (byApp.has(q.appId) ? [q.appId] : []) : [...byApp.keys()];
  const limit = Math.min(Math.max(q.limit ?? 60, 1), 200);
  const events = await journalEvents(tx, { appIds, ...(q.kinds ? { kinds: q.kinds } : {}), ...(q.before !== undefined ? { beforeSeq: q.before } : {}), limit: limit + 1 });
  const page = events.slice(0, limit);
  // Titel und Zustand je Tabelle gesammelt abfragen
  const idsByTable = new Map<string, { tm: TableModel; ids: Set<string> }>();
  for (const e of page) {
    if (!e.tableId || !e.recordId) continue;
    const tm = byApp.get(e.appId)?.tables.get(e.tableId);
    if (!tm) continue;
    const entry = idsByTable.get(e.tableId) ?? { tm, ids: new Set<string>() };
    entry.ids.add(e.recordId);
    idsByTable.set(e.tableId, entry);
  }
  const titles = new Map<string, string>();
  const states = new Map<string, RecordState>();
  for (const [tableId, { tm, ids }] of idsByTable) {
    const list = [...ids];
    const labels = await recordLabels(tx, tm, list);
    const st = await recordStates(tx, tm, list);
    for (const id of list) {
      titles.set(`${tableId}:${id}`, labels[id] ?? '(endgültig gelöscht)');
      states.set(`${tableId}:${id}`, st.get(id) ?? 'gone');
    }
  }
  const items = page.map((e): TimelineItem => {
    const m = byApp.get(e.appId);
    const tm = e.tableId ? m?.tables.get(e.tableId) : undefined;
    const key = `${e.tableId}:${e.recordId}`;
    return {
      ...e,
      appName: m?.def.app.name ?? e.appId,
      tableName: tm?.table.name ?? null,
      title: e.recordId ? (titles.get(key) ?? '(unbekannt)') : null,
      state: e.recordId ? (states.get(key) ?? 'gone') : null,
      fields: e.fields.map((id) => ({ id, label: tm?.fields.get(id)?.field.label ?? id })).filter((f) => !tm?.fields.get(f.id)?.field.archived),
    };
  });
  return { items, next: events.length > limit ? page[page.length - 1]!.seq : null };
}

export interface FieldChange {
  fieldId: string;
  label: string;
  /** Anzeigewert vorher (nur bei Änderungen) und nachher; '' = leer. */
  before?: string;
  after: string;
}

export interface HistoryEntry {
  seq: number;
  at: string;
  actor: string;
  txId: string;
  kind: Exclude<TimelineKind, 'definition.publish'>;
  changes: FieldChange[];
}

export interface RecordHistory {
  title: string;
  state: RecordState;
  entries: HistoryEntry[];
}

/** Anzeigewert einer JSON-Zelle aus dem Journal (gleiche Formatierung wie in der Oberfläche). */
function display(tm: TableModel, fieldId: string, json: unknown, refLabels: Record<string, string>): string {
  const fm = tm.fields.get(fieldId);
  if (!fm || json === null || json === undefined) return '';
  const f = fm.field;
  if (f.type === 'reference') return typeof json === 'string' ? (refLabels[json] ?? '(gelöscht)') : '';
  if (f.type === 'file' || f.type === 'image') return Array.isArray(json) ? json.map((r) => (typeof r === 'string' ? (decodeFileRef(r)?.name ?? '?') : '?')).join(', ') : '';
  const v = fm.module.fromJson(json, fm.spec);
  if (!v.ok || v.value === null) return '';
  if (f.type === 'long_text' && typeof v.value === 'string') return f.options?.format === 'markdown' ? markdownPlainText(v.value, 200) : v.value.length > 200 ? `${v.value.slice(0, 199)}…` : v.value;
  if (f.type === 'boolean') return v.value ? 'Ja' : 'Nein';
  return fm.module.format(v.value, fm.spec, { locale: 'de-DE' });
}

export async function buildRecordHistory(tx: SqlTx, model: AppModel, tm: TableModel, recordId: string): Promise<RecordHistory> {
  const raw = await recordChanges(tx, tm.table.id, recordId, 200);
  // Verknüpfte Einträge (vorher/nachher) gesammelt benennen
  const refIds = new Map<string, Set<string>>();
  for (const c of raw)
    for (const [fid, v] of [...Object.entries(c.values), ...Object.entries(c.before)]) {
      if (tm.fields.get(fid)?.field.type !== 'reference' || typeof v !== 'string') continue;
      const target = [...model.relations.values()].find((r) => r.from.fieldId === fid)?.to.tableId;
      if (!target) continue;
      refIds.set(target, (refIds.get(target) ?? new Set()).add(v));
    }
  const refLabels: Record<string, string> = {};
  for (const [tableId, ids] of refIds) {
    const ttm = model.tables.get(tableId);
    if (ttm) Object.assign(refLabels, await recordLabels(tx, ttm, [...ids]));
  }
  const entries = raw.map((c): HistoryEntry => ({
    seq: c.seq,
    at: c.at,
    actor: c.actor,
    txId: c.txId,
    kind: c.kind,
    changes: Object.entries(c.values)
      .filter(([fid]) => tm.fields.has(fid) && !tm.fields.get(fid)!.field.archived)
      .map(([fid, v]) => ({
        fieldId: fid,
        label: tm.fields.get(fid)!.field.label,
        ...(c.kind === 'record.update' ? { before: display(tm, fid, c.before[fid], refLabels) } : {}),
        after: display(tm, fid, v, refLabels),
      }))
      .filter((x) => c.kind !== 'record.insert' || x.after !== ''),
  }));
  const title = (await recordLabels(tx, tm, [recordId]))[recordId] ?? '(endgültig gelöscht)';
  const state = (await recordStates(tx, tm, [recordId])).get(recordId) ?? 'gone';
  return { title, state, entries };
}
