/**
 * Datenbrücke für HTML-Apps (Stufe K2b, ADR-0042) – rein, ohne DOM und ohne Speicher.
 *
 * Die HTML-App sieht Einträge freigegebener Tabellen als einfaches JSON: Werte nach Feldschlüssel, Auswahlfelder als
 * Bezeichnung, Beträge und Dezimalzahlen als exakter Text („1234.50“ – nie Gleitkomma). Beim Schreiben gilt die
 * Rückrichtung; unbekannte Felder werden abgelehnt. Alles, was aus der HTML-App kommt, ist fremde Eingabe und wird geprüft.
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';
import { fieldType, formulaResultSpec, type CanonicalValue, type FieldSpec } from '@forge/field-types';
import type { FieldDef, TableDef } from '@forge/definition';
import type { RecordData } from '@forge/data-engine';

export type BridgeMethod = 'tables' | 'list' | 'get' | 'create' | 'update' | 'remove' | 'describe' | 'search' | 'proposals' | 'proposal';

export interface BridgeCall {
  method: BridgeMethod;
  /** Tabelle: Schlüssel, Name oder ID. */
  table?: string;
  id?: string;
  values?: Record<string, unknown>;
  /** REST/MCP (ADR-0079): Schreiben auch bei Schreibfreigabe nur als Vorschlag zur Freigabe. */
  propose?: boolean;
  /** Abfrage: Suche, Gleichheitsfilter nach Feldschlüssel, Seite. Update: erwartete Version. */
  options?: { search?: string; filter?: Record<string, unknown>; limit?: number; offset?: number; version?: number };
  /** Agenten-API (ADR-0060): Kennung des Agenten und Begründung eines Vorschlags. */
  agent?: string;
  reason?: string;
}

export interface BridgeField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  readOnly: boolean;
  choices?: string[];
}

export interface BridgeRecord {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  values: Record<string, string | number | boolean | string[] | null>;
}

const METHODS = new Set<BridgeMethod>(['tables', 'list', 'get', 'create', 'update', 'remove', 'describe', 'search', 'proposals', 'proposal']);
/** Methoden ohne Tabelle. */
const TABLELESS = new Set<BridgeMethod>(['tables', 'describe', 'search', 'proposals', 'proposal']);
const READONLY_TYPES = new Set(['formula', 'rollup', 'autonumber', 'created_at', 'updated_at']);
export const BRIDGE_MAX_LIMIT = 500;

const invalid = (message: string) => err(forgeError('bridge.invalid', message));
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Aufruf aus der HTML-App prüfen (Form, Längen, Grenzen). */
export function parseBridgeCall(input: unknown): Result<BridgeCall> {
  if (!isPlain(input)) return invalid('Aufruf muss ein Objekt sein');
  const method = input.method;
  if (typeof method !== 'string' || !METHODS.has(method as BridgeMethod)) return invalid(`Unbekannte Methode „${String(method).slice(0, 40)}“`);
  const call: BridgeCall = { method: method as BridgeMethod };
  if (input.table !== undefined) {
    if (typeof input.table !== 'string' || !input.table || input.table.length > 200) return invalid('Tabelle fehlt oder ist ungültig');
    call.table = input.table;
  }
  if (!TABLELESS.has(method as BridgeMethod) && !call.table) return invalid('Tabelle fehlt');
  if (input.id !== undefined) {
    if (typeof input.id !== 'string' || !input.id || input.id.length > 100) return invalid('ID ungültig');
    call.id = input.id;
  }
  if ((method === 'get' || method === 'update' || method === 'remove' || method === 'proposal') && !call.id) return invalid('ID fehlt');
  if (input.agent !== undefined) {
    if (typeof input.agent !== 'string' || input.agent.length > 100) return invalid('Kennung des Agenten ungültig');
    call.agent = input.agent;
  }
  if (input.reason !== undefined) {
    if (typeof input.reason !== 'string' || input.reason.length > 2000) return invalid('Begründung ist zu lang (höchstens 2000 Zeichen)');
    call.reason = input.reason;
  }
  if (input.values !== undefined) {
    if (!isPlain(input.values) || Object.keys(input.values).length > 500) return invalid('Werte müssen ein Objekt sein');
    call.values = input.values;
  }
  if ((method === 'create' || method === 'update') && !call.values) return invalid('Werte fehlen');
  if (input.propose !== undefined) {
    if (typeof input.propose !== 'boolean') return invalid('propose muss true oder false sein');
    if (input.propose) call.propose = true;
  }
  if (input.options !== undefined) {
    if (!isPlain(input.options)) return invalid('Optionen müssen ein Objekt sein');
    const o = input.options;
    const opts: NonNullable<BridgeCall['options']> = {};
    if (o.search !== undefined) {
      if (typeof o.search !== 'string' || o.search.length > 200) return invalid('Suche ungültig');
      opts.search = o.search;
    }
    if (o.filter !== undefined) {
      if (!isPlain(o.filter) || Object.keys(o.filter).length > 20) return invalid('Filter ungültig');
      opts.filter = o.filter;
    }
    for (const k of ['limit', 'offset', 'version'] as const) {
      const v = o[k];
      if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return invalid(`${k} muss eine ganze Zahl ≥ 0 sein`);
      opts[k] = v;
    }
    call.options = opts;
  }
  return ok(call);
}

const fieldsOf = (t: TableDef) => t.fields.filter((f) => !f.archived);
const spec = (f: FieldDef) => f as unknown as FieldSpec;

/** Feld per Schlüssel, Bezeichnung oder ID (Groß/klein egal). */
export function findBridgeField(t: TableDef, name: string): FieldDef | undefined {
  const n = name.toLowerCase();
  return fieldsOf(t).find((f) => f.key.toLowerCase() === n) ?? fieldsOf(t).find((f) => f.id === name) ?? fieldsOf(t).find((f) => f.label.toLowerCase() === n);
}

export function bridgeFields(t: TableDef): BridgeField[] {
  return fieldsOf(t).map((f) => {
    const choices = (f.options as { choices?: { label: string; archived?: boolean }[] } | undefined)?.choices;
    return {
      key: f.key,
      label: f.label,
      type: f.type,
      required: !!f.required,
      readOnly: READONLY_TYPES.has(f.type),
      ...(choices ? { choices: choices.filter((c) => !c.archived).map((c) => c.label) } : {}),
    };
  });
}

const choiceList = (f: FieldDef) => ((f.options as { choices?: { id: string; label: string; archived?: boolean }[] } | undefined)?.choices ?? []);

/** Eintrag → JSON für die HTML-App. */
export function toBridgeRecord(t: TableDef, r: RecordData): BridgeRecord {
  const values: BridgeRecord['values'] = {};
  for (const f of fieldsOf(t)) {
    const v = r.values[f.id] ?? null;
    if (v === null) {
      values[f.key] = null;
      continue;
    }
    if (f.type === 'single_select') values[f.key] = choiceList(f).find((c) => c.id === v)?.label ?? String(v);
    else if (f.type === 'multi_select') values[f.key] = (v as readonly string[]).map((id) => choiceList(f).find((c) => c.id === id)?.label ?? id);
    else if (f.type === 'formula') {
      const rs = formulaResultSpec(spec(f));
      values[f.key] = fieldType(rs.type).toJson(v, rs);
    }
    else values[f.key] = fieldType(f.type).toJson(v, spec(f));
  }
  return { id: r.id, version: r.version, createdAt: r.createdAt, updatedAt: r.updatedAt, values };
}

function choiceId(f: FieldDef, v: unknown): Result<string> {
  if (typeof v !== 'string') return invalid(`„${f.label}“: Auswahl als Text erwartet`);
  const c = choiceList(f).find((x) => !x.archived && (x.id === v || x.label.toLowerCase() === v.toLowerCase()));
  return c ? ok(c.id) : err(forgeError('bridge.choice', `„${f.label}“: „${v.slice(0, 60)}“ ist keine Auswahl (${choiceList(f).filter((x) => !x.archived).map((x) => x.label).join(', ')})`));
}

/** Ein Wert aus der HTML-App → kanonischer Wert (Prüfung von Pflicht und Regeln übernimmt der Command). */
export function fromBridgeValue(f: FieldDef, v: unknown): Result<CanonicalValue | null> {
  if (v === null || v === undefined || v === '') return ok(null);
  if (READONLY_TYPES.has(f.type)) return err(forgeError('record.field_readonly', `„${f.label}“ wird berechnet und kann nicht geschrieben werden`));
  if (f.type === 'single_select') return choiceId(f, v);
  if (f.type === 'multi_select') {
    if (!Array.isArray(v)) return invalid(`„${f.label}“: Liste erwartet`);
    const ids: string[] = [];
    for (const x of v) {
      const c = choiceId(f, x);
      if (!c.ok) return c;
      ids.push(c.value);
    }
    return fieldType('multi_select').fromJson(ids, spec(f));
  }
  const mod = fieldType(f.type);
  // Zahlen für Dezimal/Betrag/Prozent: über ihren Text (kürzeste Darstellung) – kein Rechnen in Gleitkomma
  const input = typeof v === 'number' && ['decimal', 'currency', 'percent'].includes(f.type) ? (Number.isFinite(v) ? String(v) : '') : v;
  const strict = mod.fromJson(input, spec(f));
  if (strict.ok) return strict;
  if (typeof input === 'string') {
    const lenient = mod.parse(input, spec(f), { locale: 'de-DE' });
    if (lenient.ok) return lenient;
  }
  return err(forgeError('bridge.value', `„${f.label}“: ${strict.error.message}`));
}

/** Werte nach Feldschlüssel → Werte nach Feld-ID; unbekannte Felder werden abgelehnt. */
export function fromBridgeValues(t: TableDef, values: Record<string, unknown>): Result<Record<string, CanonicalValue | null>> {
  const out: Record<string, CanonicalValue | null> = {};
  for (const [k, v] of Object.entries(values)) {
    const f = findBridgeField(t, k);
    if (!f) return err(forgeError('bridge.field', `Unbekanntes Feld „${k.slice(0, 60)}“ in „${t.name}“`));
    const c = fromBridgeValue(f, v);
    if (!c.ok) return c;
    out[f.id] = c.value;
  }
  return ok(out);
}
