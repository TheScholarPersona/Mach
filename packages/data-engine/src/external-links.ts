/**
 * Zuordnung eigener Einträge zu Einträgen eines fremden Dienstes (ADR-0106, zuerst Apple Kalender und Erinnerungen).
 * Je Verknüpfung (link_id) ein Paar aus fremder Kennung und Eintrag samt zuletzt abgeglichenem Stand (`base`) – die
 * Grundlage dafür, Änderungen beider Seiten zu erkennen. Plattformdaten dieses Geräts: nicht im Journal, nicht synchronisiert.
 * Die Funktionen laufen in der Transaktion des Aufrufers, damit Einträge und Zuordnung gemeinsam geschrieben werden.
 */
import type { SqlTx } from '@forge/ports';

export interface ExternalPair {
  externalId: string;
  recordId: string;
  base: Record<string, unknown>;
}

export async function listExternalPairs(tx: SqlTx, linkId: string): Promise<ExternalPair[]> {
  const rows = await tx.all<{ external_id: string; record_id: string; base: string }>('SELECT external_id, record_id, base FROM _forge_external_link WHERE link_id = ? ORDER BY external_id', [linkId]);
  return rows.map((r) => ({ externalId: r.external_id, recordId: r.record_id, base: JSON.parse(r.base) as Record<string, unknown> }));
}

/** Eigene Einträge mit Zuordnung in einer der Verknüpfungen. */
export async function linkedRecords(tx: SqlTx, linkIds: readonly string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (const id of linkIds) for (const r of await tx.all<{ record_id: string }>('SELECT record_id FROM _forge_external_link WHERE link_id = ?', [id])) out.add(r.record_id);
  return out;
}

export async function saveExternalPair(tx: SqlTx, linkId: string, p: ExternalPair, syncedAt: string): Promise<void> {
  // Ein Eintrag gehört je Verknüpfung zu höchstens einer fremden Kennung (z. B. nach dem Neuanlegen auf der anderen Seite)
  await tx.run('DELETE FROM _forge_external_link WHERE link_id = ? AND record_id = ? AND external_id <> ?', [linkId, p.recordId, p.externalId]);
  await tx.run(
    `INSERT INTO _forge_external_link (link_id, external_id, record_id, base, synced_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(link_id, external_id) DO UPDATE SET record_id = excluded.record_id, base = excluded.base, synced_at = excluded.synced_at`,
    [linkId, p.externalId, p.recordId, JSON.stringify(p.base), syncedAt],
  );
}

export async function deleteExternalPair(tx: SqlTx, linkId: string, externalId: string): Promise<void> {
  await tx.run('DELETE FROM _forge_external_link WHERE link_id = ? AND external_id = ?', [linkId, externalId]);
}

/** Alle Paare einer Verknüpfung vergessen (Verknüpfung getrennt); die Einträge selbst bleiben. */
export async function dropExternalLink(tx: SqlTx, linkId: string): Promise<void> {
  await tx.run('DELETE FROM _forge_external_link WHERE link_id = ?', [linkId]);
}

/** Eintrag liegt beim fremden Dienst jetzt in einer anderen verknüpften Liste: Paar mitnehmen. */
export async function moveExternalPair(tx: SqlTx, fromLinkId: string, toLinkId: string, externalId: string): Promise<void> {
  await tx.run('DELETE FROM _forge_external_link WHERE link_id = ? AND external_id = ?', [toLinkId, externalId]);
  await tx.run('UPDATE _forge_external_link SET link_id = ? WHERE link_id = ? AND external_id = ?', [toLinkId, fromLinkId, externalId]);
}
