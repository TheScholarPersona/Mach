/**
 * Veröffentlichen von App-Definitionen. Phase 2.2: erstmaliges Anlegen einer App.
 * Änderungen bestehender Apps laufen über den Migrationsplaner (Phase 2.5).
 */
import { forgeError, type Result } from '@forge/foundation';
import { checkDefinitionFormulas } from '@forge/formula';
import { canonicalDefinition, definitionHash, loadDefinition, type AppDefinition } from '@forge/definition';
import type { SqlTx } from '@forge/ports';
import { createLinkTableStatements, createTableStatements, createViewStatements, listAppViewsQuery } from './ddl.ts';
import { writeJournal, type RemoteOrigin } from './journal.ts';
import { buildAppModel, type AppModel } from './model.ts';
import { q } from './sql.ts';
import { syncSearchIndexes } from './search.ts';
import { fail, inWriteTransaction } from './write.ts';
import type { Workspace } from './workspace.ts';

export type RevisionSource = 'studio' | 'import' | 'ai' | 'template' | 'upgrade';

export interface PublishedApp {
  model: AppModel;
  revision: number;
  hash: string;
}

/** Baut alle Views einer App neu auf (nach jeder Veröffentlichung). */
export async function rebuildViews(tx: SqlTx, model: AppModel): Promise<void> {
  const list = listAppViewsQuery(model.def.app.key);
  for (const v of await tx.all<{ name: string }>(list.sql, list.params)) await tx.run(`DROP VIEW ${q(v.name)}`);
  for (const s of createViewStatements(model)) await tx.run(s);
}

/** Legt eine neue App an: Revision speichern, Tabellen, Verknüpfungstabellen, Indizes, Views – in einer Transaktion. */
export async function createApp(ws: Workspace, input: unknown, opts: { actor: string; source?: RevisionSource; remote?: RemoteOrigin; txId?: string }): Promise<Result<PublishedApp>> {
  const loaded = loadDefinition(input);
  if (!loaded.valid || !loaded.definition) {
    const first = loaded.issues.find((i) => i.severity === 'error');
    return { ok: false, error: forgeError('publish.invalid', `Definition ungültig: ${first?.message ?? 'unbekannt'}`, { path: first?.path, details: { issues: loaded.issues } }) };
  }
  const def: AppDefinition = loaded.definition;
  const external = (def.relations ?? []).filter((r) => r.to.appId && r.to.appId !== def.app.id);
  if (external.length) return { ok: false, error: forgeError('publish.external_relation', 'Beziehungen in andere Apps werden noch nicht unterstützt') };
  const formulaIssue = checkDefinitionFormulas(def)[0];
  if (formulaIssue) return { ok: false, error: forgeError('publish.invalid', `Formel: ${formulaIssue.message}`, { path: formulaIssue.path }) };
  const model = buildAppModel(def);
  const hash = definitionHash(def);

  return inWriteTransaction(ws, opts.actor, async (tx, ctx) => {
    const [exists] = await tx.all<{ id: string }>('SELECT id FROM _forge_app WHERE id = ? OR key = ?', [def.app.id, def.app.key]);
    if (exists) fail(forgeError('publish.app_exists', exists.id === def.app.id ? 'App mit dieser ID existiert bereits' : `App-Key „${def.app.key}“ ist bereits vergeben`));
    const now = ws.nowIso();
    await tx.run('INSERT INTO _forge_app (id, key, active_revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [def.app.id, def.app.key, def.app.revision, now, now]);
    await tx.run(
      'INSERT INTO _forge_app_revision (app_id, revision, format_version, status, definition, sha256, parent_revision, created_at, created_by, source) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)',
      [def.app.id, def.app.revision, def.formatVersion, 'published', canonicalDefinition(def), hash, now, opts.actor, opts.source ?? 'studio'],
    );
    for (const tm of model.tables.values()) for (const s of createTableStatements(tm, model)) await tx.run(s);
    for (const s of createLinkTableStatements(model)) await tx.run(s);
    await rebuildViews(tx, model);
    await syncSearchIndexes(tx, model);
    await writeJournal(tx, ctx, { kind: 'definition.publish', appId: def.app.id, payload: { revision: def.app.revision, parentRevision: null, sha256: hash } });
    return { model, revision: def.app.revision, hash };
  }, undefined, { ...(opts.remote ? { remote: opts.remote } : {}), ...(opts.txId ? { txId: opts.txId } : {}) });
}

/** Lädt die aktive Revision einer App und baut das Laufzeitmodell. */
export async function loadActiveApp(ws: Workspace, appId: string): Promise<Result<AppModel>> {
  const rows = await ws.storage.transaction(
    (tx) =>
      tx.all<{ definition: string }>(
        'SELECT r.definition FROM _forge_app a JOIN _forge_app_revision r ON r.app_id = a.id AND r.revision = a.active_revision WHERE a.id = ?',
        [appId],
      ),
    'read',
  );
  if (!rows[0]) return { ok: false, error: forgeError('app.not_found', `App ${appId} nicht gefunden`) };
  const loaded = loadDefinition(rows[0].definition);
  if (!loaded.definition) return { ok: false, error: forgeError('app.definition_invalid', 'Gespeicherte Definition ist ungültig', { details: { issues: loaded.issues } }) };
  return { ok: true, value: buildAppModel(loaded.definition) };
}
