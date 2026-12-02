/**
 * JSON-Export und -Import von Daten (Stufe E5, ADR-0044) – rein, ohne Speicher.
 *
 * Format „forge.data“ (Version 1): gleiche Werte wie die Datenbrücke (ADR-0042) – nach Feldschlüssel, Auswahl als
 * Bezeichnung, Beträge als exakter Text. Eine Datei enthält eine oder mehrere Tabellen einer App. Beim Import wird
 * auch eine schlichte Liste von Objekten akzeptiert (Daten aus anderen Werkzeugen) – dann für die gewählte Tabelle.
 *
 * Import in drei Modi: „add“ (nur neue), „upsert“ (neue anlegen, vorhandene aktualisieren), „sync“ (wie upsert, und
 * vorhandene Einträge, die in der Datei fehlen, gehen in den Papierkorb). Zuordnung über die Eintrags-ID oder ein Feld.
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';
import { fieldType, type CanonicalValue, type FieldSpec } from '@forge/field-types';
import type { AppDefinition, TableDef } from '@forge/definition';
import type { RecordData } from '@forge/data-engine';
import { bridgeFields, findBridgeField, fromBridgeValues, toBridgeRecord, type BridgeField } from './html-bridge.ts';

export const DATA_FORMAT = 'forge.data';
export const DATA_FORMAT_VERSION = 1;
export const MAX_IMPORT_ROWS = 50_000;

export interface DataTable {
  id: string;
  key: string;
  name: string;
  fields: BridgeField[];
  records: { id: string; values: Record<string, unknown> }[];
}

export interface DataFile {
  format: typeof DATA_FORMAT;
  formatVersion: number;
  exportedAt: string;
  app: { id: string; key: string; name: string };
  tables: DataTable[];
}

/** Datei für eine oder mehrere Tabellen einer App. */
export function buildDataFile(def: AppDefinition, tables: { table: TableDef; records: RecordData[] }[], exportedAt: string): DataFile {
  return {
    format: DATA_FORMAT,
    formatVersion: DATA_FORMAT_VERSION,
    exportedAt,
    app: { id: def.app.id, key: def.app.key, name: def.app.name },
    tables: tables.map(({ table, records }) => ({
      id: table.id,
      key: table.key,
      name: table.name,
      fields: bridgeFields(table),
      records: records.map((r) => {
        const b = toBridgeRecord(table, r);
        return { id: b.id, values: b.values };
      }),
    })),
  };
}

export interface ParsedImport {
  /** Tabelle laut Datei (ID oder Schlüssel); null = schlichte Liste, Zieltabelle wählt der Anwender. */
  tables: { ref: string | null; name: string; rows: { id?: string; values: Record<string, unknown> }[] }[];
}

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const bad = (m: string) => err(forgeError('import.format', m));

function rowsOf(list: unknown[], where: string): Result<{ id?: string; values: Record<string, unknown> }[]> {
  const rows: { id?: string; values: Record<string, unknown> }[] = [];
  for (const [i, r] of list.entries()) {
    if (!isPlain(r)) return bad(`${where}: Zeile ${i + 1} ist kein Objekt`);
    // forge.data: { id, values } – sonst ist das Objekt selbst die Wertemenge (optional mit „id“)
    const values = isPlain(r.values) ? r.values : Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'id'));
    const id = typeof r.id === 'string' && r.id ? r.id : undefined;
    rows.push({ ...(id ? { id } : {}), values });
  }
  return ok(rows);
}

/** Datei prüfen: forge.data (eine oder mehrere Tabellen) oder Liste von Objekten. */
export function parseImport(input: unknown): Result<ParsedImport> {
  if (Array.isArray(input)) {
    if (input.length > MAX_IMPORT_ROWS) return bad(`Mehr als ${MAX_IMPORT_ROWS} Zeilen`);
    const rows = rowsOf(input, 'Liste');
    return rows.ok ? ok({ tables: [{ ref: null, name: 'Liste', rows: rows.value }] }) : rows;
  }
  if (!isPlain(input) || input.format !== DATA_FORMAT) return bad('Keine CUONG-OS-Datendatei (format „forge.data“) und keine Liste von Objekten');
  if (typeof input.formatVersion !== 'number' || input.formatVersion > DATA_FORMAT_VERSION) return bad('Die Datei stammt von einer neueren CUONG-OS-Version');
  if (!Array.isArray(input.tables)) return bad('„tables“ fehlt');
  const tables: ParsedImport['tables'] = [];
  let total = 0;
  for (const [i, t] of input.tables.entries()) {
    if (!isPlain(t) || !Array.isArray(t.records)) return bad(`Tabelle ${i + 1}: „records“ fehlt`);
    const ref = typeof t.id === 'string' ? t.id : typeof t.key === 'string' ? t.key : null;
    if (!ref) return bad(`Tabelle ${i + 1}: ID oder Schlüssel fehlt`);
    total += t.records.length;
    if (total > MAX_IMPORT_ROWS) return bad(`Mehr als ${MAX_IMPORT_ROWS} Zeilen`);
    const rows = rowsOf(t.records, typeof t.name === 'string' ? t.name : ref);
    if (!rows.ok) return rows;
    tables.push({ ref, name: typeof t.name === 'string' ? t.name : ref, rows: rows.value });
  }
  return ok({ tables });
}

export type ImportMode = 'add' | 'upsert' | 'sync';

export interface ImportOptions {
  mode: ImportMode;
  /** Zuordnung je Tabelle: 'id' (Standard) oder Feldschlüssel eines Feldes, dessen Wert Einträge eindeutig bestimmt. */
  match?: Record<string, string>;
  /** Zieltabelle für eine schlichte Liste. */
  target?: string;
}

export interface TablePlan {
  tableId: string;
  name: string;
  create: { row: number; id?: string; values: Record<string, CanonicalValue | null> }[];
  update: { row: number; id: string; version: number; patch: Record<string, CanonicalValue | null> }[];
  /** Vorhanden, aber im Modus „add“ übersprungen. */
  skipped: number;
  unchanged: number;
  /** Nur Modus „sync“: vorhandene Einträge, die in der Datei fehlen → Papierkorb. */
  remove: { id: string; label: string }[];
  errors: { row: number; message: string }[];
}

const json = (f: TableDef['fields'][number], v: CanonicalValue | null) => JSON.stringify(v === null ? null : fieldType(f.type).toJson(v, f as unknown as FieldSpec));
const SYSTEM = new Set(['formula', 'rollup', 'autonumber', 'created_at', 'updated_at']);

/**
 * Plan für den Import einer Tabelle. `current` = lebende Einträge der Tabelle. Prüft Umwandlung, Zuordnung und Dubletten;
 * Pflichtfelder und Regeln prüft danach der Dienst (wie bei jedem Command).
 */
export function planTableImport(t: TableDef, current: readonly RecordData[], rows: ParsedImport['tables'][number]['rows'], opts: { mode: ImportMode; match: string; writable?: (fieldId: string) => boolean }): TablePlan {
  const plan: TablePlan = { tableId: t.id, name: t.name, create: [], update: [], skipped: 0, unchanged: 0, remove: [], errors: [] };
  const matchField = opts.match === 'id' ? null : findBridgeField(t, opts.match);
  if (opts.match !== 'id' && !matchField) {
    plan.errors.push({ row: 0, message: `Zuordnungsfeld „${opts.match}“ gibt es in „${t.name}“ nicht` });
    return plan;
  }
  const byKey = new Map<string, RecordData>();
  if (matchField) {
    for (const r of current) {
      const k = json(matchField, r.values[matchField.id] ?? null);
      if (r.values[matchField.id] === null || r.values[matchField.id] === undefined) continue;
      if (byKey.has(k)) {
        plan.errors.push({ row: 0, message: `„${matchField.label}“ ist in „${t.name}“ nicht eindeutig (${String(fieldType(matchField.type).toJson(r.values[matchField.id]!, matchField as unknown as FieldSpec))}) – bitte über die ID zuordnen` });
        return plan;
      }
      byKey.set(k, r);
    }
  } else for (const r of current) byKey.set(r.id, r);
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const n = i + 1;
    // Berechnete und nicht schreibbare Felder (z. B. Rückwärtsseite einer Verknüpfung) stehen im Export, werden aber nicht importiert
    const skip = (k: string) => {
      const f = findBridgeField(t, k);
      return !!f && (SYSTEM.has(f.type) || (opts.writable ? !opts.writable(f.id) : false));
    };
    const conv = fromBridgeValues(t, Object.fromEntries(Object.entries(row.values).filter(([k]) => !skip(k))));
    if (!conv.ok) return void plan.errors.push({ row: n, message: conv.error.message });
    const values = conv.value;
    let key: string | null;
    if (matchField) {
      const v = values[matchField.id] ?? null;
      if (v === null) return void plan.errors.push({ row: n, message: `Zuordnungsfeld „${matchField.label}“ ist leer` });
      key = json(matchField, v);
    } else key = row.id ?? null;
    if (key !== null) {
      if (seen.has(key)) return void plan.errors.push({ row: n, message: 'Doppelt in der Datei (gleiche Zuordnung wie eine frühere Zeile)' });
      seen.add(key);
    }
    const existing = key !== null ? byKey.get(key) : undefined;
    if (!existing) {
      plan.create.push({ row: n, ...(row.id && !matchField ? { id: row.id } : {}), values });
      return;
    }
    if (opts.mode === 'add') return void plan.skipped++;
    const patch: Record<string, CanonicalValue | null> = {};
    for (const [fid, v] of Object.entries(values)) {
      const f = t.fields.find((x) => x.id === fid)!;
      if (json(f, existing.values[fid] ?? null) !== json(f, v)) patch[fid] = v;
    }
    if (Object.keys(patch).length) plan.update.push({ row: n, id: existing.id, version: existing.version, patch });
    else plan.unchanged++;
  });
  if (opts.mode === 'sync') {
    const kept = new Set([...plan.update.map((u) => u.id), ...[...seen].map((k) => byKey.get(k)?.id).filter((x): x is string => !!x)]);
    for (const r of current) if (!kept.has(r.id)) plan.remove.push({ id: r.id, label: String(r.values[t.primaryFieldId] ?? r.id) });
  }
  return plan;
}

/** Zieltabelle zu einer Tabelle der Datei (ID, Schlüssel oder Name). */
export function resolveImportTable(def: AppDefinition, ref: string): TableDef | undefined {
  const r = ref.toLowerCase();
  const live = def.tables.filter((t) => !t.archived);
  return live.find((t) => t.id === ref) ?? live.find((t) => t.key.toLowerCase() === r) ?? live.find((t) => t.name.toLowerCase() === r);
}
