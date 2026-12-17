/**
 * Transaktionsrahmen für Schreibvorgänge. Fehler werden innerhalb der Transaktion GEWORFEN (ForgeFailure),
 * damit garantiert zurückgerollt wird, und erst danach als Result zurückgegeben.
 */
import { err, ok, type ForgeError, type Result } from '@forge/foundation';
import type { SqlTx } from '@forge/ports';
import { mapSqlError } from './errors.ts';
import { newTxId, type RemoteOrigin, type WriteContext } from './journal.ts';
import type { TableModel } from './model.ts';
import type { Workspace } from './workspace.ts';

export class ForgeFailure extends Error {
  constructor(readonly error: ForgeError) {
    super(`${error.code}: ${error.message}`);
    this.name = 'ForgeFailure';
  }
}

export const fail = (error: ForgeError): never => {
  throw new ForgeFailure(error);
};

export async function inWriteTransaction<T>(
  ws: Workspace,
  actor: string,
  fn: (tx: SqlTx, ctx: WriteContext) => Promise<T>,
  tm?: TableModel,
  opts: { clientOpId?: string; txId?: string; remote?: RemoteOrigin } = {},
): Promise<Result<T>> {
  const ctx: WriteContext = { ws, actor, txId: opts.txId ?? newTxId(ws), ...(opts.clientOpId ? { clientOpId: opts.clientOpId } : {}), ...(opts.remote ? { remote: opts.remote } : {}) };
  try {
    return ok(await ws.storage.transaction((tx) => fn(tx, ctx), 'write'));
  } catch (e) {
    if (e instanceof ForgeFailure) return err(e.error);
    return err(mapSqlError(e, tm));
  }
}
