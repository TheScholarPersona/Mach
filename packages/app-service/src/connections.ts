/**
 * REST-Verbindungen (Stufe R1, ADR-0046) – rein, ohne Netz und Speicher.
 *
 *  - Netz-Freigaben: Liste erlaubter Herkünfte („https://api.example.org“, „http://localhost:*“). Dasselbe Muster prüft das
 *    Boot-Skript, bevor es die Netzwerkregel (CSP connect-src) setzt; ohne Freigabe bleibt CUONG OS offline.
 *  - Verbindung: Adresse, Methode, Kopfzeilen, Pfad zur Liste in der Antwort, Zieltabelle, Feldzuordnung, Importmodus.
 *    Die Antwort wird zu Zeilen für denselben Importplan wie JSON und CSV (ADR-0044/0045).
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';
import type { ImportMode } from './data-exchange.ts';

/** Erlaubte Form einer Freigabe – identisch im Boot-Skript (tools/build/forge-single-file.ts), per Test abgeglichen. */
export const ORIGIN_PATTERN = '^(https?)://(localhost|127\\.0\\.0\\.1|\\[::1\\]|[a-z0-9-]+(\\.[a-z0-9-]+)+)(:(\\*|[0-9]{1,5}))?$';
export const DEFAULT_NETWORK_ALLOW: readonly string[] = ['http://localhost:*', 'http://127.0.0.1:*'];
export const NETWORK_ALLOW_KEY = 'forge:connect-src';
export const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

/** Freigabe normalisieren: Kleinschreibung, ohne Pfad und Schrägstrich am Ende; ungültig → null. */
export function normalizeOrigin(input: string): string | null {
  let s = input.trim().toLowerCase().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(s)) s = `https://${s}`;
  return new RegExp(ORIGIN_PATTERN).test(s) ? s : null;
}

/** Fällt eine Adresse unter eine der Freigaben? (Port „*“ = beliebig; ohne Port = Standardport.) */
export function isAllowed(url: string, allow: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  return allow.some((a) => {
    const m = new RegExp(ORIGIN_PATTERN).exec(a);
    if (!m) return false;
    const [, scheme, host, , , port] = m;
    if (`${scheme}:` !== u.protocol || host !== u.hostname.toLowerCase()) return false;
    if (port === '*') return true;
    const def = u.protocol === 'https:' ? '443' : '80';
    return (port ?? def) === (u.port || def);
  });
}

export interface Connection {
  id: string;
  name: string;
  method: 'GET' | 'POST';
  url: string;
  /** Kopfzeilen, z. B. Authorization – liegen im Arbeitsbereich (und damit in Backups). */
  headers: { name: string; value: string }[];
  body?: string;
  /** Pfad zur Liste in der Antwort, z. B. „data.items“; leer = Antwort selbst (Liste oder einzelnes Objekt). */
  path: string;
  target: { appId: string; tableId: string };
  /** Feld (Schlüssel oder Bezeichnung) ← Pfad im Element; leer = automatisch (gleichnamige Schlüssel). */
  mapping: { field: string; path: string }[];
  mode: ImportMode;
  /** Zuordnung vorhandener Einträge: 'id' oder Feldschlüssel. */
  match: string;
}

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const bad = (m: string) => err(forgeError('connection.invalid', m));

/** Verbindung prüfen (fremde Eingabe aus Dialog oder Backup). */
export function parseConnection(input: unknown, allow: readonly string[]): Result<Connection> {
  if (!isPlain(input)) return bad('Verbindung ungültig');
  const s = (k: string, max = 2000) => (typeof input[k] === 'string' ? (input[k] as string).slice(0, max) : '');
  const name = s('name', 120).trim();
  if (!name) return bad('Bitte einen Namen angeben');
  const url = s('url').trim();
  if (!/^https?:\/\//i.test(url)) return bad('Adresse muss mit http:// oder https:// beginnen');
  if (!isAllowed(url, allow)) return err(forgeError('connection.not_allowed', `Die Adresse ist nicht freigegeben – unter „Netz-Freigaben“ ${new URL(url).origin} hinzufügen`));
  const method = input.method === 'POST' ? 'POST' : 'GET';
  const headers = Array.isArray(input.headers) ? input.headers.filter(isPlain).map((h) => ({ name: String(h.name ?? '').trim().slice(0, 100), value: String(h.value ?? '').slice(0, 4000) })).filter((h) => /^[A-Za-z0-9-]+$/.test(h.name)).slice(0, 20) : [];
  const mapping = Array.isArray(input.mapping) ? input.mapping.filter(isPlain).map((m) => ({ field: String(m.field ?? '').trim().slice(0, 200), path: String(m.path ?? '').trim().slice(0, 300) })).filter((m) => m.field && m.path).slice(0, 200) : [];
  const t = isPlain(input.target) ? input.target : {};
  if (typeof t.appId !== 'string' || typeof t.tableId !== 'string') return bad('Bitte eine Zieltabelle wählen');
  const mode = input.mode === 'add' || input.mode === 'sync' ? input.mode : 'upsert';
  const id = s('id', 100) || '';
  return ok({ id, name, method, url, headers, ...(method === 'POST' && s('body', 100_000) ? { body: s('body', 100_000) } : {}), path: s('path', 300).trim(), target: { appId: t.appId, tableId: t.tableId }, mapping, mode, match: s('match', 200) || 'id' });
}

/** Wert an einem Pfad wie „data.items“, „result[0].list“ oder „a.b.0“. */
export function valueAt(root: unknown, path: string): unknown {
  if (!path.trim()) return root;
  let cur: unknown = root;
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (Array.isArray(cur) && /^\d+$/.test(part)) cur = cur[Number(part)];
    else if (isPlain(cur)) cur = cur[part];
    else return undefined;
  }
  return cur;
}

/** Antwort → Zeilen für den Importplan. Einzelnes Objekt = eine Zeile. Verschachtelte Werte nur über die Zuordnung. */
export function responseRows(json: unknown, c: Pick<Connection, 'path' | 'mapping'>): Result<{ id?: string; values: Record<string, unknown> }[]> {
  const list = valueAt(json, c.path);
  const items = Array.isArray(list) ? list : isPlain(list) ? [list] : null;
  if (!items) return err(forgeError('connection.path', c.path ? `Unter „${c.path}“ steht keine Liste` : 'Die Antwort ist weder Liste noch Objekt – bitte den Pfad zur Liste angeben'));
  const rows: { id?: string; values: Record<string, unknown> }[] = [];
  for (const item of items.slice(0, 50_000)) {
    if (!isPlain(item)) continue;
    const values: Record<string, unknown> = {};
    if (c.mapping.length) {
      for (const m of c.mapping) {
        const v = valueAt(item, m.path);
        values[m.field] = v === undefined ? null : typeof v === 'object' && v !== null && !Array.isArray(v) ? JSON.stringify(v) : v;
      }
    } else for (const [k, v] of Object.entries(item)) if (v === null || ['string', 'number', 'boolean'].includes(typeof v) || Array.isArray(v)) values[k] = v;
    rows.push({ values });
  }
  return ok(rows);
}

/** Schlüssel der ersten Elemente (Hilfe für die Zuordnung im Dialog), mit Pfaden für verschachtelte Objekte. */
export function samplePaths(json: unknown, path: string, depth = 2): string[] {
  const list = valueAt(json, path);
  const items = (Array.isArray(list) ? list : [list]).filter(isPlain).slice(0, 5);
  const out = new Set<string>();
  const walk = (o: Record<string, unknown>, prefix: string, d: number) => {
    for (const [k, v] of Object.entries(o)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (isPlain(v) && d > 0) walk(v, p, d - 1);
      else out.add(p);
    }
  };
  for (const i of items) walk(i, '', depth);
  return [...out].slice(0, 200);
}

/** Pfade, die zu Listen führen (für „Pfad zur Liste“), bis Tiefe 3. */
export function listPaths(json: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, p: string, d: number) => {
    if (Array.isArray(v)) out.push(p);
    else if (isPlain(v) && d > 0) for (const [k, x] of Object.entries(v)) walk(x, p ? `${p}.${k}` : k, d - 1);
  };
  walk(json, '', 3);
  return out.slice(0, 50);
}
