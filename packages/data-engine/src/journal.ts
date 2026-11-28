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
  | 'link.add'
  | 'link.remove'
  | 'definition.publish';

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
}

export function newTxId(ws: Workspace): string {
  return ws.uuid.next();
}

/** Schreibt einen Eintrag und liefert dessen HLC (der auch an der geänderten Zeile vermerkt wird). */
export async function writeJournal(tx: SqlTx, ctx: WriteContext, entry: JournalWrite, hlc = ctx.ws.hlc.now()): Promise<{ hlc: string; opId: string }> {
  const opId = ctx.ws.uuid.next();
  await tx.run(
    'INSERT INTO _forge_journal (op_id, hlc, device_id, actor, tx_id, kind, app_id, table_id, record_id, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [opId, hlc, ctx.ws.deviceId, ctx.actor, ctx.txId, entry.kind, entry.appId ?? null, entry.tableId ?? null, entry.recordId ?? null, JSON.stringify(entry.payload)],
  );
  return { hlc, opId };
}
