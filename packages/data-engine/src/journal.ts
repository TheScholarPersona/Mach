/**
 * Änderungsjournal (ADR-0010): jede Änderung in DERSELBEN Transaktion wie die Änderung selbst.
 * Grundlage für Undo, Nachvollziehbarkeit, Automationen und spätere Synchronisation.
 */
import type { SqlTx } from '@forge/ports';
import type { Workspace } from './workspace.ts';

export type JournalKind =
  | 'record.insert'
  | 'record.update'
  | 'record.delete'
  | 'record.restore'
  | 'record.purge'
  | 'reference.add'
  | 'reference.remove'
  | 'link.add'
  | 'link.remove'
  | 'definition.publish'
  /** HTML-Apps (Stufe K1, ADR-0035): Einlesen, neue Fassung, Umbenennen, Löschen, Zustand (nur Schlüssel, keine Werte). */
  | 'html.import'
  | 'html.update'
  | 'html.rename'
  | 'html.delete'
  | 'html.state'
  /** HTML-App abgelöst (in eine CUONG-OS-App umgewandelt, Stufe K1b) bzw. wieder aktiviert. */
  | 'html.archive'
  | 'html.grant'
  | 'html.embed'
  | 'app.delete'
  /** Markiert eine Rückgängig-Transaktion; payload.undoOf = rückgängig gemachte Transaktion. */
  | 'tx.undo';

export interface JournalWrite {
  kind: JournalKind;
  appId?: string | null;
  tableId?: string | null;
  recordId?: string | null;
  payload: unknown;
}

/** Kontext eines Schreibvorgangs. `actor` setzt die Anwendungsschicht aus der authentifizierten Verbindung (ADR-0020). */
export interface WriteContext {
  readonly ws: Workspace;
  readonly actor: string;
  readonly txId: string;
  /** Idempotenzschlüssel des auslösenden Commands; wird am ERSTEN Journal-Eintrag der Transaktion vermerkt. */
  clientOpId?: string;
  /**
   * Herkunft eines übernommenen Eintrags von einem anderen Gerät (Synchronisation, ADR-0082): der NÄCHSTE Journal-Eintrag
   * behält op_id, HLC und Gerät des Originals und gilt als bereits synchronisiert (wird nicht erneut hochgeladen).
   */
  remote?: RemoteOrigin;
}

export interface RemoteOrigin {
  opId: string;
  hlc: string;
  deviceId: string;
  syncedAt: string;
}

export function newTxId(ws: Workspace): string {
  return ws.uuid.next();
}

/** Schreibt einen Eintrag und liefert dessen HLC (der auch an der geänderten Zeile vermerkt wird). */
export async function writeJournal(tx: SqlTx, ctx: WriteContext, entry: JournalWrite, hlc = ctx.ws.hlc.now()): Promise<{ hlc: string; opId: string }> {
  const remote = ctx.remote;
  ctx.remote = undefined;
  const opId = remote?.opId ?? ctx.ws.uuid.next();
  if (remote) hlc = remote.hlc;
  const clientOpId = ctx.clientOpId ?? null;
  ctx.clientOpId = undefined;
  await tx.run(
    'INSERT INTO _forge_journal (op_id, hlc, device_id, actor, tx_id, kind, app_id, table_id, record_id, payload, client_op_id, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [opId, hlc, remote?.deviceId ?? ctx.ws.deviceId, ctx.actor, ctx.txId, entry.kind, entry.appId ?? null, entry.tableId ?? null, entry.recordId ?? null, JSON.stringify(entry.payload), clientOpId, remote?.syncedAt ?? null],
  );
  return { hlc, opId };
}

export interface StoredJournalEntry {
  seq: number;
  opId: string;
  hlc: string;
  deviceId: string;
  actor: string;
  txId: string;
  kind: string;
  appId: string | null;
  tableId: string | null;
  recordId: string | null;
  payload: Record<string, unknown>;
  clientOpId: string | null;
}

const JOURNAL_COLS = 'seq, op_id, hlc, device_id, actor, tx_id, kind, app_id, table_id, record_id, payload, client_op_id';
type Row = Record<string, string | number | null>;
const toEntry = (r: Row): StoredJournalEntry => ({
  seq: Number(r.seq),
  opId: String(r.op_id),
  hlc: String(r.hlc),
  deviceId: String(r.device_id),
  actor: String(r.actor),
  txId: String(r.tx_id),
  kind: String(r.kind),
  appId: (r.app_id as string | null) ?? null,
  tableId: (r.table_id as string | null) ?? null,
  recordId: (r.record_id as string | null) ?? null,
  payload: JSON.parse(String(r.payload)) as Record<string, unknown>,
  clientOpId: (r.client_op_id as string | null) ?? null,
});

export async function journalOfTx(tx: SqlTx, txId: string): Promise<StoredJournalEntry[]> {
  return (await tx.all<Row>(`SELECT ${JOURNAL_COLS} FROM _forge_journal WHERE tx_id = ? ORDER BY seq`, [txId])).map(toEntry);
}

/** Was an den Einträgen einer Transaktion danach geschah. Ältere Änderungen, die der Abgleich erst später bringt, zählen nicht dazu. */
export async function journalAfterTx(tx: SqlTx, txId: string): Promise<StoredJournalEntry[]> {
  const rows = await tx.all<Row>(
    `SELECT ${JOURNAL_COLS} FROM (SELECT table_id AS of_table, record_id AS of_record, max(hlc) AS since FROM _forge_journal WHERE tx_id = ? GROUP BY table_id, record_id)
     JOIN _forge_journal ON table_id = of_table AND record_id = of_record AND hlc > since ORDER BY seq`,
    [txId],
  );
  return rows.map(toEntry);
}

export async function journalByClientOpId(tx: SqlTx, clientOpId: string): Promise<StoredJournalEntry | null> {
  const [r] = await tx.all<Row>(`SELECT ${JOURNAL_COLS} FROM _forge_journal WHERE client_op_id = ?`, [clientOpId]);
  return r ? toEntry(r) : null;
}

/** Wurde die Transaktion bereits rückgängig gemacht? */
export async function isUndone(tx: SqlTx, txId: string): Promise<boolean> {
  const [r] = await tx.all<{ n: number }>("SELECT count(*) AS n FROM _forge_journal WHERE kind = 'tx.undo' AND json_extract(payload, '$.undoOf') = ?", [txId]);
  return Number(r?.n ?? 0) > 0;
}

/** Letzte rückgängig machbare Transaktionen (neueste zuerst). */
export async function recentTransactions(tx: SqlTx, limit = 20): Promise<{ txId: string; kinds: string[]; at: string }[]> {
  const rows = await tx.all<{ tx_id: string; kinds: string; hlc: string }>(
    `SELECT tx_id, group_concat(kind) AS kinds, max(hlc) AS hlc FROM _forge_journal GROUP BY tx_id ORDER BY max(seq) DESC LIMIT ?`,
    [limit],
  );
  return rows.map((r) => ({ txId: r.tx_id, kinds: String(r.kinds).split(','), at: r.hlc }));
}

export async function journalCount(tx: SqlTx): Promise<number> {
  const [r] = await tx.all<{ n: number }>('SELECT count(*) AS n FROM _forge_journal');
  return Number(r?.n ?? 0);
}
