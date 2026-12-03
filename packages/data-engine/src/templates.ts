/**
 * Gespeicherte App-Vorlagen (Stufe E3) – Tabelle _forge_template (Plattform-Migration 3).
 * Liegt in der Arbeitsbereichs-Datenbank und ist damit Teil jedes Backups.
 */
import type { SqlTx } from '@forge/ports';

export interface StoredTemplate {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  /** Größe des JSON in Bytes (UTF-8). */
  bytes: number;
}

export async function insertTemplate(tx: SqlTx, row: { id: string; name: string; description?: string; payload: string; createdAt: string; createdBy: string }): Promise<void> {
  await tx.run('INSERT INTO _forge_template (id, name, description, payload, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)', [row.id, row.name, row.description ?? null, row.payload, row.createdAt, row.createdBy]);
}

export async function listTemplates(tx: SqlTx): Promise<StoredTemplate[]> {
  const rows = await tx.all<{ id: string; name: string; description: string | null; created_at: string; bytes: number }>(
    'SELECT id, name, description, created_at, length(CAST(payload AS BLOB)) AS bytes FROM _forge_template ORDER BY name COLLATE NOCASE, created_at',
  );
  return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, createdAt: r.created_at, bytes: Number(r.bytes) }));
}

export async function loadTemplatePayload(tx: SqlTx, id: string): Promise<string | null> {
  const [r] = await tx.all<{ payload: string }>('SELECT payload FROM _forge_template WHERE id = ?', [id]);
  return r?.payload ?? null;
}

export async function deleteTemplate(tx: SqlTx, id: string): Promise<boolean> {
  return (await tx.run('DELETE FROM _forge_template WHERE id = ?', [id])).changes > 0;
}
