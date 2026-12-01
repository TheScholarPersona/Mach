/**
 * Allgemeine Umwandlung von HTML-Apps (Stufe K1c, ADR-0037): Formulare und Tabellen der laufenden Seite
 * (vom Runner beschrieben) sowie gespeicherte JSON-Listen im Zustand werden zu Tabellen-Kandidaten.
 * Die Beschreibung kommt aus der Sandbox und ist daher UNVERTRAUT: Form und Grenzen werden hier geprüft.
 * Rein – keine Datenbank, kein DOM.
 */
import { sha256Hex } from '@forge/foundation';
import { fieldType, type FieldSpec, type FieldType } from '@forge/field-types';
import type { AppDefinition, AppTemplate, FieldDef, TableDef, TemplateRecord } from '@forge/definition';
import type { ConversionReport } from './studio3.ts';

// ---------------- Beschreibung der Seite (vom Runner) ----------------

export interface PageField {
  label: string;
  /** input-Typ (text, number, date, email, checkbox, radio …), „select“, „select-multiple“ oder „textarea“. */
  kind: string;
  options?: string[];
  required?: boolean;
  step?: string;
}
export interface PageForm {
  title: string;
  fields: PageField[];
}
export interface PageTable {
  title: string;
  columns: string[];
  rows: string[][];
}
export interface PageStructure {
  title: string;
  forms: PageForm[];
  tables: PageTable[];
}

const LIM = { forms: 50, fields: 100, tables: 20, columns: 60, rows: 2000, text: 2000, options: 200 };
const str = (v: unknown, max = 200): string | null => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null);

/** Prüft die (unvertraute) Beschreibung aus dem Runner; null bei falscher Form. */
export function parseStructure(input: unknown): PageStructure | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  if (!Array.isArray(o.forms) || !Array.isArray(o.tables)) return null;
  const forms: PageForm[] = [];
  for (const f of o.forms.slice(0, LIM.forms)) {
    if (!f || typeof f !== 'object' || !Array.isArray((f as PageForm).fields)) return null;
    const fields: PageField[] = [];
    for (const x of (f as PageForm).fields.slice(0, LIM.fields)) {
      const label = str((x as PageField)?.label);
      const kind = str((x as PageField)?.kind, 40);
      if (!label || !kind) continue;
      const opts = Array.isArray((x as PageField).options) ? (x as PageField).options!.map((y) => str(y)).filter((y): y is string => !!y).slice(0, LIM.options) : undefined;
      fields.push({ label, kind, ...(opts?.length ? { options: opts } : {}), ...((x as PageField).required === true ? { required: true } : {}), ...(str((x as PageField).step, 20) ? { step: str((x as PageField).step, 20)! } : {}) });
    }
    forms.push({ title: str((f as PageForm).title) ?? '', fields });
  }
  const tables: PageTable[] = [];
  for (const t of o.tables.slice(0, LIM.tables)) {
    if (!t || typeof t !== 'object' || !Array.isArray((t as PageTable).columns) || !Array.isArray((t as PageTable).rows)) return null;
    const columns = (t as PageTable).columns.slice(0, LIM.columns).map((c) => str(c) ?? '');
    const rows = (t as PageTable).rows.slice(0, LIM.rows).map((r) => (Array.isArray(r) ? r.slice(0, columns.length).map((c) => str(c, LIM.text) ?? '') : []));
    tables.push({ title: str((t as PageTable).title) ?? '', columns, rows });
  }
  return { title: str(o.title) ?? '', forms, tables };
}

// ---------------- Kandidaten ----------------

export interface Candidate {
  id: string;
  source: 'form' | 'table' | 'state';
  name: string;
  /** Herkunft für die Vorschau, z. B. „Formular“, „Tabelle (12 Zeilen)“, „gespeicherte Daten: todos“. */
  origin: string;
  fields: { label: string; type: FieldType; options?: string[]; currency?: boolean }[];
  /** Zeilen als Werte je Feldbezeichnung (Text, Zahl, Ja/Nein oder leer). */
  rows: Record<string, string | number | boolean | null>[];
  /** Standardmäßig ausgewählt? */
  suggested: boolean;
}

const MONEY = /€|\bEUR\b|betrag|preis|kosten|budget|summe|umsatz|gehalt|honorar/i;
const DATE_DE = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
const DATE_ISO = /^\d{4}-\d{2}-\d{2}$/;
const NUM_DE = /^-?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?$/;
const NUM_EN = /^-?\d+(\.\d+)?$/;
const BOOL = /^(ja|nein|true|false|wahr|falsch|x|✓|✔)$/i;

/** Zahl aus Text (deutsch oder englisch, mit €) als Dezimaltext, sonst null. */
export function parseNumber(s: string): string | null {
  const t = s.replace(/€|EUR|\s|\u00a0/g, '');
  if (NUM_DE.test(t) && (t.includes(',') || /\.\d{3}(\D|$)/.test(t))) return t.replace(/\./g, '').replace(',', '.');
  if (NUM_EN.test(t)) return t;
  return null;
}
export function parseDate(s: string): string | null {
  const t = s.trim();
  if (DATE_ISO.test(t)) return t;
  const m = DATE_DE.exec(t);
  return m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : null;
}

/** Feldtyp aus Bezeichnung und Werten. */
export function inferType(label: string, values: readonly (string | number | boolean | null)[]): { type: FieldType; options?: string[]; currency?: boolean } {
  const vs = values.filter((v) => v !== null && v !== '');
  if (!vs.length) return { type: 'text' };
  if (vs.every((v) => typeof v === 'boolean' || (typeof v === 'string' && BOOL.test(v.trim())))) return { type: 'boolean' };
  const texts = vs.map((v) => String(v));
  if (texts.every((v) => parseNumber(v) !== null)) {
    const money = MONEY.test(label) || texts.some((v) => /€|EUR/.test(v));
    if (money) return { type: 'currency', currency: true };
    return texts.every((v) => /^-?\d+$/.test(parseNumber(v)!)) ? { type: 'integer' } : { type: 'decimal' };
  }
  if (texts.every((v) => parseDate(v) !== null)) return { type: 'date' };
  if (texts.every((v) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v))) return { type: 'email' };
  if (texts.every((v) => /^https?:\/\/\S+$/i.test(v))) return { type: 'url' };
  const distinct = [...new Set(texts)];
  if (texts.length >= 4 && distinct.length <= 8 && distinct.length < texts.length / 1.5 && distinct.every((d) => d.length <= 40)) return { type: 'single_select', options: distinct };
  if (texts.some((v) => v.length > 120 || v.includes('\n'))) return { type: 'long_text' };
  return { type: 'text' };
}

function formField(f: PageField): { label: string; type: FieldType; options?: string[]; currency?: boolean } {
  switch (f.kind) {
    case 'email':
      return { label: f.label, type: 'email' };
    case 'tel':
      return { label: f.label, type: 'phone' };
    case 'url':
      return { label: f.label, type: 'url' };
    case 'date':
      return { label: f.label, type: 'date' };
    case 'datetime-local':
      return { label: f.label, type: 'datetime' };
    case 'time':
      return { label: f.label, type: 'time' };
    case 'checkbox':
      return { label: f.label, type: 'boolean' };
    case 'number':
    case 'range':
      return MONEY.test(f.label) ? { label: f.label, type: 'currency', currency: true } : { label: f.label, type: f.step && f.step !== '1' && f.step !== 'any' ? 'decimal' : f.step === 'any' ? 'decimal' : 'integer' };
    case 'textarea':
      return { label: f.label, type: 'long_text' };
    case 'radio':
    case 'select':
      return f.options?.length ? { label: f.label, type: 'single_select', options: f.options } : { label: f.label, type: 'text' };
    case 'select-multiple':
      return f.options?.length ? { label: f.label, type: 'multi_select', options: f.options } : { label: f.label, type: 'text' };
    default:
      return { label: f.label, type: 'text' };
  }
}

const IGNORE_KINDS = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'file', 'password', 'search', 'color']);
const cid = (s: string) => sha256Hex(s).slice(0, 12);
const uniqueLabels = <T extends { label: string }>(xs: T[]): T[] => {
  const seen = new Set<string>();
  return xs.filter((x) => {
    const k = x.label.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};

/** JSON-Listen von Objekten im gespeicherten Zustand (auch eine Ebene tief in einem Objekt). */
function stateLists(state: Record<string, string>): { path: string; items: Record<string, unknown>[] }[] {
  const out: { path: string; items: Record<string, unknown>[] }[] = [];
  const isRows = (v: unknown): v is Record<string, unknown>[] => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x === 'object' && !Array.isArray(x));
  for (const [k, raw] of Object.entries(state)) {
    if (!raw || (raw[0] !== '[' && raw[0] !== '{') || raw.length > 20 * 1024 * 1024) continue;
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      continue;
    }
    if (isRows(v)) out.push({ path: k, items: v });
    else if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) if (isRows(v2)) out.push({ path: `${k} › ${k2}`, items: v2 });
  }
  return out.slice(0, 30);
}

const prettyKey = (k: string) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase()).slice(0, 200);

export function findCandidates(structure: PageStructure | null, state: Record<string, string>): Candidate[] {
  const out: Candidate[] = [];
  structure?.forms.forEach((f, i) => {
    const fields = uniqueLabels(f.fields.filter((x) => !IGNORE_KINDS.has(x.kind)).map(formField));
    if (!fields.length) return;
    out.push({ id: `form-${i}-${cid(f.title + fields.map((x) => x.label).join('|'))}`, source: 'form', name: f.title || `Formular ${i + 1}`, origin: 'Formular', fields, rows: [], suggested: fields.length >= 2 });
  });
  structure?.tables.forEach((t, i) => {
    const cols = t.columns.map((c, j) => c || `Spalte ${j + 1}`);
    const rows = t.rows.filter((r) => r.some((c) => c));
    const fields = uniqueLabels(cols.map((c, j) => ({ label: c, ...inferType(c, rows.map((r) => r[j] ?? null)) })));
    if (!fields.length) return;
    const byLabel = new Map(cols.map((c, j) => [c, j] as const));
    out.push({
      id: `table-${i}-${cid(t.title + cols.join('|'))}`,
      source: 'table',
      name: t.title || `Tabelle ${i + 1}`,
      origin: `Tabelle (${rows.length} Zeilen)`,
      fields,
      rows: rows.map((r) => Object.fromEntries(fields.map((f) => [f.label, r[byLabel.get(f.label)!] || null]))),
      suggested: fields.length >= 2 && rows.length > 0,
    });
  });
  for (const l of stateLists(state)) {
    const keys = [...new Set(l.items.flatMap((x) => Object.keys(x)))].filter((k) => k !== 'id' || l.items.some((x) => typeof x.id !== 'string')).slice(0, LIM.columns);
    const scalar = (v: unknown) => (v === null || v === undefined ? null : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : null);
    const usable = keys.filter((k) => l.items.some((x) => scalar(x[k]) !== null));
    const rows = l.items.slice(0, 50_000).map((x) => Object.fromEntries(usable.map((k) => [prettyKey(k), scalar(x[k])])));
    const fields = uniqueLabels(usable.map((k) => ({ label: prettyKey(k), ...inferType(k, l.items.map((x) => scalar(x[k]))) })));
    if (!fields.length) continue;
    out.push({ id: `state-${cid(l.path)}`, source: 'state', name: prettyKey(l.path.split(' › ').pop()!), origin: `gespeicherte Daten: ${l.path} (${l.items.length})`, fields, rows, suggested: true });
  }
  // Gespeicherte Listen übernehmen Bezeichnung und Typ gleichbedeutender Formularfelder (z. B. „prioritaet“ ↔ „Priorität“ mit Optionen)
  const norm = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
  const formFields = new Map(out.filter((c) => c.source === 'form').flatMap((c) => c.fields.map((f) => [norm(f.label), f] as const)));
  for (const c of out.filter((x) => x.source === 'state')) {
    c.fields = c.fields.map((f) => {
      const hint = formFields.get(norm(f.label));
      if (!hint || c.fields.some((o) => o !== f && o.label === hint.label)) return f;
      const values = c.rows.map((r) => r[f.label]).filter((v) => v !== null && v !== '');
      const fits = hint.type === f.type || (hint.type === 'single_select' && values.every((v) => hint.options?.includes(String(v)))) || (f.type === 'text' && ['email', 'url', 'phone', 'long_text'].includes(hint.type));
      if (!fits) return { ...f, label: hint.label };
      return { ...hint };
    });
    // Zeilenwerte auf die neuen Bezeichnungen umschlüsseln
    const before = c.rows;
    const old = [...new Set(before.flatMap((r) => Object.keys(r)))];
    const rename = new Map(old.map((o) => [o, formFields.get(norm(o))?.label ?? o] as const));
    c.rows = before.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [c.fields.some((f) => f.label === rename.get(k)) ? rename.get(k)! : k, v])));
  }
  // Formular und gespeicherte Liste beschreiben oft dasselbe: dann nur die Liste vorschlagen (sie trägt die Daten)
  for (const f of out.filter((c) => c.source === 'form')) {
    const labels = new Set(f.fields.map((x) => norm(x.label)));
    const twin = out.find((c) => c.source !== 'form' && c.fields.filter((x) => labels.has(norm(x.label))).length >= Math.max(2, Math.ceil(labels.size / 2)));
    if (twin) {
      f.suggested = false;
      f.origin = `Formular – entspricht wohl „${twin.name}“`;
    }
  }
  // Gleich benannte Kandidaten unterscheidbar machen
  const names = new Map<string, number>();
  for (const c of out) {
    const n = (names.get(c.name.toLowerCase()) ?? 0) + 1;
    names.set(c.name.toLowerCase(), n);
    if (n > 1) c.name = `${c.name} (${n})`;
  }
  return out;
}

// ---------------- Vorlage aus gewählten Kandidaten ----------------

const keyOf = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+|_+$/g, '')
    .slice(0, 48) || 'feld';
const idOf = (prefix: string, s: string) => `${prefix}_${sha256Hex(`html:${s}`).slice(0, 16)}`;

function cellJson(f: FieldDef, raw: string | number | boolean | null): unknown {
  if (raw === null || raw === '') return undefined;
  switch (f.type) {
    case 'boolean':
      return typeof raw === 'boolean' ? raw : /^(ja|true|wahr|x|✓|✔)$/i.test(String(raw).trim());
    case 'integer':
      return Number(parseNumber(String(raw)) ?? Number.NaN);
    case 'decimal':
    case 'currency': {
      const n = parseNumber(String(raw));
      return n === null ? undefined : Number(n).toFixed(2);
    }
    case 'date':
      return parseDate(String(raw)) ?? undefined;
    case 'single_select':
      return f.options?.choices?.find((c) => c.label === String(raw))?.id;
    default:
      return String(raw);
  }
}

export function genericTemplate(selected: readonly Candidate[], name: string, withData: boolean): { template: AppTemplate; report: ConversionReport } {
  const tables: TableDef[] = [];
  const sampleData: Record<string, TemplateRecord[]> = {};
  const report: ConversionReport = { tables: [], relations: 0, skipped: [], droppedValues: 0, records: 0 };
  const tableKeys = new Set<string>();
  for (const c of selected) {
    let tk = keyOf(c.name);
    while (tableKeys.has(tk)) tk = `${tk}_2`;
    tableKeys.add(tk);
    const fieldKeys = new Set<string>();
    const fields: FieldDef[] = c.fields.map((f) => {
      let k = keyOf(f.label);
      while (fieldKeys.has(k)) k = `${k}_2`;
      fieldKeys.add(k);
      const base = { id: idOf('fld', `${c.id}.${f.label}`), key: k, label: f.label };
      if (f.type === 'single_select' || f.type === 'multi_select') {
        const labels = [...new Set([...(f.options ?? []), ...(f.type === 'single_select' ? c.rows.map((r) => r[f.label]).filter((v): v is string => typeof v === 'string' && v !== '') : [])])].slice(0, 200);
        return { ...base, type: f.type, options: { choices: labels.map((l) => ({ id: idOf('opt', `${c.id}.${f.label}=${l}`), label: l.slice(0, 200) })) } };
      }
      if (f.type === 'currency') return { ...base, type: 'currency', options: { currency: 'EUR', scale: 2 } };
      if (f.type === 'decimal') return { ...base, type: 'decimal', options: { scale: 2 } };
      return { ...base, type: f.type };
    });
    // Hauptfeld: erstes Textfeld, sonst erstes Feld
    const primary = fields.find((f) => f.type === 'text') ?? fields[0]!;
    const t: TableDef = { id: idOf('tbl', c.id), key: tk, name: c.name.slice(0, 200), primaryFieldId: primary.id, fields: [primary, ...fields.filter((f) => f !== primary)] };
    tables.push(t);
    let n = 0;
    if (withData && c.rows.length) {
      const recs: TemplateRecord[] = [];
      c.rows.forEach((r, i) => {
        const values: Record<string, unknown> = {};
        for (const f of fields) {
          const v = cellJson(f, r[f.label] ?? null);
          if (v === undefined) {
            if (r[f.label] !== null && r[f.label] !== undefined && r[f.label] !== '') report.droppedValues++;
            continue;
          }
          if (!fieldType(f.type).fromJson(v, { type: f.type, options: f.options as FieldSpec['options'] }).ok) {
            report.droppedValues++;
            continue;
          }
          values[f.id] = v;
        }
        if (Object.keys(values).length) recs.push({ id: `${c.id}:${i}`, values: values as TemplateRecord['values'] });
      });
      if (recs.length) sampleData[t.id] = recs;
      n = recs.length;
    }
    report.tables.push({ key: tk, name: t.name, fields: fields.length, records: n });
    report.records += n;
  }
  const definition: AppDefinition = { format: 'forge.app', formatVersion: 1, app: { id: idOf('app', name), key: keyOf(name) || 'html_app', name: name.slice(0, 200), description: 'Aus einer HTML-App umgewandelt.', revision: 1 }, tables, relations: [] };
  return { template: { format: 'forge.template', formatVersion: 1, template: { name: name.slice(0, 200), description: 'Umwandlung aus HTML-App', createdAt: new Date(0).toISOString() }, definition, sampleData }, report };
}
