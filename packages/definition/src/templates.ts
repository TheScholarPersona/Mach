/**
 * App-Vorlagen (Stufe E3). Eine Vorlage ist eine App-Definition plus optionale Beispieldaten in einem offenen JSON-Format.
 * Beim Installieren bekommen ALLE IDs neue Werte (Regel 5: physische Namen hängen an IDs – zweimal dieselbe Vorlage
 * darf keine Tabellen teilen). Dateien von außen sind nicht vertrauenswürdig: Größe, Form und Mengen werden geprüft,
 * die Definition anschließend vollständig validiert (loadDefinition) und Beispieldaten laufen durch die Feldprüfung.
 */
import { err, forgeError, keyFromLabel, newId, ok, type IdPrefix, type RandomSource, type Result } from '@forge/foundation';
import type { AppDefinition } from './types.ts';

export const TEMPLATE_FORMAT = 'forge.template';
export const TEMPLATE_FORMAT_VERSION = 1;
export const MAX_TEMPLATE_BYTES = 8 * 1024 * 1024;
export const MAX_SAMPLE_RECORDS = 5000;

export type JsonCell = string | number | boolean | null | string[];

export interface TemplateRecord {
  /** Kennung innerhalb der Vorlage (für Verknüpfungen zwischen Beispieldatensätzen). */
  id: string;
  values: Record<string, JsonCell>;
}

export interface AppTemplate {
  format: typeof TEMPLATE_FORMAT;
  formatVersion: typeof TEMPLATE_FORMAT_VERSION;
  template: { name: string; description?: string; createdAt: string; forgeVersion?: string };
  definition: AppDefinition;
  /** Beispieldaten je Tabellen-ID (optional). */
  sampleData?: Record<string, TemplateRecord[]>;
}

const fail = (code: string, message: string): Result<never> => err(forgeError(`template.${code}`, message));
const ID = /^(app|tbl|fld|opt|rel|idx|viw|frm|pag|dsh|wdg|flt|aut|sec|rpt|nav)_[0-9a-z]{10,26}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Prüft die äußere Form einer Vorlage (Datei oder gespeicherter Eintrag). Die Definition prüft danach loadDefinition. */
export function parseTemplate(input: unknown, byteLength?: number): Result<AppTemplate> {
  if (byteLength !== undefined && byteLength > MAX_TEMPLATE_BYTES) return fail('too_large', 'Vorlage größer als 8 MB');
  if (!isObj(input)) return fail('not_object', 'Keine gültige Vorlage (JSON-Objekt erwartet)');
  if (input.format !== TEMPLATE_FORMAT) return fail('format', 'Keine CUONG-OS-Vorlage (format ≠ forge.template)');
  if (input.formatVersion !== TEMPLATE_FORMAT_VERSION) return fail('version', `Vorlagenformat ${String(input.formatVersion)} wird nicht unterstützt`);
  const t = input.template;
  if (!isObj(t) || typeof t.name !== 'string' || !t.name.trim() || t.name.length > 200) return fail('meta', 'Vorlage ohne gültigen Namen');
  if (t.description !== undefined && (typeof t.description !== 'string' || t.description.length > 2000)) return fail('meta', 'Beschreibung ungültig');
  if (!isObj(input.definition)) return fail('definition', 'Vorlage ohne App-Definition');
  if (input.sampleData !== undefined) {
    if (!isObj(input.sampleData)) return fail('sample', 'Beispieldaten ungültig');
    let n = 0;
    for (const [tableId, rows] of Object.entries(input.sampleData)) {
      if (!ID.test(tableId) || !tableId.startsWith('tbl_') || !Array.isArray(rows)) return fail('sample', 'Beispieldaten ungültig');
      for (const r of rows) {
        if (!isObj(r) || typeof r.id !== 'string' || r.id.length > 64 || !isObj(r.values)) return fail('sample', 'Beispieldatensatz ungültig');
        for (const [k, v] of Object.entries(r.values)) {
          const okCell = v === null || ['string', 'number', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every((x) => typeof x === 'string'));
          if (!ID.test(k) || !okCell) return fail('sample', 'Beispieldatensatz ungültig');
        }
        if (++n > MAX_SAMPLE_RECORDS) return fail('sample', `Höchstens ${MAX_SAMPLE_RECORDS} Beispieldatensätze`);
      }
    }
  }
  return ok(input as unknown as AppTemplate);
}

/** Alle IDs (nach Präfixmuster) in einem Wert sammeln. */
function collectIds(v: unknown, out: Set<string>): void {
  if (typeof v === 'string') {
    if (ID.test(v)) out.add(v);
  } else if (Array.isArray(v)) v.forEach((x) => collectIds(x, out));
  else if (isObj(v)) Object.values(v).forEach((x) => collectIds(x, out));
}

/** Ersetzt jeden String, der genau einer alten ID entspricht (Werte, nicht Schlüssel). */
function replaceIds<T>(v: T, map: ReadonlyMap<string, string>): T {
  if (typeof v === 'string') return (map.get(v) ?? v) as T;
  if (Array.isArray(v)) return v.map((x) => replaceIds(x, map)) as T;
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replaceIds(x, map)])) as T;
  return v;
}

export interface InstantiatedTemplate {
  definition: AppDefinition;
  /** alte ID → neue ID (Definitions-IDs). */
  idMap: Map<string, string>;
  /** Beispieldaten mit umgeschriebenen Tabellen-/Feld-/Options-IDs (Datensatz-IDs bleiben Vorlagen-intern). */
  sampleData: Record<string, TemplateRecord[]>;
}

/**
 * Macht aus einer Vorlage eine neue, eigenständige App-Definition: neue IDs, Revision 1, eindeutiger Key und Name.
 * Rein (keine Speicherzugriffe).
 */
export function instantiateTemplate(t: AppTemplate, opts: { name?: string; takenKeys?: ReadonlySet<string>; takenNames?: ReadonlySet<string>; random?: RandomSource; nowIso?: string } = {}): InstantiatedTemplate {
  const ids = new Set<string>();
  collectIds(t.definition, ids);
  const idMap = new Map<string, string>();
  for (const id of ids) idMap.set(id, newId(id.slice(0, 3) as IdPrefix, opts.random));
  const def = replaceIds(structuredClone(t.definition), idMap);
  const base = (opts.name ?? def.app.name).trim() || 'Neue App';
  let name = base;
  for (let i = 2; opts.takenNames?.has(name); i++) name = `${base} (${i})`;
  def.app = { ...def.app, name, key: keyFromLabel(name, new Set(opts.takenKeys ?? [])), revision: 1 };
  if (opts.nowIso) def.app.createdAt = def.app.updatedAt = opts.nowIso;
  else delete def.app.updatedAt;
  for (const tb of def.tables) for (const f of tb.fields) delete f.createdInRevision;
  const sampleData: Record<string, TemplateRecord[]> = {};
  for (const [tableId, rows] of Object.entries(t.sampleData ?? {})) {
    const nt = idMap.get(tableId);
    if (!nt) continue;
    sampleData[nt] = rows.map((r) => ({ id: r.id, values: Object.fromEntries(Object.entries(r.values).filter(([k]) => idMap.has(k)).map(([k, v]) => [idMap.get(k)!, replaceIds(v, idMap)])) }));
  }
  return { definition: def, idMap, sampleData };
}

/** Baut eine Vorlage aus einer Definition (und optional exportierten Beispieldaten). */
export function buildTemplate(def: AppDefinition, meta: { name: string; description?: string; createdAt: string; forgeVersion?: string }, sampleData?: Record<string, TemplateRecord[]>): Result<AppTemplate> {
  if (!meta.name.trim()) return fail('meta', 'Bitte einen Namen für die Vorlage angeben');
  const d = structuredClone(def);
  delete d.app.updatedAt;
  return ok({
    format: TEMPLATE_FORMAT,
    formatVersion: TEMPLATE_FORMAT_VERSION,
    template: { name: meta.name.trim(), ...(meta.description?.trim() ? { description: meta.description.trim() } : {}), createdAt: meta.createdAt, ...(meta.forgeVersion ? { forgeVersion: meta.forgeVersion } : {}) },
    definition: d,
    ...(sampleData && Object.keys(sampleData).length ? { sampleData } : {}),
  });
}
