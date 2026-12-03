/**
 * App endgültig löschen (Stufe A2, ADR-0048). In EINER Schreibtransaktion des Aufrufers:
 * Datentabellen (alle Tabellen aller Revisionen und des Entwurfs), Verknüpfungstabellen, Suchindex, Views,
 * Revisionen, Entwurf, Migrationsprotokoll und alle Journal-Einträge der App (sie enthalten Werte).
 * Übrig bleibt ein Journal-Eintrag „app.delete“ ohne Daten. Der Aufrufer legt vorher einen Schnappschuss an.
 */
import type { SqlTx } from '@forge/ports';
import { forgeError } from '@forge/foundation';
import { listAppViewsQuery } from './ddl.ts';
import { writeJournal, type WriteContext } from './journal.ts';
import { dropSearchIndex } from './search.ts';
import { linkTableName, q, tableName } from './sql.ts';
import { fail } from './write.ts';

export interface DeletedApp {
  appId: string;
  key: string;
  name: string;
  tables: number;
  records: number;
}

interface DefLike {
  app?: { name?: string };
  tables?: { id: string }[];
  relations?: { id: string; kind?: string }[];
}

export async function deleteApp(tx: SqlTx, ctx: WriteContext, appId: string): Promise<DeletedApp> {
  const [app] = await tx.all<{ id: string; key: string }>('SELECT id, key FROM _forge_app WHERE id = ?', [appId]);
  if (!app) return fail(forgeError('app.missing', 'App nicht gefunden'));
  // Alle Definitionen (Revisionen und Entwurf): auch früher entfernte Tabellen sollen nicht liegen bleiben
  const defs = [
    ...(await tx.all<{ definition: string }>('SELECT definition FROM _forge_app_revision WHERE app_id = ? ORDER BY revision', [appId])),
    ...(await tx.all<{ definition: string }>('SELECT definition FROM _forge_app_draft WHERE app_id = ?', [appId])),
  ].map((r) => JSON.parse(r.definition) as DefLike);
  const name = [...defs].reverse().find((d) => d.app?.name)?.app?.name ?? app.key;
  const tableIds = [...new Set(defs.flatMap((d) => (d.tables ?? []).map((t) => t.id)))];
  const linkIds = [...new Set(defs.flatMap((d) => (d.relations ?? []).filter((r) => r.kind === 'many_to_many').map((r) => r.id)))];
  const existing = new Set((await tx.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table'")).map((r) => r.name));

  let records = 0;
  for (const id of tableIds) if (existing.has(tableName(id))) records += Number((await tx.all<{ n: number }>(`SELECT count(*) AS n FROM ${q(tableName(id))} WHERE _deleted_at IS NULL`))[0]?.n ?? 0);

  // Fremdschlüssel zwischen den Tabellen der App erst am Ende prüfen – dann ist alles entfernt
  await tx.run('PRAGMA defer_foreign_keys = ON');
  const views = listAppViewsQuery(app.key);
  for (const v of await tx.all<{ name: string }>(views.sql, views.params)) await tx.run(`DROP VIEW ${q(v.name)}`);
  for (const id of linkIds) await tx.run(`DROP TABLE IF EXISTS ${q(linkTableName(id))}`);
  for (const id of tableIds) {
    await dropSearchIndex(tx, id);
    await tx.run(`DROP TABLE IF EXISTS ${q(tableName(id))}`);
  }
  await tx.run('DELETE FROM _forge_schema_migration WHERE app_id = ?', [appId]);
  await tx.run('DELETE FROM _forge_app_draft WHERE app_id = ?', [appId]);
  await tx.run('DELETE FROM _forge_app_revision WHERE app_id = ?', [appId]);
  await tx.run('DELETE FROM _forge_app WHERE id = ?', [appId]);
  // Journal-Einträge enthalten Werte – mit der App entfernen; nur der Löschvermerk bleibt (ohne app_id, ohne Daten)
  await tx.run('DELETE FROM _forge_journal WHERE app_id = ?', [appId]);
  await writeJournal(tx, ctx, { kind: 'app.delete', payload: { appId, key: app.key, name, tables: tableIds.length, records } });
  return { appId, key: app.key, name, tables: tableIds.length, records };
}
