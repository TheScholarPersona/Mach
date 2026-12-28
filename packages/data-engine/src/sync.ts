/**
 * Synchronisation über ein Operationsprotokoll (ADR-0013, umgesetzt in ADR-0082, docs/architecture/06 §3).
 *
 * Ausgehend: noch nicht synchronisierte Journal-Einträge der synchronisierbaren Arten (Datensätze, Definitionen, App-Löschung).
 * Eingehend: Operationen anderer Geräte werden hier angewendet – feldweise „letzter Schreiber gewinnt“ nach HLC,
 * der unterlegene Wert wird als Konflikt protokolliert; Löschen und Wiederherstellen entscheidet ebenfalls der HLC
 * (eigener Zeitstempel `_del`), Änderungen an gelöschten Einträgen heben das Löschen nicht auf.
 * Operationen, die (noch) nicht passen – unbekannte Tabelle/Feld, fehlender Datensatz, fehlende Verknüpfung oder Datei –
 * werden zurückgestellt und nach jedem Abruf erneut versucht. Übernommene Einträge landen mit ihrer ursprünglichen
 * op_id, ihrem HLC und ihrem Gerät im Journal (Undo, Verlauf, Duplikaterkennung).
 */
import { blobsOf } from '@forge/field-types';
import { forgeError, type ForgeError } from '@forge/foundation';
import type { SqlTx, SqlValue } from '@forge/ports';
import { deleteApp } from './delete-app.ts';
import { writeJournal, type RemoteOrigin, type WriteContext } from './journal.ts';
import { applyMigration, planMigration } from './migration/apply.ts';
import type { MigrationPlan } from './migration/plan.ts';
import type { AppModel, FieldModel, TableModel } from './model.ts';
import { createApp, loadActiveApp } from './publish.ts';
import { linkIds, rowToRecord, selectList, writeLinks } from './records.ts';
import { q } from './sql.ts';
import { fail, inWriteTransaction } from './write.ts';
import type { Workspace } from './workspace.ts';

/** Journal-Arten, die zwischen Geräten übertragen werden. HTML-Apps, Vorlagen, Einstellungen und App-Verweise bleiben lokal [OFFEN]. */
export const SYNC_KINDS = ['record.insert', 'record.update', 'record.delete', 'record.restore', 'record.purge', 'definition.publish', 'app.delete'] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];
const SYNC_KIND_SET: ReadonlySet<string> = new Set(SYNC_KINDS);

/** Eine Operation im Austauschformat (forge.sync-op, Version 1). */
export interface SyncOp {
  opId: string;
  hlc: string;
  deviceId: string;
  actor: string;
  txId: string;
  kind: SyncKind;
  appId: string | null;
  tableId: string | null;
  recordId: string | null;
  payload: Record<string, unknown>;
  /** Nur bei `definition.publish`: die vollständige Definition der Revision. */
  definition?: unknown;
}

export interface OutgoingBatch {
  ops: SyncOp[];
  /** Dateien (SHA-256), auf die die Operationen verweisen – der Server braucht sie, bevor andere Geräte sie anwenden. */
  blobs: string[];
}

const KIND_LIST = SYNC_KINDS.map((k) => `'${k}'`).join(', ');
type Row = Record<string, SqlValue>;

const HLC_RE = /^\d{13}-[0-9a-f]{4}-([A-Za-z0-9_-]+)$/;
const OP_ID_RE = /^[0-9a-f-]{36}$/;
const hlcDevice = (hlc: string): string | null => HLC_RE.exec(hlc)?.[1] ?? null;
const hlcIso = (hlc: string): string => new Date(Number(hlc.slice(0, 13))).toISOString();

/** Älteste noch nicht übertragene Operationen dieses Geräts (in Journal-Reihenfolge). */
export async function collectOutgoing(ws: Workspace, limit = 200): Promise<OutgoingBatch> {
  return ws.storage.transaction(async (tx) => {
    const rows = await tx.all<Row>(
      `SELECT op_id, hlc, device_id, actor, tx_id, kind, app_id, table_id, record_id, payload FROM _forge_journal WHERE synced_at IS NULL AND kind IN (${KIND_LIST}) ORDER BY seq LIMIT ?`,
      [limit],
    );
    const ops: SyncOp[] = [];
    const blobs = new Set<string>();
    for (const r of rows) {
      const payload = JSON.parse(String(r.payload)) as Record<string, unknown>;
      const op: SyncOp = {
        opId: String(r.op_id),
        hlc: String(r.hlc),
        deviceId: String(r.device_id),
        actor: String(r.actor),
        txId: String(r.tx_id),
        kind: String(r.kind) as SyncKind,
        appId: (r.app_id as string | null) ?? null,
        tableId: (r.table_id as string | null) ?? null,
        recordId: (r.record_id as string | null) ?? null,
        payload,
      };
      if (op.kind === 'definition.publish' && op.appId) {
        const [d] = await tx.all<{ definition: string }>('SELECT definition FROM _forge_app_revision WHERE app_id = ? AND revision = ?', [op.appId, Number(payload.revision)]);
        if (d) op.definition = JSON.parse(d.definition);
      }
      for (const sha of blobsInOp(op)) blobs.add(sha);
      ops.push(op);
    }
    return { ops, blobs: [...blobs] };
  }, 'read');
}

/** Markiert Operationen als beim Server angekommen. */
export async function markSynced(ws: Workspace, opIds: readonly string[], at = ws.nowIso()): Promise<void> {
  if (!opIds.length) return;
  await ws.storage.transaction(async (tx) => {
    for (let i = 0; i < opIds.length; i += 200) {
      const part = opIds.slice(i, i + 200);
      await tx.run(`UPDATE _forge_journal SET synced_at = ? WHERE synced_at IS NULL AND op_id IN (${part.map(() => '?').join(', ')})`, [at, ...part]);
    }
  });
}

/** Dateiverweise (SHA-256) in den Werten einer Operation. */
export function blobsInOp(op: Pick<SyncOp, 'kind' | 'payload'>): string[] {
  if (op.kind !== 'record.insert' && op.kind !== 'record.update') return [];
  const values = op.payload.values;
  if (!values || typeof values !== 'object') return [];
  return Object.values(values as Record<string, unknown>).flatMap((v) => blobsOf(v));
}

/** Welche der Dateien fehlen lokal? */
export async function missingBlobs(ws: Workspace, shas: readonly string[]): Promise<string[]> {
  if (!shas.length) return [];
  const uniq = [...new Set(shas)];
  const have = await ws.storage.transaction((tx) => tx.all<{ sha256: string }>(`SELECT sha256 FROM _forge_blob WHERE sha256 IN (${uniq.map(() => '?').join(', ')})`, uniq), 'read');
  const set = new Set(have.map((r) => r.sha256));
  return uniq.filter((s) => !set.has(s));
}

/** Prüft die Form einer empfangenen Operation (Daten vom Server sind nicht vertrauenswürdig). */
export function isSyncOp(v: unknown): v is SyncOp {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  const optStr = (x: unknown) => x === null || x === undefined || (typeof x === 'string' && x.length <= 64);
  return (
    typeof o.opId === 'string' && OP_ID_RE.test(o.opId) &&
    typeof o.hlc === 'string' && HLC_RE.test(o.hlc) &&
    typeof o.deviceId === 'string' && o.deviceId.length <= 64 &&
    typeof o.actor === 'string' && o.actor.length <= 200 &&
    typeof o.txId === 'string' && o.txId.length <= 64 &&
    typeof o.kind === 'string' && SYNC_KIND_SET.has(o.kind) &&
    optStr(o.appId) && optStr(o.tableId) && optStr(o.recordId) &&
    !!o.payload && typeof o.payload === 'object' && !Array.isArray(o.payload)
  );
}

export interface ApplyHooks {
  /** Schnappschuss vor einer übernommenen Schemaänderung (wie beim Veröffentlichen im Studio). */
  storeSnapshot?: (bytes: Uint8Array, plan: MigrationPlan) => Promise<string | undefined>;
  /** Vor dem Übernehmen einer App-Löschung (Schnappschuss „Vor dem Löschen der App …“). */
  beforeAppDelete?: (appId: string) => Promise<void>;
}

export interface ApplySummary {
  applied: number;
  duplicates: number;
  /** Noch zurückgestellt (nach dem Wiederholen). */
  pending: number;
  conflicts: number;
  /** Apps mit übernommenen Datenänderungen. */
  changedApps: string[];
  /** Apps mit übernommener neuer Revision (Modelle neu laden). */
  definitionApps: string[];
  deletedApps: string[];
  /** Übernommene Transaktionen (für Änderungsereignisse der Oberfläche). */
  txIds: string[];
}

type Outcome = 'applied' | 'duplicate' | 'skipped' | 'conflict' | { pending: string };

interface ApplyState {
  models: Map<string, AppModel | null>;
  summary: ApplySummary;
  hooks: ApplyHooks;
  now: string;
}

/**
 * Wendet empfangene Operationen an (in Server-Reihenfolge) und versucht danach alle zurückgestellten erneut,
 * bis sich nichts mehr bewegt. Jede Operation läuft in einer eigenen Schreibtransaktion.
 */
export async function applyRemoteOps(ws: Workspace, entries: readonly { seq: number; op: SyncOp }[], hooks: ApplyHooks = {}): Promise<ApplySummary> {
  const state: ApplyState = {
    models: new Map(),
    hooks,
    now: ws.nowIso(),
    summary: { applied: 0, duplicates: 0, pending: 0, conflicts: 0, changedApps: [], definitionApps: [], deletedApps: [], txIds: [] },
  };
  for (const { seq, op } of entries) {
    const outcome = await applyOne(ws, op, state);
    if (typeof outcome === 'object') {
      await ws.storage.transaction((tx) =>
        tx.run(
          'INSERT INTO _forge_sync_pending (op_id, server_seq, op, reason, received_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(op_id) DO UPDATE SET reason = excluded.reason',
          [op.opId, seq, JSON.stringify(op), outcome.pending, state.now],
        ),
      );
    }
  }
  await retryPending(ws, state);
  const [p] = await ws.storage.transaction((tx) => tx.all<{ n: number }>('SELECT count(*) AS n FROM _forge_sync_pending'), 'read');
  state.summary.pending = Number(p?.n ?? 0);
  return state.summary;
}

/** Zurückgestellte Operationen erneut versuchen (z. B. nachdem die fehlende Revision oder Datei angekommen ist). */
export async function retryPending(ws: Workspace, state?: ApplyState): Promise<ApplySummary> {
  const st: ApplyState = state ?? {
    models: new Map(),
    hooks: {},
    now: ws.nowIso(),
    summary: { applied: 0, duplicates: 0, pending: 0, conflicts: 0, changedApps: [], definitionApps: [], deletedApps: [], txIds: [] },
  };
  for (let round = 0; round < 20; round++) {
    const rows = await ws.storage.transaction((tx) => tx.all<{ op_id: string; op: string }>('SELECT op_id, op FROM _forge_sync_pending ORDER BY server_seq'), 'read');
    let progress = false;
    for (const r of rows) {
      const op = JSON.parse(r.op) as SyncOp;
      const outcome = await applyOne(ws, op, st);
      if (typeof outcome === 'object') {
        await ws.storage.transaction((tx) => tx.run('UPDATE _forge_sync_pending SET reason = ?, attempts = attempts + 1 WHERE op_id = ?', [outcome.pending, r.op_id]));
      } else {
        await ws.storage.transaction((tx) => tx.run('DELETE FROM _forge_sync_pending WHERE op_id = ?', [r.op_id]));
        progress = true;
      }
    }
    if (!progress) break;
  }
  return st.summary;
}

const pushOnce = (list: string[], v: string | null | undefined) => {
  if (v && !list.includes(v)) list.push(v);
};

async function modelOf(ws: Workspace, state: ApplyState, appId: string): Promise<AppModel | null> {
  if (state.models.has(appId)) return state.models.get(appId)!;
  const r = await loadActiveApp(ws, appId);
  const m = r.ok ? r.value : null;
  state.models.set(appId, m);
  return m;
}

async function applyOne(ws: Workspace, op: SyncOp, state: ApplyState): Promise<Outcome> {
  if (!isSyncOp(op)) return 'skipped';
  const [dup] = await ws.storage.transaction((tx) => tx.all('SELECT 1 AS x FROM _forge_journal WHERE op_id = ?', [op.opId]), 'read');
  if (dup) {
    state.summary.duplicates++;
    return 'duplicate';
  }
  const appId = op.kind === 'app.delete' ? (typeof op.payload.appId === 'string' ? op.payload.appId : null) : op.appId;
  if (appId && op.kind !== 'app.delete') {
    const [gone] = await ws.storage.transaction((tx) => tx.all("SELECT 1 AS x FROM _forge_journal WHERE kind = 'app.delete' AND json_extract(payload, '$.appId') = ?", [appId]), 'read');
    if (gone) return 'skipped';
  }
  const clock = ws.hlc.receive(op.hlc);
  if (!clock.ok) return { pending: 'sync.clock_drift' };
  const remote: RemoteOrigin = { opId: op.opId, hlc: op.hlc, deviceId: op.deviceId, syncedAt: state.now };

  let outcome: Outcome;
  if (op.kind === 'definition.publish') outcome = await applyDefinition(ws, op, remote, state);
  else if (op.kind === 'app.delete') outcome = await applyAppDelete(ws, op, appId, remote, state);
  else outcome = await applyRecordOp(ws, op, remote, state);
  if (outcome === 'applied') {
    state.summary.applied++;
    pushOnce(state.summary.txIds, op.txId);
    if (op.kind.startsWith('record.')) pushOnce(state.summary.changedApps, op.appId);
  }
  return outcome;
}

async function registerDevice(tx: SqlTx, deviceId: string, now: string): Promise<void> {
  await tx.run('INSERT OR IGNORE INTO _forge_device (id, name, created_at, is_local) VALUES (?, ?, ?, 0)', [deviceId, `Gerät ${deviceId.slice(-6)}`, now]);
}

interface ConflictInput {
  kind: string;
  appId?: string | null;
  tableId?: string | null;
  recordId?: string | null;
  fieldId?: string | null;
  kept?: unknown;
  lost?: unknown;
  lostHlc?: string | null;
  lostDevice?: string | null;
  detail?: Record<string, unknown>;
}

async function recordConflict(tx: SqlTx, ws: Workspace, op: SyncOp, c: ConflictInput): Promise<void> {
  await tx.run(
    'INSERT INTO _forge_sync_conflict (id, op_id, kind, app_id, table_id, record_id, field_id, kept, lost, lost_hlc, lost_device, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [
      ws.uuid.next(), op.opId, c.kind, c.appId ?? op.appId, c.tableId ?? op.tableId, c.recordId ?? op.recordId, c.fieldId ?? null,
      c.kept === undefined ? null : JSON.stringify(c.kept), c.lost === undefined ? null : JSON.stringify(c.lost),
      c.lostHlc ?? null, c.lostDevice ?? null, JSON.stringify(c.detail ?? {}), ws.nowIso(),
    ],
  );
}

const pendingFail = (code: string, message: string): never => fail(forgeError(code, message));

// ---------------------------------------------------------------- Datensätze

interface Cell {
  m: FieldModel;
  sql: SqlValue;
  json: string;
  raw: unknown;
}

function cellsOf(tm: TableModel, values: Record<string, unknown>): Cell[] {
  const out: Cell[] = [];
  for (const [fieldId, json] of Object.entries(values)) {
    const m = tm.fields.get(fieldId);
    if (!m) return pendingFail('sync.field_unknown', `Feld ${fieldId} ist auf diesem Gerät (noch) unbekannt`);
    if (m!.storage.kind !== 'column' && m!.storage.kind !== 'link') continue;
    const v = m!.module.fromJson(json, m!.spec);
    if (!v.ok) return pendingFail('sync.value_invalid', `Wert für ${fieldId} passt nicht zum Feldtyp`);
    out.push({ m: m!, sql: m!.module.toSql(v.value, m!.spec), json: JSON.stringify(m!.module.toJson(v.value, m!.spec)), raw: m!.module.toJson(v.value, m!.spec) });
  }
  return out;
}

async function applyRecordOp(ws: Workspace, op: SyncOp, remote: RemoteOrigin, state: ApplyState): Promise<Outcome> {
  if (!op.appId || !op.tableId || !op.recordId) return 'skipped';
  const model = await modelOf(ws, state, op.appId);
  if (!model) return { pending: 'sync.app_unknown' };
  const tm = model.tables.get(op.tableId);
  if (!tm) return { pending: 'sync.table_unknown' };
  const purgedPayload = op.payload.purged === true;
  const r = await inWriteTransaction(
    ws,
    op.actor,
    async (tx, ctx) => {
      const [row] = await tx.all<Row>(`SELECT ${selectList(tm)}, _field_hlc FROM ${q(tm.sqlName)} WHERE id = ?`, [op.recordId]);
      const fh = row ? (JSON.parse(String(row._field_hlc)) as Record<string, string>) : {};
      const at = hlcIso(op.hlc);
      switch (op.kind) {
        case 'record.insert':
        case 'record.update': {
          const values = purgedPayload ? {} : ((op.payload.values ?? {}) as Record<string, unknown>);
          const before = op.kind === 'record.update' && op.payload.before && typeof op.payload.before === 'object' ? (op.payload.before as Record<string, unknown>) : null;
          const cells = cellsOf(tm, values);
          if (!row) {
            if (op.kind === 'record.update') pendingFail('sync.record_missing', 'Datensatz ist auf diesem Gerät (noch) nicht vorhanden');
            const colCells = cells.filter((c) => c.m.storage.kind === 'column');
            const cols = ['id', '_created_at', '_updated_at', '_created_by', '_updated_by', '_hlc', '_field_hlc', ...colCells.map((c) => q((c.m.storage as { column: string }).column))];
            const fieldHlc = Object.fromEntries(cells.map((c) => [c.m.field.id, op.hlc]));
            await tx.run(`INSERT INTO ${q(tm.sqlName)} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, [
              op.recordId, at, at, op.actor, op.actor, op.hlc, JSON.stringify(fieldHlc), ...colCells.map((c) => c.sql),
            ]);
            for (const c of cells) if (c.m.storage.kind === 'link') await writeLinks(tx, c.m, op.recordId!, linkIds(c.sql), at, op.hlc);
            break;
          }
          if (fh._purged) break;
          const current = rowToRecord(tm, row);
          const winners: Cell[] = [];
          for (const c of cells) {
            const localHlc = fh[c.m.field.id] ?? '';
            if (localHlc === op.hlc) continue;
            const localJson = JSON.stringify(c.m.module.toJson(current.values[c.m.field.id] ?? null, c.m.spec));
            if (op.hlc > localHlc) {
              winners.push(c);
              // Gleichzeitige Änderung: Der lokale Wert ist weder der neue noch der, den das andere Gerät gesehen hat
              if (localJson !== c.json && before && c.m.field.id in before && JSON.stringify(before[c.m.field.id] ?? null) !== localJson)
                await recordConflict(tx, ws, op, { kind: 'field', fieldId: c.m.field.id, kept: c.raw, lost: JSON.parse(localJson), lostHlc: localHlc || null, lostDevice: hlcDevice(localHlc) });
            } else if (localJson !== c.json) {
              await recordConflict(tx, ws, op, { kind: 'field', fieldId: c.m.field.id, kept: JSON.parse(localJson), lost: c.raw, lostHlc: op.hlc, lostDevice: op.deviceId });
            }
          }
          if (!winners.length) break;
          const colWin = winners.filter((c) => c.m.storage.kind === 'column');
          await tx.run(
            `UPDATE ${q(tm.sqlName)} SET ${colWin.map((c) => `${q((c.m.storage as { column: string }).column)} = ?, `).join('')}_updated_at = ?, _updated_by = ?, _hlc = max(_hlc, ?), _version = _version + 1, _field_hlc = json_patch(_field_hlc, ?) WHERE id = ?`,
            [...colWin.map((c) => c.sql), at, op.actor, op.hlc, JSON.stringify(Object.fromEntries(winners.map((c) => [c.m.field.id, op.hlc]))), op.recordId],
          );
          for (const c of winners) if (c.m.storage.kind === 'link') await writeLinks(tx, c.m, op.recordId!, linkIds(c.sql), at, op.hlc);
          break;
        }
        case 'record.delete':
        case 'record.restore': {
          if (!row) pendingFail('sync.record_missing', 'Datensatz ist auf diesem Gerät (noch) nicht vorhanden');
          if (fh._purged || op.hlc <= (fh._del ?? '')) break;
          const deleting = op.kind === 'record.delete';
          await tx.run(
            `UPDATE ${q(tm.sqlName)} SET _deleted_at = ${deleting ? 'COALESCE(_deleted_at, ?)' : 'NULL'}, _updated_at = ?, _updated_by = ?, _hlc = max(_hlc, ?), _field_hlc = json_set(_field_hlc, '$._del', ?), _version = _version + 1 WHERE id = ?`,
            [...(deleting ? [at] : []), at, op.actor, op.hlc, op.hlc, op.recordId],
          );
          break;
        }
        case 'record.purge': {
          if (!row || fh._purged) break;
          const cols = tm.ordered.filter((m) => m.storage.kind === 'column').map((m) => `${q((m.storage as { column: string }).column)} = NULL`);
          await tx.run(
            `UPDATE ${q(tm.sqlName)} SET ${[...cols, '_deleted_at = COALESCE(_deleted_at, ?)', `_field_hlc = json_object('_purged', ?)`, '_hlc = max(_hlc, ?)', '_version = _version + 1'].join(', ')} WHERE id = ?`,
            [at, op.hlc, op.hlc, op.recordId],
          );
          for (const m of tm.ordered) if (m.storage.kind === 'link') await tx.run(`UPDATE ${q(m.storage.linkTable)} SET _deleted_at = ?, _hlc = ? WHERE left_id = ? AND _deleted_at IS NULL`, [at, op.hlc, op.recordId]);
          await tx.run(`UPDATE _forge_journal SET payload = '{"purged":true}' WHERE table_id = ? AND record_id = ?`, [op.tableId, op.recordId]);
          break;
        }
        default:
          return 'skipped' as const;
      }
      await registerDevice(tx, op.deviceId, state.now);
      await writeJournal(tx, ctx, { kind: op.kind, appId: op.appId, tableId: op.tableId, recordId: op.recordId, payload: op.payload });
      return 'applied' as const;
    },
    tm,
    { txId: op.txId, remote },
  );
  if (!r.ok) return { pending: r.error.code };
  if (r.value === 'applied') {
    const [n] = await ws.storage.transaction((tx) => tx.all<{ n: number }>("SELECT count(*) AS n FROM _forge_sync_conflict WHERE op_id = ?", [op.opId]), 'read');
    state.summary.conflicts += Number(n?.n ?? 0);
  }
  return r.value;
}

// ---------------------------------------------------------------- Definitionen und App-Löschung

async function conflictTx(ws: Workspace, op: SyncOp, state: ApplyState, c: ConflictInput): Promise<Outcome> {
  await ws.storage.transaction((tx) => recordConflict(tx, ws, op, c));
  state.summary.conflicts++;
  return 'conflict';
}

const errDetail = (e: ForgeError) => ({ code: e.code, message: e.message });

async function applyDefinition(ws: Workspace, op: SyncOp, remote: RemoteOrigin, state: ApplyState): Promise<Outcome> {
  const appId = op.appId;
  if (!appId) return 'skipped';
  const revision = Number(op.payload.revision);
  const parent = op.payload.parentRevision === null || op.payload.parentRevision === undefined ? null : Number(op.payload.parentRevision);
  if (!op.definition || typeof op.definition !== 'object') return conflictTx(ws, op, state, { kind: 'definition_missing', detail: { revision } });
  const [app] = await ws.storage.transaction((tx) => tx.all<{ active_revision: number }>('SELECT active_revision FROM _forge_app WHERE id = ?', [appId]), 'read');
  const done = (): Outcome => {
    state.models.delete(appId);
    pushOnce(state.summary.definitionApps, appId);
    return 'applied';
  };
  if (!app) {
    const r = await createApp(ws, op.definition, { actor: op.actor, source: 'import', remote, txId: op.txId });
    if (r.ok) return done();
    return conflictTx(ws, op, state, { kind: r.error.code === 'publish.app_exists' ? 'definition_key' : 'definition_invalid', detail: { revision, ...errDetail(r.error) } });
  }
  const active = Number(app.active_revision);
  if (revision <= active) {
    const [stored] = await ws.storage.transaction((tx) => tx.all<{ sha256: string }>('SELECT sha256 FROM _forge_app_revision WHERE app_id = ? AND revision = ?', [appId, revision]), 'read');
    if (stored && stored.sha256 === op.payload.sha256) return 'skipped';
    return conflictTx(ws, op, state, { kind: 'definition_fork', detail: { revision, active } });
  }
  if (parent !== null && parent > active) return { pending: 'sync.definition_parent' };
  if (parent !== active) return conflictTx(ws, op, state, { kind: 'definition_fork', detail: { revision, parent, active } });
  const planned = await planMigration(ws, appId, op.definition);
  if (!planned.ok) return conflictTx(ws, op, state, { kind: 'definition_invalid', detail: { revision, ...errDetail(planned.error) } });
  const { plan } = planned.value;
  const r = await applyMigration(ws, appId, op.definition, {
    actor: op.actor,
    confirmedSteps: plan.steps.map((s) => s.id),
    expectedDefinitionHash: plan.definitionHash,
    source: 'import',
    ...(state.hooks.storeSnapshot ? { storeSnapshot: state.hooks.storeSnapshot } : {}),
    remote,
    txId: op.txId,
  });
  if (r.ok) return done();
  return conflictTx(ws, op, state, { kind: 'definition_blocked', detail: { revision, ...errDetail(r.error) } });
}

async function applyAppDelete(ws: Workspace, op: SyncOp, appId: string | null, remote: RemoteOrigin, state: ApplyState): Promise<Outcome> {
  if (!appId) return 'skipped';
  const [app] = await ws.storage.transaction((tx) => tx.all('SELECT 1 AS x FROM _forge_app WHERE id = ?', [appId]), 'read');
  if (app) await state.hooks.beforeAppDelete?.(appId);
  const r = await inWriteTransaction(
    ws,
    op.actor,
    async (tx, ctx: WriteContext) => {
      await registerDevice(tx, op.deviceId, state.now);
      if (app) await deleteApp(tx, ctx, appId);
      else await writeJournal(tx, ctx, { kind: 'app.delete', payload: op.payload });
      // Zurückgestellte Operationen der App sind damit gegenstandslos
      await tx.run("DELETE FROM _forge_sync_pending WHERE json_extract(op, '$.appId') = ?", [appId]);
    },
    undefined,
    { txId: op.txId, remote },
  );
  if (!r.ok) return { pending: r.error.code };
  state.models.delete(appId);
  pushOnce(state.summary.deletedApps, appId);
  return 'applied';
}

// ---------------------------------------------------------------- Lesen für die Oberfläche

export interface SyncConflict {
  id: string;
  opId: string;
  kind: string;
  appId: string | null;
  tableId: string | null;
  recordId: string | null;
  fieldId: string | null;
  kept: unknown;
  lost: unknown;
  lostHlc: string | null;
  lostDevice: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
  resolvedAt: string | null;
}

export async function listSyncConflicts(ws: Workspace, opts: { includeResolved?: boolean; limit?: number } = {}): Promise<SyncConflict[]> {
  const rows = await ws.storage.transaction(
    (tx) => tx.all<Row>(`SELECT * FROM _forge_sync_conflict${opts.includeResolved ? '' : ' WHERE resolved_at IS NULL'} ORDER BY created_at DESC, id DESC LIMIT ?`, [opts.limit ?? 200]),
    'read',
  );
  return rows.map((r) => ({
    id: String(r.id),
    opId: String(r.op_id),
    kind: String(r.kind),
    appId: (r.app_id as string | null) ?? null,
    tableId: (r.table_id as string | null) ?? null,
    recordId: (r.record_id as string | null) ?? null,
    fieldId: (r.field_id as string | null) ?? null,
    kept: r.kept === null ? null : JSON.parse(String(r.kept)),
    lost: r.lost === null ? null : JSON.parse(String(r.lost)),
    lostHlc: (r.lost_hlc as string | null) ?? null,
    lostDevice: (r.lost_device as string | null) ?? null,
    detail: JSON.parse(String(r.detail)) as Record<string, unknown>,
    createdAt: String(r.created_at),
    resolvedAt: (r.resolved_at as string | null) ?? null,
  }));
}

/** Konflikt als gesehen markieren (die Daten ändert das nicht). */
export async function resolveSyncConflict(ws: Workspace, id: string): Promise<boolean> {
  const r = await ws.storage.transaction((tx) => tx.run('UPDATE _forge_sync_conflict SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL', [ws.nowIso(), id]));
  return r.changes === 1;
}

export interface SyncCounts {
  /** Eigene Operationen, die noch zum Server müssen. */
  outgoing: number;
  pending: number;
  conflicts: number;
  pendingReasons: Record<string, number>;
}

export async function syncCounts(ws: Workspace): Promise<SyncCounts> {
  return ws.storage.transaction(async (tx) => {
    const [o] = await tx.all<{ n: number }>(`SELECT count(*) AS n FROM _forge_journal WHERE synced_at IS NULL AND kind IN (${KIND_LIST})`);
    const reasons = await tx.all<{ reason: string; n: number }>('SELECT reason, count(*) AS n FROM _forge_sync_pending GROUP BY reason ORDER BY reason');
    const [c] = await tx.all<{ n: number }>('SELECT count(*) AS n FROM _forge_sync_conflict WHERE resolved_at IS NULL');
    return {
      outgoing: Number(o?.n ?? 0),
      pending: reasons.reduce((s, r) => s + Number(r.n), 0),
      conflicts: Number(c?.n ?? 0),
      pendingReasons: Object.fromEntries(reasons.map((r) => [r.reason, Number(r.n)])),
    };
  }, 'read');
}

/** Alle eigenen Journal-Einträge erneut zum Hochladen vormerken (neuer Server oder neuer Raum). Der Server erkennt Doppeltes an der op_id. */
export async function resetOutgoing(ws: Workspace, opts: { all?: boolean } = {}): Promise<void> {
  // all (ADR-0083): auch übernommene Operationen anderer Geräte erneut senden – nach einem Server, der Daten verloren hat
  if (opts.all) await ws.storage.transaction((tx) => tx.run(`UPDATE _forge_journal SET synced_at = NULL WHERE kind IN (${KIND_LIST})`));
  else await ws.storage.transaction((tx) => tx.run(`UPDATE _forge_journal SET synced_at = NULL WHERE device_id = ? AND kind IN (${KIND_LIST})`, [ws.deviceId]));
}

/**
 * Kopie einer Datenbank, die als NEUE Datenbank geöffnet wird (z. B. „Aus Datei öffnen …“), vom Sync lösen (ADR-0083):
 * Sie bekommt beim Öffnen eine eigene Geräte-ID (sonst schrieben zwei Datenbanken unter derselben Kennung) und die
 * Synchronisation wird ausgeschaltet, bis sie bewusst wieder eingeschaltet wird. Einstellungen sind Metadaten (kein Journal).
 * Liefert true, wenn die Kopie eingerichteten Sync hatte.
 */
export async function detachCopy(tx: SqlTx): Promise<boolean> {
  await tx.run('UPDATE _forge_device SET is_local = 0');
  // Abgleich mit Apple (ADR-0106): die Kopie darf nicht dieselben Kalender bearbeiten wie das Original
  await tx.run("UPDATE _forge_workspace SET settings = json_patch(settings, ?) WHERE json_extract(settings, '$.apple.url') IS NOT NULL", [JSON.stringify({ apple: { enabled: false } })]);
  const [r] = await tx.all<{ n: number }>("SELECT count(*) AS n FROM _forge_workspace WHERE json_extract(settings, '$.sync.url') IS NOT NULL");
  if (!r?.n) return false;
  await tx.run('UPDATE _forge_workspace SET settings = json_patch(settings, ?)', [JSON.stringify({ sync: { enabled: false, lastError: null } })]);
  return true;
}
