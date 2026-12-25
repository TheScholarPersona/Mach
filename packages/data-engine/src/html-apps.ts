/**
 * HTML-Apps (Stufe K1, ADR-0035): eingelesene interaktive HTML-Dateien mit Fassungen und gespeichertem Zustand
 * (Ersatz für localStorage). Tabellen _forge_html_* (Plattform-Migration 4) – Teil jedes Backups.
 * Schreibende Funktionen laufen in einer Schreibtransaktion des Aufrufers und schreiben ins Journal (Regel 7).
 */
import type { SqlTx } from '@forge/ports';
import { writeJournal, type WriteContext } from './journal.ts';

/** Ältere Fassungen über diese Zahl hinaus werden beim Einlesen einer neuen Fassung entfernt. */
export const HTML_VERSIONS_KEPT = 10;

export interface HtmlAppSummary {
  id: string;
  name: string;
  description: string | null;
  version: number;
  size: number;
  fileName: string | null;
  analysis: unknown;
  stateKeys: number;
  stateBytes: number;
  /** Abgelöst durch eine CUONG-OS-App (Stufe K1b): nur noch lesend. */
  archived: boolean;
  /** Datenbrücke (Stufe K2b): freigegebene CUONG-OS-Tabellen. */
  grants: HtmlGrant[];
  replacedBy: string | null;
  /** Als Reiter in eine CUONG-OS-App eingebettet (ADR-0102); null = eigenständig. */
  embed: HtmlEmbed | null;
  createdAt: string;
  updatedAt: string;
}

/** Freigabe einer CUONG-OS-Tabelle für eine HTML-App (Stufe K2b, ADR-0042). */
export interface HtmlGrant {
  appId: string;
  tableId: string;
  /** „propose“ nur bei der REST-API (Agenten-Vorschläge, ADR-0060). */
  mode: 'read' | 'write' | 'propose';
}

/**
 * Einbettung einer HTML-App als Reiter in eine CUONG-OS-App (ADR-0102). Die Tabellen dieser App sind für die
 * HTML-App mit `mode` erreichbar – auch Tabellen, die später dazukommen.
 */
export interface HtmlEmbed {
  appId: string;
  /** Name des Reiters; null = Name der HTML-App. */
  label: string | null;
  mode: 'read' | 'write';
}

export interface HtmlVersionInfo {
  version: number;
  sha256: string;
  size: number;
  fileName: string | null;
  createdAt: string;
}

export async function listHtmlApps(tx: SqlTx): Promise<HtmlAppSummary[]> {
  const rows = await tx.all<{ id: string; name: string; description: string | null; current_version: number; created_at: string; updated_at: string; settings: string; size: number; file_name: string | null; analysis: string; n: number; b: number | null }>(
    `SELECT a.id, a.name, a.description, a.current_version, a.created_at, a.updated_at, a.settings, v.size, v.file_name, v.analysis,
            (SELECT count(*) FROM _forge_html_state s WHERE s.app_id = a.id) AS n,
            (SELECT sum(length(CAST(s.key AS BLOB)) + length(CAST(s.value AS BLOB))) FROM _forge_html_state s WHERE s.app_id = a.id) AS b
       FROM _forge_html_app a JOIN _forge_html_version v ON v.app_id = a.id AND v.version = a.current_version
      ORDER BY a.name COLLATE NOCASE, a.created_at`,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    version: Number(r.current_version),
    size: Number(r.size),
    fileName: r.file_name,
    analysis: JSON.parse(r.analysis) as unknown,
    stateKeys: Number(r.n),
    stateBytes: Number(r.b ?? 0),
    archived: (JSON.parse(r.settings) as { archived?: boolean }).archived === true,
    replacedBy: (JSON.parse(r.settings) as { replacedBy?: string }).replacedBy ?? null,
    grants: grantsOf(r.settings),
    embed: embedOf(r.settings),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export async function insertHtmlApp(tx: SqlTx, ctx: WriteContext, row: { id: string; name: string; description?: string; content: Uint8Array; sha256: string; fileName: string | null; analysis: unknown }): Promise<void> {
  const now = ctx.ws.nowIso();
  await tx.run('INSERT INTO _forge_html_app (id, name, description, current_version, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)', [row.id, row.name, row.description ?? null, now, now]);
  await tx.run('INSERT INTO _forge_html_version (app_id, version, sha256, size, content, file_name, analysis, created_at) VALUES (?, 1, ?, ?, ?, ?, ?, ?)', [row.id, row.sha256, row.content.length, row.content, row.fileName, JSON.stringify(row.analysis), now]);
  await writeJournal(tx, ctx, { kind: 'html.import', payload: { htmlAppId: row.id, name: row.name, version: 1, sha256: row.sha256, size: row.content.length } });
}

/** Neue Fassung; gibt die neue Versionsnummer zurück oder null, wenn die App fehlt. */
export async function addHtmlVersion(tx: SqlTx, ctx: WriteContext, id: string, v: { content: Uint8Array; sha256: string; fileName: string | null; analysis: unknown }): Promise<number | null> {
  const [a] = await tx.all<{ current_version: number }>('SELECT current_version FROM _forge_html_app WHERE id = ?', [id]);
  if (!a) return null;
  const [m] = await tx.all<{ v: number }>('SELECT max(version) AS v FROM _forge_html_version WHERE app_id = ?', [id]);
  const next = Number(m?.v ?? 0) + 1;
  const now = ctx.ws.nowIso();
  await tx.run('INSERT INTO _forge_html_version (app_id, version, sha256, size, content, file_name, analysis, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, next, v.sha256, v.content.length, v.content, v.fileName, JSON.stringify(v.analysis), now]);
  await tx.run('UPDATE _forge_html_app SET current_version = ?, updated_at = ? WHERE id = ?', [next, now, id]);
  await tx.run('DELETE FROM _forge_html_version WHERE app_id = ? AND version <= ?', [id, next - HTML_VERSIONS_KEPT]);
  await writeJournal(tx, ctx, { kind: 'html.update', payload: { htmlAppId: id, version: next, previous: Number(a.current_version), sha256: v.sha256, size: v.content.length } });
  return next;
}

export async function htmlVersions(tx: SqlTx, id: string): Promise<HtmlVersionInfo[]> {
  const rows = await tx.all<{ version: number; sha256: string; size: number; file_name: string | null; created_at: string }>('SELECT version, sha256, size, file_name, created_at FROM _forge_html_version WHERE app_id = ? ORDER BY version DESC', [id]);
  return rows.map((r) => ({ version: Number(r.version), sha256: r.sha256, size: Number(r.size), fileName: r.file_name, createdAt: r.created_at }));
}

export async function loadHtmlContent(tx: SqlTx, id: string, version?: number): Promise<{ name: string; version: number; content: Uint8Array; fileName: string | null } | null> {
  const [r] = await tx.all<{ name: string; version: number; content: Uint8Array; file_name: string | null }>(
    `SELECT a.name, v.version, v.content, v.file_name FROM _forge_html_app a JOIN _forge_html_version v ON v.app_id = a.id
      WHERE a.id = ? AND v.version = ${version === undefined ? 'a.current_version' : '?'}`,
    version === undefined ? [id] : [id, version],
  );
  return r ? { name: r.name, version: Number(r.version), content: new Uint8Array(r.content), fileName: r.file_name } : null;
}

export async function loadHtmlState(tx: SqlTx, id: string): Promise<Record<string, string>> {
  const rows = await tx.all<{ key: string; value: string }>('SELECT key, value FROM _forge_html_state WHERE app_id = ?', [id]);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function htmlStateBytes(tx: SqlTx, id: string): Promise<number> {
  const [r] = await tx.all<{ b: number | null }>('SELECT sum(length(CAST(key AS BLOB)) + length(CAST(value AS BLOB))) AS b FROM _forge_html_state WHERE app_id = ?', [id]);
  return Number(r?.b ?? 0);
}

/** Änderungen am gespeicherten Zustand; ins Journal kommen nur Schlüssel und Größe (Werte können groß sein). */
export async function applyHtmlState(tx: SqlTx, ctx: WriteContext, id: string, diff: { set: Record<string, string>; remove: string[]; clear: boolean }): Promise<boolean> {
  const [a] = await tx.all<{ n: number }>('SELECT 1 AS n FROM _forge_html_app WHERE id = ?', [id]);
  if (!a) return false;
  if (diff.clear) await tx.run('DELETE FROM _forge_html_state WHERE app_id = ?', [id]);
  for (const k of diff.remove) await tx.run('DELETE FROM _forge_html_state WHERE app_id = ? AND key = ?', [id, k]);
  for (const [k, v] of Object.entries(diff.set)) await tx.run('INSERT INTO _forge_html_state (app_id, key, value) VALUES (?, ?, ?) ON CONFLICT (app_id, key) DO UPDATE SET value = excluded.value', [id, k, v]);
  await writeJournal(tx, ctx, { kind: 'html.state', payload: { htmlAppId: id, set: Object.keys(diff.set).slice(0, 200), remove: diff.remove.slice(0, 200), clear: diff.clear, bytes: Object.values(diff.set).reduce((n, v) => n + v.length, 0) } });
  return true;
}

export async function renameHtmlApp(tx: SqlTx, ctx: WriteContext, id: string, name: string, description?: string | null): Promise<boolean> {
  const r = await tx.run('UPDATE _forge_html_app SET name = ?, description = ?, updated_at = ? WHERE id = ?', [name, description ?? null, ctx.ws.nowIso(), id]);
  if (r.changes) await writeJournal(tx, ctx, { kind: 'html.rename', payload: { htmlAppId: id, name } });
  return r.changes > 0;
}

export async function deleteHtmlApp(tx: SqlTx, ctx: WriteContext, id: string): Promise<boolean> {
  await tx.run('DELETE FROM _forge_html_state WHERE app_id = ?', [id]);
  await tx.run('DELETE FROM _forge_html_version WHERE app_id = ?', [id]);
  const r = await tx.run('DELETE FROM _forge_html_app WHERE id = ?', [id]);
  if (r.changes) await writeJournal(tx, ctx, { kind: 'html.delete', payload: { htmlAppId: id } });
  return r.changes > 0;
}

/** Abgelöst-Status setzen oder aufheben (Stufe K1b); null = App fehlt. */
export async function setHtmlAppArchived(tx: SqlTx, ctx: WriteContext, id: string, archived: boolean, replacedBy?: string): Promise<boolean> {
  const [a] = await tx.all<{ settings: string }>('SELECT settings FROM _forge_html_app WHERE id = ?', [id]);
  if (!a) return false;
  const settings = { ...(JSON.parse(a.settings) as Record<string, unknown>), archived, ...(archived ? { replacedBy: replacedBy ?? null, archivedAt: ctx.ws.nowIso() } : { replacedBy: null }) };
  await tx.run('UPDATE _forge_html_app SET settings = ?, updated_at = ? WHERE id = ?', [JSON.stringify(settings), ctx.ws.nowIso(), id]);
  await writeJournal(tx, ctx, { kind: 'html.archive', payload: { htmlAppId: id, archived, replacedBy: replacedBy ?? null } });
  return true;
}

const grantsOf = (settings: string): HtmlGrant[] =>
  ((JSON.parse(settings) as { grants?: HtmlGrant[] }).grants ?? []).filter((g) => g && typeof g.appId === 'string' && typeof g.tableId === 'string' && (g.mode === 'read' || g.mode === 'write'));

/** Freigaben einer HTML-App; null = App fehlt. */
export async function htmlGrants(tx: SqlTx, id: string): Promise<HtmlGrant[] | null> {
  const [a] = await tx.all<{ settings: string }>('SELECT settings FROM _forge_html_app WHERE id = ?', [id]);
  return a ? grantsOf(a.settings) : null;
}

/** Freigaben ersetzen (Stufe K2b); im Journal ohne Daten, nur welche Tabellen mit welchem Recht. null = App fehlt. */
export async function setHtmlGrants(tx: SqlTx, ctx: WriteContext, id: string, grants: HtmlGrant[]): Promise<boolean> {
  const [a] = await tx.all<{ settings: string }>('SELECT settings FROM _forge_html_app WHERE id = ?', [id]);
  if (!a) return false;
  const settings = { ...(JSON.parse(a.settings) as Record<string, unknown>), grants };
  await tx.run('UPDATE _forge_html_app SET settings = ?, updated_at = ? WHERE id = ?', [JSON.stringify(settings), ctx.ws.nowIso(), id]);
  await writeJournal(tx, ctx, { kind: 'html.grant', payload: { htmlAppId: id, grants } });
  return true;
}

const embedOf = (settings: string): HtmlEmbed | null => {
  const e = (JSON.parse(settings) as { embed?: Partial<HtmlEmbed> | null }).embed;
  if (!e || typeof e.appId !== 'string' || (e.mode !== 'read' && e.mode !== 'write')) return null;
  return { appId: e.appId, label: typeof e.label === 'string' && e.label.trim() ? e.label : null, mode: e.mode };
};

/** Einbettung einer HTML-App; undefined = App fehlt. */
export async function htmlEmbed(tx: SqlTx, id: string): Promise<HtmlEmbed | null | undefined> {
  const [a] = await tx.all<{ settings: string }>('SELECT settings FROM _forge_html_app WHERE id = ?', [id]);
  return a ? embedOf(a.settings) : undefined;
}

/** Einbettung setzen oder aufheben (ADR-0102); im Journal nur App, Name und Recht. false = App fehlt. */
export async function setHtmlEmbed(tx: SqlTx, ctx: WriteContext, id: string, embed: HtmlEmbed | null): Promise<boolean> {
  const [a] = await tx.all<{ settings: string }>('SELECT settings FROM _forge_html_app WHERE id = ?', [id]);
  if (!a) return false;
  const settings = { ...(JSON.parse(a.settings) as Record<string, unknown>), embed };
  await tx.run('UPDATE _forge_html_app SET settings = ?, updated_at = ? WHERE id = ?', [JSON.stringify(settings), ctx.ws.nowIso(), id]);
  await writeJournal(tx, ctx, { kind: 'html.embed', payload: { htmlAppId: id, embed } });
  return true;
}

export async function isHtmlAppArchived(tx: SqlTx, id: string): Promise<boolean> {
  const [a] = await tx.all<{ settings: string }>('SELECT settings FROM _forge_html_app WHERE id = ?', [id]);
  return !!a && (JSON.parse(a.settings) as { archived?: boolean }).archived === true;
}
