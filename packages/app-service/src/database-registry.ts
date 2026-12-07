/**
 * Mehrere Datenbanken im Browser (ADR-0061): Verzeichnis der Datenbanken mit Namen und der aktiven Datenbank.
 * Reine Funktionen – das Lesen und Schreiben der Verzeichnisdatei im OPFS übernimmt der Worker.
 * Physische Namen (Datenbankdatei, Datei- und Schnappschuss-Verzeichnis) entstehen nur aus der ID (Projektregel 5).
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';

/** ID der Datenbank, die es vor ADR-0061 schon gab – ihre Dateinamen bleiben unverändert. */
export const DEFAULT_DATABASE_ID = 'forge-workspace';
export const DEFAULT_DATABASE_NAME = 'Meine Daten';
export const MAX_DATABASES = 20;
const MAX_NAME = 60;
const ID_PATTERN = /^db_[a-z0-9]{10}$/;

export interface DatabaseEntry {
  id: string;
  name: string;
  createdAt: string;
}

export interface DatabaseRegistry {
  version: 1;
  active: string;
  databases: DatabaseEntry[];
}

/** Speicherorte im OPFS, nur aus der ID abgeleitet; die erste Datenbank behält ihre bisherigen Namen. */
export function databaseLocations(id: string): { file: string; blobs: string; snapshots: string } {
  if (id === DEFAULT_DATABASE_ID) return { file: id, blobs: 'forge-blobs', snapshots: 'forge-snapshots' };
  return { file: id, blobs: `forge-blobs-${id}`, snapshots: `forge-snapshots-${id}` };
}

/** Neue ID aus Zufallsbytes (mindestens 10). */
export function newDatabaseId(random: Uint8Array): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 10; i++) s += alphabet[random[i]! % alphabet.length];
  return `db_${s}`;
}

const defaultRegistry = (now: string): DatabaseRegistry => ({ version: 1, active: DEFAULT_DATABASE_ID, databases: [{ id: DEFAULT_DATABASE_ID, name: DEFAULT_DATABASE_NAME, createdAt: now }] });
const validId = (id: unknown): id is string => id === DEFAULT_DATABASE_ID || (typeof id === 'string' && ID_PATTERN.test(id));

/**
 * Verzeichnis lesen. Fehlt es oder ist es beschädigt, gilt die bisherige einzelne Datenbank – so startet CUONG OS immer.
 * Unbekannte oder doppelte Einträge werden übergangen; die erste Datenbank ist immer enthalten.
 */
export function parseRegistry(text: string | null, now: string): DatabaseRegistry {
  if (!text) return defaultRegistry(now);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return defaultRegistry(now);
  }
  const r = raw as Partial<DatabaseRegistry> | null;
  if (!r || r.version !== 1 || !Array.isArray(r.databases)) return defaultRegistry(now);
  const seen = new Set<string>();
  const databases: DatabaseEntry[] = [];
  for (const d of r.databases as Partial<DatabaseEntry>[]) {
    if (!d || !validId(d.id) || seen.has(d.id)) continue;
    seen.add(d.id);
    const name = typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, MAX_NAME) : d.id === DEFAULT_DATABASE_ID ? DEFAULT_DATABASE_NAME : d.id;
    databases.push({ id: d.id, name, createdAt: typeof d.createdAt === 'string' ? d.createdAt : now });
  }
  if (!seen.has(DEFAULT_DATABASE_ID)) databases.unshift({ id: DEFAULT_DATABASE_ID, name: DEFAULT_DATABASE_NAME, createdAt: now });
  const active = typeof r.active === 'string' && seen.has(r.active) ? r.active : DEFAULT_DATABASE_ID;
  return { version: 1, active, databases };
}

export const serializeRegistry = (r: DatabaseRegistry): string => JSON.stringify(r, null, 2);

function checkName(reg: DatabaseRegistry, raw: string, exceptId?: string): Result<string> {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name) return err(forgeError('database.name', 'Bitte einen Namen angeben'));
  if (name.length > MAX_NAME) return err(forgeError('database.name', `Der Name ist zu lang (höchstens ${MAX_NAME} Zeichen)`));
  if (reg.databases.some((d) => d.id !== exceptId && d.name.toLocaleLowerCase('de-DE') === name.toLocaleLowerCase('de-DE'))) return err(forgeError('database.name_taken', `Es gibt schon eine Datenbank „${name}“`));
  return ok(name);
}

const find = (reg: DatabaseRegistry, id: string): Result<DatabaseEntry> => {
  const d = reg.databases.find((x) => x.id === id);
  return d ? ok(d) : err(forgeError('database.not_found', 'Datenbank nicht gefunden'));
};

export function addDatabase(reg: DatabaseRegistry, input: { id: string; name: string; now: string }): Result<DatabaseRegistry> {
  if (reg.databases.length >= MAX_DATABASES) return err(forgeError('database.too_many', `Höchstens ${MAX_DATABASES} Datenbanken`));
  if (!ID_PATTERN.test(input.id) || reg.databases.some((d) => d.id === input.id)) return err(forgeError('database.id', 'Ungültige oder doppelte ID'));
  const name = checkName(reg, input.name);
  if (!name.ok) return name;
  return ok({ ...reg, databases: [...reg.databases, { id: input.id, name: name.value, createdAt: input.now }] });
}

export function renameDatabase(reg: DatabaseRegistry, id: string, raw: string): Result<DatabaseRegistry> {
  const d = find(reg, id);
  if (!d.ok) return d;
  const name = checkName(reg, raw, id);
  if (!name.ok) return name;
  return ok({ ...reg, databases: reg.databases.map((x) => (x.id === id ? { ...x, name: name.value } : x)) });
}

/** Entfernen: nie die geöffnete Datenbank (erst wechseln), nie die letzte. */
export function removeDatabase(reg: DatabaseRegistry, id: string): Result<DatabaseRegistry> {
  const d = find(reg, id);
  if (!d.ok) return d;
  if (id === reg.active) return err(forgeError('database.active', 'Die geöffnete Datenbank lässt sich nicht löschen – zuerst eine andere öffnen'));
  if (reg.databases.length <= 1) return err(forgeError('database.last', 'Die letzte Datenbank lässt sich nicht löschen'));
  return ok({ ...reg, databases: reg.databases.filter((x) => x.id !== id) });
}

export function activateDatabase(reg: DatabaseRegistry, id: string): Result<DatabaseRegistry> {
  const d = find(reg, id);
  if (!d.ok) return d;
  return ok({ ...reg, active: id });
}

/** Dateiname zum Speichern: Name der Datenbank und Zeitpunkt, z. B. „cuong-privat-2026-12-07-10-15-00.forgebackup“. */
export function databaseFileName(name: string, original: string): string {
  const slug = name.toLocaleLowerCase('de-DE').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'datenbank';
  const m = /(\d{4}-\d{2}-\d{2}-\d{2}-\d{2}-\d{2})(\.forgebackup(?:\.age)?|\.sqlite3)$/.exec(original);
  return m ? `cuong-${slug}-${m[1]}${m[2]}` : original;
}
