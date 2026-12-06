/** Entwürfe aus dem Studio (Plattformschema 2). Entwürfe ändern nie Fachdaten (docs/architecture/01 §5.2). */
import { forgeError } from '@forge/foundation';
import { fail } from './write.ts';
import type { SqlTx } from '@forge/ports';
import type { Workspace } from './workspace.ts';

export async function saveDraft(ws: Workspace, appId: string, definitionJson: string, actor: string): Promise<void> {
  await ws.storage.transaction((tx) =>
    tx.run(
      'INSERT INTO _forge_app_draft (app_id, definition, updated_at, updated_by) VALUES (?, ?, ?, ?) ON CONFLICT(app_id) DO UPDATE SET definition = excluded.definition, updated_at = excluded.updated_at, updated_by = excluded.updated_by',
      [appId, definitionJson, ws.nowIso(), actor],
    ),
  );
}

export async function loadDraft(ws: Workspace, appId: string): Promise<{ definition: string; updatedAt: string } | null> {
  const [r] = await ws.storage.transaction((tx) => tx.all<{ definition: string; updated_at: string }>('SELECT definition, updated_at FROM _forge_app_draft WHERE app_id = ?', [appId]), 'read');
  return r ? { definition: r.definition, updatedAt: r.updated_at } : null;
}

export async function deleteDraftTx(tx: SqlTx, appId: string, expected?:string): Promise<void> {
  if(expected!==undefined){
    const r=await tx.run('DELETE FROM _forge_app_draft WHERE app_id = ? AND definition = ?', [appId,expected]);
    if(r.changes!==1) fail(forgeError('migration.draft_changed','Der Entwurf wurde zwischenzeitlich verändert. Bitte erneut prüfen.'));
  }else await tx.run('DELETE FROM _forge_app_draft WHERE app_id = ?', [appId]);
}

export async function deleteDraft(ws: Workspace, appId: string): Promise<void> {
  await ws.storage.transaction((tx) => deleteDraftTx(tx, appId));
}

export async function listApps(ws: Workspace): Promise<{ id: string; key: string; activeRevision: number; definition: string; hasDraft: boolean }[]> {
  const rows = await ws.storage.transaction(
    (tx) =>
      tx.all<{ id: string; key: string; active_revision: number; definition: string; has_draft: number }>(
        `SELECT a.id, a.key, a.active_revision, r.definition, (d.app_id IS NOT NULL) AS has_draft
         FROM _forge_app a JOIN _forge_app_revision r ON r.app_id = a.id AND r.revision = a.active_revision
         LEFT JOIN _forge_app_draft d ON d.app_id = a.id
         WHERE a.archived_at IS NULL ORDER BY a.created_at`,
      ),
    'read',
  );
  return rows.map((r) => ({ id: r.id, key: r.key, activeRevision: Number(r.active_revision), definition: r.definition, hasDraft: Number(r.has_draft) === 1 }));
}
