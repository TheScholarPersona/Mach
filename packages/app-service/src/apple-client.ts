/**
 * Durchgang des Abgleichs mit Apple Kalender, Erinnerungen und Kontakten (ADR-0106): Hilfsprogramm fragen, planen (apple-sync.ts), auf der
 * Apple-Seite schreiben und danach hier alles in EINER Transaktion je Verknüpfung – Einträge und Zuordnung gemeinsam.
 * Bricht es dazwischen ab, erkennt der nächste Durchgang die schon geschriebenen Einträge an Titel und Tag wieder.
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';
import type { JsonCell } from '@forge/field-types';
import type { SqlTx } from '@forge/ports';
import {
  createRecord, deleteExternalPair, getRecord, inWriteTransaction, listExternalPairs, moveExternalPair, saveExternalPair, updateRecord,
  type AppModel, type RecordData, type TableModel, type Workspace, type WriteContext,
} from '@forge/data-engine';
import {
  appleChange, appleFieldsProblem, APPLE_BATCH, APPLE_FUTURE_DAYS, APPLE_MAX_RECORDS, APPLE_PAST_DAYS, APPLE_SERIES_DAYS, clipConflicts, deletesNeedConfirm, parseAppleItems, planAppleSync, recordPatch, sharedFromApple, sharedFromRecord,
  type AppleConflict, type AppleItem, type AppleLink, type AppleLinkReport, type ApplePlan, type AppleReport, type LocalEntry, type Pair, type Shared, type SharedKey,
} from './apple-sync.ts';
import { shiftDay } from './nexus-personal.ts';
import type { FieldValues } from './types.ts';

export interface AppleDeps {
  ws: Workspace;
  actor: string;
  today: string;
  model(appId: string): Promise<AppModel>;
  records(model: AppModel, tm: TableModel): Promise<RecordData[]>;
  /** Aufruf des Hilfsprogramms (Pfad unter /apple/v1). */
  request(path: string, body: unknown): Promise<Result<unknown>>;
  /** JSON-Werte in geprüfte Feldwerte wandeln (Standardwerte und Pflichtfelder bei neuen Einträgen). */
  prepare(tm: TableModel, values: Record<string, JsonCell>, mode: 'create' | 'update'): Result<FieldValues>;
  remove(tx: SqlTx, ctx: WriteContext, model: AppModel, tm: TableModel, recordId: string): Promise<void>;
  committed(txId: string): Promise<void>;
}

interface LinkState {
  link: AppleLink;
  model: AppModel;
  tm: TableModel;
  pairs: Pair[];
  records: Map<string, RecordData>;
  locals: Map<string, LocalEntry>;
  remotes: Map<string, AppleItem>;
  gone: Set<string>;
  /** Bei Apple in eine andere verknüpfte Liste derselben Tabelle verschoben. */
  moved: { externalId: string; recordId: string; to: AppleLink }[];
  plan: ApplePlan;
  report: AppleLinkReport;
}

const emptyReport = (link: AppleLink): AppleLinkReport => ({ linkId: link.id, listTitle: link.listTitle, createdHere: 0, updatedHere: 0, deletedHere: 0, createdThere: 0, updatedThere: 0, deletedThere: 0, readOnly: 0, problems: [] });

const jsonOf = (tm: TableModel, r: RecordData): Record<string, JsonCell> => {
  const out: Record<string, JsonCell> = {};
  for (const [id, v] of Object.entries(r.values)) {
    const m = tm.fields.get(id);
    if (m && v !== null) out[id] = m.module.toJson(v, m.spec);
  }
  return out;
};

const REASONS: Record<string, string> = {
  item_missing: 'gibt es bei Apple nicht mehr',
  item_moved: 'liegt bei Apple in einem anderen Kalender, einer anderen Liste oder einem anderen Adressbuch',
  item_locked: 'ist bei Apple nur lesbar (Serie oder Termin mit Teilnehmern)',
};

async function gather(d: AppleDeps, link: AppleLink, all: readonly AppleLink[]): Promise<Result<LinkState>> {
  let model: AppModel;
  try {
    model = await d.model(link.appId);
  } catch {
    return err(forgeError('apple.target', 'Die App gibt es nicht mehr'));
  }
  const tm = model.tables.get(link.tableId);
  const problem = appleFieldsProblem(link.kind, link.fields, tm?.table);
  if (!tm || problem) return err(forgeError('apple.target', problem ?? 'Die Tabelle gibt es nicht mehr'));
  const t = tm.table;
  const from = shiftDay(d.today, -APPLE_PAST_DAYS), to = shiftDay(d.today, APPLE_FUTURE_DAYS), seriesTo = shiftDay(d.today, APPLE_SERIES_DAYS);

  const res = await d.request('items', { kind: link.kind, listId: link.listId, from, to, seriesTo });
  if (!res.ok) return res;
  const got = parseAppleItems(res.value, link.kind);
  if (!got.ok) return got;
  if (got.value.truncated) return err(forgeError('apple.too_many', `„${link.listTitle}“ hat zu viele Einträge für den Abgleich`));
  const remotes = new Map(got.value.items.map((i) => [i.id, i]));

  const pairs = (await d.ws.storage.transaction((tx) => listExternalPairs(tx, link.id), 'read')) as Pair[];
  // Fehlt ein bekannter Eintrag im Zeitfenster, erst nachschlagen: verschoben, erledigt oder wirklich gelöscht?
  const missing = pairs.filter((p) => !remotes.has(p.externalId)).map((p) => p.externalId);
  const gone = new Set<string>();
  const moved: LinkState['moved'] = [];
  const single = missing.filter((id) => !id.includes('#'));
  for (const id of missing) {
    const day = id.split('#')[1];
    if (day && day >= from && day <= seriesTo) gone.add(id); // Vorkommen einer Serie fällt innerhalb des Zeitfensters weg
  }
  for (let i = 0; i < single.length; i += 500) {
    const ids = single.slice(i, i + 500);
    const r = await d.request('lookup', { kind: link.kind, ids });
    if (!r.ok) return r;
    const found = parseAppleItems(r.value, link.kind);
    if (!found.ok) return found;
    for (const item of found.value.items) {
      if (item.listId === link.listId) remotes.set(item.id, item);
      const to = all.find((l) => l.id !== link.id && l.kind === link.kind && l.tableId === link.tableId && l.listId === item.listId);
      if (to) moved.push({ externalId: item.id, recordId: pairs.find((p) => p.externalId === item.id)!.recordId, to });
    }
    for (const id of ids) if (!remotes.has(id)) gone.add(id);
  }

  const alive = await d.records(model, tm);
  if (alive.length > APPLE_MAX_RECORDS) return err(forgeError('apple.too_many', `Die Tabelle „${t.name}“ hat zu viele Einträge für den Abgleich (höchstens ${APPLE_MAX_RECORDS})`));
  const mine = new Set(pairs.map((p) => p.recordId));
  // Mehrere Kalender in einer Tabelle: das Feld „Kalender“/„Liste“ entscheidet, ohne Angabe der erste beschreibbare
  const siblings = all.filter((l) => l.tableId === link.tableId && l.kind === link.kind);
  const first = siblings.find((l) => l.writable && l.direction !== 'import')?.id === link.id;
  const paired = new Set<string>();
  for (const s of siblings) if (s.id !== link.id) for (const p of await d.ws.storage.transaction((tx) => listExternalPairs(tx, s.id), 'read')) paired.add(p.recordId);
  const records = new Map<string, RecordData>();
  const locals = new Map<string, LocalEntry>();
  for (const r of alive) {
    const values = jsonOf(tm, r);
    const list = link.fields.list ? String(values[link.fields.list] ?? '').trim() : '';
    const belongs = list ? list === link.listTitle : first;
    if (!mine.has(r.id) && (paired.has(r.id) || !belongs)) continue;
    records.set(r.id, r);
    locals.set(r.id, { id: r.id, updatedAt: r.updatedAt, list, shared: sharedFromRecord(values, link, t) });
  }
  const plan = planAppleSync({ link, pairs, locals, remotes, gone, shared: (item) => sharedFromApple(item, link, t), from, to });
  return ok({ link, model, tm, pairs, records, locals, remotes, gone, moved, plan, report: { ...emptyReport(link), readOnly: plan.readOnly } });
}

const countPlan = (s: LinkState): void => {
  Object.assign(s.report, {
    createdHere: s.plan.createHere.length, updatedHere: s.plan.updateHere.length, deletedHere: s.plan.deleteHere.length,
    createdThere: s.plan.createThere.length, updatedThere: s.plan.updateThere.length, deletedThere: s.plan.deleteThere.length,
  });
};

interface PushOp {
  op: 'create' | 'update' | 'delete';
  id?: string;
  item?: Record<string, unknown>;
  title: string;
}

/** Auf der Apple-Seite schreiben; liefert je Änderung den neuen Stand oder null (Grund steht im Bericht). */
async function push(d: AppleDeps, s: LinkState, ops: PushOp[], batch = APPLE_BATCH): Promise<({ item: AppleItem | null } | null)[]> {
  const out: ({ item: AppleItem | null } | null)[] = [];
  const problem = (title: string, why: string) => {
    if (s.report.problems.length < 10) s.report.problems.push(`„${title}“: ${why}`);
  };
  for (let i = 0; i < ops.length; i += batch) {
    const part = ops.slice(i, i + batch);
    const r = await d.request('apply', { kind: s.link.kind, listId: s.link.listId, ops: part.map(({ op, id, item }) => ({ op, ...(id ? { id } : {}), ...(item ? { item } : {}) })) });
    if (!r.ok && r.error.code === 'apple.op_invalid') {
      // Ein unzulässiger Eintrag (z. B. zu lange Notiz) darf die übrigen nicht aufhalten: einzeln senden
      if (part.length > 1) out.push(...(await push(d, s, part, 1)));
      else {
        problem(part[0]!.title, r.error.message);
        out.push(null);
      }
      continue;
    }
    if (!r.ok) {
      problem(part[0]!.title, r.error.message);
      while (out.length < ops.length) out.push(null);
      return out;
    }
    const results = ((r.value ?? {}) as { results?: { ok?: unknown; item?: unknown; error?: unknown }[] }).results ?? [];
    for (const [k, o] of part.entries()) {
      const x = results[k];
      const parsed = x?.ok === true && x.item ? parseAppleItems({ items: [x.item] }, s.link.kind) : null;
      if (x?.ok === true && (o.op === 'delete' || (parsed?.ok && parsed.value.items[0]))) out.push({ item: parsed?.ok ? (parsed.value.items[0] ?? null) : null });
      else {
        problem(o.title, REASONS[String(x?.error)] ?? String(x?.error ?? 'keine Antwort'));
        out.push(null);
      }
    }
  }
  return out;
}

async function execute(d: AppleDeps, s: LinkState): Promise<Result<string | null>> {
  const { link, plan, tm, model } = s;
  const t = tm.table;
  const pull = link.direction !== 'export';
  const title = (id: string) => String(s.locals.get(id)?.shared.title ?? s.pairs.find((p) => p.recordId === id)?.base.title ?? '');

  // 1. Apple-Seite
  const created = await push(d, s, plan.createThere.map((c) => ({ op: 'create' as const, title: title(c.recordId), item: appleChange(link, t, null, c.shared, new Set(Object.keys(c.shared) as SharedKey[])) })));
  const updated = await push(d, s, plan.updateThere.map((u) => ({ op: 'update' as const, id: u.item.id, title: title(u.recordId), item: appleChange(link, t, u.item, u.next, new Set(u.changed)) })));
  const removed = await push(d, s, plan.deleteThere.map((p) => ({ op: 'delete' as const, id: p.externalId, title: title(p.recordId) })));

  // 2. Hier: Änderungen und Paare zusammenstellen
  const patches = new Map<string, Shared>();
  const pairs = new Map<string, { externalId: string; base: Shared }>();
  /** Stand nach dem Schreiben bei Apple: was Apple anders ablegt (z. B. ein Ende ergänzt), gilt sofort auch hier. */
  const settle = (recordId: string, item: AppleItem, next: Shared) => {
    const base = { ...next };
    if (pull) {
      const stored = sharedFromApple(item, link, t);
      const diff = Object.fromEntries((Object.keys(stored) as SharedKey[]).filter((k) => k in next && stored[k] !== next[k]).map((k) => [k, stored[k]])) as Shared;
      if (Object.keys(diff).length) patches.set(recordId, { ...patches.get(recordId), ...diff });
      Object.assign(base, diff);
    }
    pairs.set(recordId, { externalId: item.id, base });
  };
  const failedPush = new Set(plan.updateThere.filter((_, i) => !updated[i]).map((u) => u.recordId));
  for (const u of plan.updateHere) if (!failedPush.has(u.recordId)) {
    patches.set(u.recordId, u.patch);
    pairs.set(u.recordId, { externalId: u.item.id, base: u.next });
  }
  for (const p of plan.settle) pairs.set(p.recordId, { externalId: p.externalId, base: p.base });
  plan.createThere.forEach((c, i) => created[i]?.item && settle(c.recordId, created[i]!.item!, c.shared));
  plan.updateThere.forEach((u, i) => updated[i]?.item && settle(u.recordId, updated[i]!.item!, u.next));
  const forget = [...plan.forget, ...plan.deleteThere.filter((_, i) => removed[i])];
  s.report.createdThere = created.filter(Boolean).length;
  s.report.updatedThere = updated.filter(Boolean).length;
  s.report.deletedThere = removed.filter(Boolean).length;
  s.report.updatedHere = 0;
  if (!patches.size && !pairs.size && !forget.length && !plan.createHere.length && !plan.deleteHere.length) return ok(null);

  // 3. Eine Transaktion: Einträge und Zuordnung
  const txId = d.ws.uuid.next();
  const at = d.ws.nowIso();
  let touched = 0;
  const r = await inWriteTransaction(
    d.ws,
    d.actor,
    async (tx, ctx) => {
      /** Inzwischen (während des Netzaufrufs) geändert? Dann beim nächsten Durchgang neu vergleichen. */
      const unchanged = async (id: string): Promise<RecordData | null> => {
        const cur = await getRecord(tx, tm, id);
        return cur && cur.version === s.records.get(id)?.version ? cur : null;
      };
      for (const p of forget) await deleteExternalPair(tx, link.id, p.externalId);
      for (const p of plan.deleteHere) {
        const cur = await getRecord(tx, tm, p.recordId);
        if (cur && cur.version !== s.records.get(p.recordId)?.version) continue;
        if (cur) await d.remove(tx, ctx, model, tm, p.recordId);
        await deleteExternalPair(tx, link.id, p.externalId);
        touched++;
      }
      for (const c of plan.createHere) {
        const values = d.prepare(tm, { ...recordPatch(c.shared, link, t), ...(link.fields.list ? { [link.fields.list]: link.listTitle } : {}) }, 'create');
        if (!values.ok) {
          s.report.createdHere--;
          if (s.report.problems.length < 10) s.report.problems.push(`„${String(c.shared.title ?? '')}“: ${values.error.message}`);
          continue;
        }
        const rec = await createRecord(tx, ctx, tm, values.value, { reload: false });
        await saveExternalPair(tx, link.id, { externalId: c.item.id, recordId: rec.id, base: c.shared }, at);
        touched++;
      }
      for (const [recordId, p] of pairs) {
        const patch = patches.get(recordId);
        const cur = patch ? await unchanged(recordId) : null;
        // Inzwischen geändert: neues Paar trotzdem merken (sonst entstünde bei Apple ein zweiter Eintrag), den Rest später abgleichen
        if (patch && !cur && s.pairs.some((x) => x.recordId === recordId)) continue;
        if (patch && cur) {
          const values = d.prepare(tm, recordPatch(patch, link, t, jsonOf(tm, cur)), 'update');
          if (!values.ok) {
            if (s.report.problems.length < 10) s.report.problems.push(`„${title(recordId)}“: ${values.error.message}`);
            continue;
          }
          if (Object.keys(values.value).length) {
            await updateRecord(tx, ctx, tm, recordId, values.value, cur.version);
            s.report.updatedHere++;
            touched++;
          }
        }
        await saveExternalPair(tx, link.id, { externalId: p.externalId, recordId, base: p.base }, at);
      }
    },
    tm,
    { txId },
  );
  if (!r.ok) return r;
  if (!touched) return ok(null);
  await d.committed(txId);
  return ok(txId);
}

/** Verschobene Einträge behalten ihren Eintrag hier (Verknüpfungen, eigene Felder): nur Zuordnung und Listenname ziehen um. */
async function moveBetweenLists(d: AppleDeps, states: readonly LinkState[]): Promise<string[]> {
  const txIds: string[] = [];
  for (const s of states) {
    if (!s.moved.length) continue;
    const txId = d.ws.uuid.next();
    const r = await inWriteTransaction(d.ws, d.actor, async (tx, ctx) => {
      for (const m of s.moved) {
        await moveExternalPair(tx, s.link.id, m.to.id, m.externalId);
        const cur = m.to.fields.list ? await getRecord(tx, s.tm, m.recordId) : null;
        if (cur) await updateRecord(tx, ctx, s.tm, m.recordId, { [m.to.fields.list!]: m.to.listTitle } as FieldValues, cur.version);
      }
    }, s.tm, { txId });
    if (r.ok) txIds.push(txId);
  }
  return txIds;
}

/** Ein Durchgang über alle Verknüpfungen. `dryRun` ändert nichts und zeigt, was geschähe. */
export async function runAppleSync(d: AppleDeps, links: readonly AppleLink[], opts: { dryRun?: boolean; confirmDeletes?: boolean; moved?: string[] } = {}): Promise<AppleReport> {
  const report: AppleReport = { at: d.ws.nowIso(), executed: false, links: [], conflicts: [], txIds: [...(opts.moved ?? [])] };
  const states: LinkState[] = [];
  for (const link of links) {
    const s = await gather(d, link, links);
    if (!s.ok) {
      report.links.push({ ...emptyReport(link), problems: [s.error.message] });
      continue;
    }
    countPlan(s.value);
    states.push(s.value);
    report.links.push(s.value.report);
    const label = (key: SharedKey) => s.value.tm.fields.get(link.fields[key] ?? '')?.field.label ?? key;
    report.conflicts.push(...s.value.plan.conflicts.map((c): AppleConflict => ({ linkId: link.id, title: c.title, field: label(c.key), kept: c.kept, lost: c.lost })));
  }
  report.conflicts = clipConflicts(report.conflicts);
  if (!opts.dryRun && !opts.moved && states.some((s) => s.moved.length)) {
    const txIds = await moveBetweenLists(d, states);
    for (const id of txIds) await d.committed(id);
    return runAppleSync(d, links, { ...opts, moved: txIds });
  }
  const here = states.reduce((n, s) => n + s.plan.deleteHere.length, 0), there = states.reduce((n, s) => n + s.plan.deleteThere.length, 0);
  if (deletesNeedConfirm(here, there) && !opts.confirmDeletes) return { ...report, confirmDeletes: { here, there } };
  if (opts.dryRun) return report;
  for (const s of states) {
    const r = await execute(d, s);
    if (!r.ok) Object.assign(s.report, { ...emptyReport(s.link), problems: [...s.report.problems, r.error.message] });
    else if (r.value) report.txIds.push(r.value);
  }
  return { ...report, executed: true };
}
