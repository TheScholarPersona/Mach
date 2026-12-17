/**
 * KI-Entwurf für App-Definitionen (ADR-0078, setzt ADR-0018 um).
 *
 * Die KI schreibt einen vereinfachten Rohentwurf: Tabellen, Felder, Ansichten, Automationen und Dashboards mit
 * Namen statt IDs. Dieser Normalisierer baut daraus über die geprüften Studio-Operationen eine vollständige Definition;
 * IDs entstehen dabei immer neu (Regel 5), nie aus Text der KI. Mit `base` wird nur ergänzt: Vorhandenes (gleicher
 * Name) bleibt unverändert, gelöscht wird nichts. Was sich nicht umsetzen lässt, wird übersprungen und als Problem
 * gemeldet – die Problemliste geht in der Korrekturschleife an die KI zurück.
 */
import { err, forgeError, keyFromLabel, ok, type RandomSource, type Result } from '@forge/foundation';
import { fieldType, type FieldType } from '@forge/field-types';
import { validateDefinition, WIDGET_TYPES, type AppDefinition, type AutomationAction, type AutomationAssignment, type AutomationTrigger, type FieldDef, type FieldOptions, type Filter, type TableDef, type ViewType, type WidgetDef } from '@forge/definition';
import { checkDefinitionFormulas, printFormula } from '@forge/formula';
import { addAutomation } from './automations.ts';
import { addDashboard, addWidget, checkWidget } from './dashboards.ts';
import { addFormulaField, FORMULA_RESULT_TYPES, type FormulaResultType } from './formula.ts';
import { addField, addReferenceField, addTable, defaultOptions, FIELD_TYPE_CATALOG, newAppDefinition, startDraft } from './index.ts';
import { addView, STUDIO_VIEW_TYPES } from './views.ts';

// ---------- Rohformat ----------

export interface AiRawField {
  label: string;
  type: string;
  required?: boolean;
  unique?: boolean;
  description?: string;
  /** Optionen für Einfach-/Mehrfachauswahl. */
  choices?: string[];
  /** Verknüpfung: Name der Zieltabelle. */
  target?: string;
  multiple?: boolean;
  /** Verknüpfung: Bezeichnung des Rückwärtsfelds in der Zieltabelle. */
  inverse?: string;
  /** Formel mit Feldnamen in eckigen Klammern. */
  formula?: string;
  resultType?: string;
  currency?: string;
}
export interface AiRawView {
  name: string;
  type: string;
  /** Kanban: Einfachauswahl; Kalender/Zeitleiste: Datumsfeld. */
  field?: string;
  endField?: string;
}
export interface AiRawTable {
  name: string;
  description?: string;
  fields: AiRawField[];
  views?: AiRawView[];
}
export interface AiRawAutomation {
  name: string;
  table: string;
  trigger: string;
  /** record_updated: nur bei Änderung dieser Felder. */
  fields?: string[];
  /** date_reached: Datumsfeld und Versatz in Tagen (z. B. -30 = 30 Tage vorher). */
  dateField?: string;
  offsetDays?: number;
  when?: { field: string; equals: unknown };
  action: string;
  message?: string;
  /** Feldname → Wert; "today", "now", "trigger" (auslösender Eintrag) oder "[Feldname]" (Wert aus dem auslösenden Eintrag). */
  set?: Record<string, unknown>;
  targetTable?: string;
  url?: string;
}
export interface AiRawWidget {
  title: string;
  type: string;
  table: string;
  measure?: string;
  field?: string;
  groupBy?: string;
}
export interface AiRawDashboard {
  name: string;
  widgets: AiRawWidget[];
}
export interface AiRawDraft {
  name: string;
  description?: string;
  tables: AiRawTable[];
  automations?: AiRawAutomation[];
  dashboards?: AiRawDashboard[];
}

/** Grenzen gegen übergroße Antworten (zusätzlich gelten die LIMITS der Definition). */
export const AI_DRAFT_LIMITS = { textBytes: 1_000_000, rounds: 3 } as const;

const fail = (code: string, message: string): Result<never> => err(forgeError(`aidraft.${code}`, message));

// ---------- Antwort lesen ----------

/** Holt das JSON-Objekt aus einer Antwort (auch mit ```json-Block, Denkabschnitt oder Text drumherum). */
export function extractJson(text: string): Result<unknown> {
  if (text.length > AI_DRAFT_LIMITS.textBytes) return fail('too_large', 'Antwort ist größer als 1 MB');
  const clean = text.replace(/<think>[\s\S]*?<\/think>/gi, '');
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(clean);
  const candidates = [fence?.[1], clean];
  for (const c of candidates) {
    if (!c) continue;
    const start = c.indexOf('{');
    const end = c.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      return ok(JSON.parse(c.slice(start, end + 1)));
    } catch {
      // nächsten Kandidaten versuchen
    }
  }
  return fail('no_json', 'Die Antwort enthält kein gültiges JSON-Objekt');
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Liest Antworttext in den Rohentwurf. Unbekannte Angaben werden ignoriert, fehlende Pflichtangaben gemeldet. */
export function parseAiDraft(text: string): Result<AiRawDraft> {
  const j = extractJson(text);
  if (!j.ok) return j;
  const v = isObj(j.value) && isObj(j.value.app) && !Array.isArray(j.value.tables) ? j.value.app : j.value;
  if (!isObj(v)) return fail('shape', 'Erwartet wird ein JSON-Objekt mit „name“ und „tables“');
  const tables = list(v.tables).filter(isObj);
  if (!tables.length && !list(v.automations).length && !list(v.dashboards).length) return fail('shape', 'Der Entwurf enthält keine Tabellen („tables“)');
  const out: AiRawDraft = {
    name: str(v.name) ?? 'Neue App',
    tables: tables.map((t) => ({
      name: str(t.name) ?? '',
      ...(str(t.description) ? { description: str(t.description)! } : {}),
      fields: list(t.fields).filter(isObj).map((f) => ({ ...f, label: str(f.label) ?? str(f.name) ?? '', type: str(f.type) ?? 'text' }) as AiRawField),
      views: list(t.views).filter(isObj).map((x) => ({ ...x, name: str(x.name) ?? '', type: str(x.type) ?? 'table' }) as AiRawView),
    })),
    automations: list(v.automations).filter(isObj) as unknown as AiRawAutomation[],
    dashboards: list(v.dashboards).filter(isObj).map((d) => ({ name: str(d.name) ?? '', widgets: list(d.widgets).filter(isObj) as unknown as AiRawWidget[] })),
  };
  if (str(v.description)) out.description = str(v.description)!;
  return ok(out);
}

// ---------- Normalisierer ----------

export type AiDraftItemKind = 'table' | 'field' | 'relation' | 'view' | 'automation' | 'dashboard';
export interface AiDraftItem {
  kind: AiDraftItemKind;
  name: string;
  /** Tabelle, Typ oder Ziel. */
  detail?: string;
  /** Bereits vorhanden (Studio-Ergänzung): bleibt unverändert. */
  existing?: boolean;
  /** Teil, der eigens bestätigt werden muss (Daten verlassen das Gerät, Einträge entstehen automatisch). */
  risk?: string;
}
export interface AiDraftProblem {
  /** Ort im Rohentwurf, z. B. "tables[1].fields[3]". */
  path: string;
  message: string;
}
export interface AiDraftBuild {
  definition: AppDefinition;
  items: AiDraftItem[];
  /** Übersprungene Teile (der Rest ist umgesetzt). */
  problems: AiDraftProblem[];
  /** Fehler der Definition selbst; nur ohne Fehler kann sie angelegt bzw. gespeichert werden. */
  errors: AiDraftProblem[];
}

export interface AiDraftOptions {
  /** Studio: bestehende App (Entwurf), die nur ergänzt wird. */
  base?: AppDefinition;
  /** Neue App: bereits vergebene App-Keys. */
  takenKeys?: ReadonlySet<string>;
  random?: RandomSource;
  nowIso?: () => string;
}

/** Häufige Typnamen kleiner Modelle auf die Feldtypen abbilden. */
const TYPE_ALIASES: Record<string, FieldType> = {
  string: 'text', short_text: 'text', textarea: 'long_text', longtext: 'long_text', markdown: 'long_text', richtext: 'long_text',
  number: 'decimal', float: 'decimal', double: 'decimal', int: 'integer', money: 'currency', betrag: 'currency',
  bool: 'boolean', checkbox: 'boolean', select: 'single_select', enum: 'single_select', status: 'single_select', multiselect: 'multi_select', tags: 'multi_select',
  link: 'reference', relation: 'reference', lookup: 'reference', datum: 'date', timestamp: 'datetime', mail: 'email', telefon: 'phone', website: 'url', picture: 'image', attachment: 'file',
};
const VIEW_ALIASES: Record<string, ViewType> = { gantt: 'timeline', list: 'gallery', cards: 'gallery', board: 'kanban', grid: 'table' };
const PRIMARY_TYPES: readonly FieldType[] = ['text', 'integer', 'decimal', 'currency', 'date', 'datetime', 'email', 'phone', 'url'];
// Bei Bedarf berechnet: index.ts exportiert dieses Modul, FIELD_TYPE_CATALOG ist beim Laden noch nicht belegt.
const plainTypes = (): Set<FieldType> => new Set<FieldType>(FIELD_TYPE_CATALOG.map((c) => c.type).filter((t) => t !== 'reference' && t !== 'formula' && t !== 'rollup'));
const VIEW_TYPES = new Set<ViewType>(STUDIO_VIEW_TYPES.map((v) => v.type));

const norm = (s: string) => s.trim().normalize('NFC').toLowerCase();
const matches = (name: string, label: string, key: string) => norm(name) === norm(label) || keyFromLabel(name) === key;

export function resolveFieldType(t: string): FieldType | 'reference' | 'formula' | undefined {
  const k = t.trim().toLowerCase();
  if (k === 'reference' || k === 'formula') return k;
  if (plainTypes().has(k as FieldType)) return k as FieldType;
  return TYPE_ALIASES[k];
}

function selectOptions(raw: AiRawField): FieldOptions {
  const seen = new Set<string>();
  const labels = (raw.choices ?? []).map((c) => String(c).trim()).filter((c) => c && !seen.has(c.toLowerCase()) && seen.add(c.toLowerCase()));
  return { choices: labels.slice(0, 200).map((label) => ({ id: '', label })) };
}

function optionsFor(type: FieldType, raw: AiRawField): FieldOptions | undefined {
  if (type === 'single_select' || type === 'multi_select') return selectOptions(raw);
  if (type === 'currency') return { currency: /^[A-Z]{3}$/.test(raw.currency ?? '') ? raw.currency! : 'EUR', scale: 2 };
  return defaultOptions(type);
}

/** JSON-Form eines Werts für ein Feld (Auswahl per Bezeichnung, Zahlen auch als Text). */
function jsonValue(f: FieldDef, v: unknown): Result<unknown> {
  if (v === null) return ok(null);
  const spec = { type: f.type, options: f.options };
  const m = fieldType(f.type);
  const parsed = m.parse(typeof v === 'number' ? String(v) : v, spec, { locale: 'en-US' });
  if (!parsed.ok) {
    const viaJson = m.fromJson(v as never, spec);
    if (viaJson.ok) return ok(m.toJson(viaJson.value, spec));
    return fail('value', `Ungültiger Wert für „${f.label}“: ${JSON.stringify(v)}`);
  }
  return ok(m.toJson(parsed.value, spec));
}

/** Baut aus dem Rohentwurf eine Definition (neu oder als Ergänzung von `base`). */
export function buildAiDraft(raw: AiRawDraft, opts: AiDraftOptions = {}): AiDraftBuild {
  const ctx = { random: opts.random, nowIso: opts.nowIso };
  const items: AiDraftItem[] = [];
  const problems: AiDraftProblem[] = [];
  const problem = (path: string, message: string) => problems.push({ path, message });
  let d: AppDefinition;
  if (opts.base) d = structuredClone(opts.base);
  else {
    d = newAppDefinition(raw.name, opts.takenKeys, ctx);
    d.tables = [];
    if (raw.description) d.app.description = raw.description.slice(0, 2000);
  }
  const step = <T extends { def: AppDefinition }>(r: Result<T>, path: string): T | null => {
    if (!r.ok) {
      problem(path, r.error.message);
      return null;
    }
    d = r.value.def;
    return r.value;
  };
  const findTable = (name: string | undefined): TableDef | undefined => (name ? d.tables.find((t) => !t.archived && matches(name, t.name, t.key)) : undefined);
  const findField = (t: TableDef, name: string | undefined): FieldDef | undefined => (name ? t.fields.find((f) => !f.archived && matches(name, f.label, f.key)) : undefined);
  const tableNow = (id: string) => d.tables.find((t) => t.id === id)!;

  // 1) Tabellen; bei neuen Tabellen wird das erste passende Feld zum Titelfeld
  const tableIds: (string | null)[] = [];
  const consumed = new Set<string>();
  raw.tables.forEach((rt, i) => {
    const path = `tables[${i}]`;
    if (!rt.name) {
      tableIds.push(null);
      return problem(path, 'Tabelle ohne Namen („name“)');
    }
    const existing = findTable(rt.name);
    if (existing) {
      tableIds.push(existing.id);
      items.push({ kind: 'table', name: existing.name, existing: true });
      return;
    }
    const r = step(addTable(d, rt.name, ctx), path);
    tableIds.push(r ? r.tableId : null);
    if (!r) return;
    const t = tableNow(r.tableId);
    if (rt.description) t.description = rt.description.slice(0, 2000);
    const first = rt.fields[0];
    const type = first && resolveFieldType(first.type);
    if (first?.label && type && type !== 'reference' && type !== 'formula' && PRIMARY_TYPES.includes(type)) {
      const pf = t.fields[0]!;
      pf.label = first.label;
      pf.key = keyFromLabel(first.label);
      pf.type = type;
      const o = optionsFor(type, first);
      if (o) pf.options = o;
      if (first.description) pf.description = first.description;
      consumed.add(`${i}:0`);
    }
    items.push({ kind: 'table', name: t.name, detail: t.fields[0]!.label });
  });

  // 2) Einfache Felder, 3) Verknüpfungen, 4) Formeln (mehrere Durchgänge, weil Formeln aufeinander verweisen dürfen)
  const later: { i: number; j: number; tableId: string; f: AiRawField; type: 'reference' | 'formula' }[] = [];
  raw.tables.forEach((rt, i) => {
    const tableId = tableIds[i];
    if (!tableId) return;
    rt.fields.forEach((f, j) => {
      const path = `tables[${i}].fields[${j}]`;
      if (consumed.has(`${i}:${j}`)) return;
      if (!f.label) return problem(path, 'Feld ohne Bezeichnung („label“)');
      const t = tableNow(tableId);
      const existing = findField(t, f.label);
      if (existing) return void items.push({ kind: 'field', name: existing.label, detail: t.name, existing: true });
      const type = resolveFieldType(f.type);
      if (!type) return problem(path, `Unbekannter Feldtyp „${f.type}“. Erlaubt: ${[...plainTypes(), 'reference', 'formula'].join(', ')}`);
      if (type === 'reference' || type === 'formula') return void later.push({ i, j, tableId, f, type });
      const r = step(addField(d, tableId, { label: f.label, type, required: f.required === true, unique: f.unique === true, options: optionsFor(type, f), ...(f.description ? { description: f.description } : {}) }, ctx), path);
      if (r) items.push({ kind: 'field', name: f.label, detail: `${t.name} · ${type}` });
    });
  });
  for (const x of later.filter((l) => l.type === 'reference')) {
    const path = `tables[${x.i}].fields[${x.j}]`;
    const target = findTable(x.f.target);
    if (!target) {
      problem(path, `Zieltabelle „${x.f.target ?? ''}“ der Verknüpfung „${x.f.label}“ gibt es nicht`);
      continue;
    }
    const r = step(addReferenceField(d, x.tableId, { label: x.f.label, targetTableId: target.id, required: x.f.required === true, multiple: x.f.multiple === true, inverseLabel: str(x.f.inverse) ?? null, onDelete: x.f.required ? 'restrict' : 'set_null' }, ctx), path);
    if (r) items.push({ kind: 'relation', name: x.f.label, detail: `${tableNow(x.tableId).name} → ${target.name}${x.f.multiple ? ' (mehrere)' : ''}` });
  }
  let pending = later.filter((l) => l.type === 'formula');
  const lastError = new Map<string, string>();
  for (let round = 0; pending.length && round < 10; round++) {
    const next: typeof pending = [];
    for (const x of pending) {
      const path = `tables[${x.i}].fields[${x.j}]`;
      const resultType = (FORMULA_RESULT_TYPES.some((r) => r.type === x.f.resultType) ? x.f.resultType : 'decimal') as FormulaResultType;
      const r = addFormulaField(d, x.tableId, x.f.label, { source: x.f.formula ?? '', resultType, ...(x.f.currency && /^[A-Z]{3}$/.test(x.f.currency) ? { currency: x.f.currency } : {}) }, ctx);
      if (r.ok) {
        d = r.value.def;
        items.push({ kind: 'field', name: x.f.label, detail: `${tableNow(x.tableId).name} · Formel` });
      } else {
        lastError.set(path, r.error.message);
        next.push(x);
      }
    }
    if (next.length === pending.length) break;
    pending = next;
  }
  for (const x of pending) {
    const path = `tables[${x.i}].fields[${x.j}]`;
    problem(path, `Formel „${x.f.label}“ (${x.f.formula ?? ''}): ${lastError.get(path) ?? 'ungültig'}`);
  }

  // 5) Ansichten
  raw.tables.forEach((rt, i) => {
    const tableId = tableIds[i];
    if (!tableId) return;
    (rt.views ?? []).forEach((v, j) => {
      const path = `tables[${i}].views[${j}]`;
      const t = tableNow(tableId);
      if (!v.name) return problem(path, 'Ansicht ohne Namen');
      if ((d.views ?? []).some((x) => x.tableId === tableId && norm(x.name) === norm(v.name))) return void items.push({ kind: 'view', name: v.name, detail: t.name, existing: true });
      const k = v.type.trim().toLowerCase();
      const type = (VIEW_TYPES.has(k as ViewType) ? k : VIEW_ALIASES[k]) as ViewType | undefined;
      if (!type) return problem(path, `Unbekannter Ansichtstyp „${v.type}“. Erlaubt: ${[...VIEW_TYPES].join(', ')}`);
      const f = findField(t, v.field);
      const e = findField(t, v.endField);
      if (v.field && !f) return problem(path, `Feld „${v.field}“ gibt es in „${t.name}“ nicht`);
      const r = step(addView(d, tableId, { name: v.name, type, ...(type === 'kanban' && f ? { groupFieldId: f.id } : {}), ...(type !== 'kanban' && f ? { dateFieldId: f.id } : {}), ...(e ? { endDateFieldId: e.id } : {}) }, ctx), path);
      if (r) items.push({ kind: 'view', name: v.name, detail: `${t.name} · ${type}` });
    });
  });

  // 6) Automationen
  (raw.automations ?? []).forEach((a, i) => {
    const path = `automations[${i}]`;
    const name = str(a.name);
    if (!name) return problem(path, 'Automation ohne Namen');
    if ((d.automations ?? []).some((x) => norm(x.name) === norm(name))) return void items.push({ kind: 'automation', name, existing: true });
    const t = findTable(str(a.table));
    if (!t) return problem(path, `Tabelle „${String(a.table ?? '')}“ der Automation „${name}“ gibt es nicht`);
    const built = automationParts(a, t);
    if (!built.ok) return problem(path, `„${name}“: ${built.error.message}`);
    const r = step(addAutomation(d, { name, tableId: t.id, trigger: built.value.trigger, ...(built.value.condition ? { condition: built.value.condition } : {}), actions: [built.value.action] }, ctx), path);
    if (r) items.push({ kind: 'automation', name, detail: t.name, ...(built.value.risk ? { risk: built.value.risk } : {}) });
  });

  function automationParts(a: AiRawAutomation, t: TableDef): Result<{ trigger: AutomationTrigger; condition?: Filter; action: AutomationAction; risk?: string }> {
    let trigger: AutomationTrigger;
    const kind = str(a.trigger)?.toLowerCase();
    if (kind === 'record_created') trigger = { kind: 'record_created' };
    else if (kind === 'record_updated') {
      const ids: string[] = [];
      for (const n of list(a.fields)) {
        const f = findField(t, str(n));
        if (!f) return fail('field', `Feld „${String(n)}“ gibt es in „${t.name}“ nicht`);
        ids.push(f.id);
      }
      trigger = ids.length ? { kind: 'record_updated', fields: ids } : { kind: 'record_updated' };
    } else if (kind === 'date_reached') {
      const f = findField(t, str(a.dateField));
      if (!f) return fail('field', `Datumsfeld „${String(a.dateField ?? '')}“ gibt es in „${t.name}“ nicht`);
      const off = Number.isInteger(a.offsetDays) ? Number(a.offsetDays) : 0;
      trigger = { kind: 'date_reached', fieldId: f.id, ...(off ? { offsetDays: off } : {}) };
    } else return fail('trigger', `Unbekannter Auslöser „${String(a.trigger ?? '')}“ (record_created, record_updated, date_reached)`);
    let condition: Filter | undefined;
    if (isObj(a.when)) {
      const f = findField(t, str(a.when.field));
      if (!f) return fail('field', `Bedingungsfeld „${String(a.when.field ?? '')}“ gibt es in „${t.name}“ nicht`);
      const v = jsonValue(f, a.when.equals);
      if (!v.ok) return v;
      condition = v.value === null ? { op: 'is_empty', field: f.id } : { op: 'eq', field: f.id, value: v.value };
    }
    const act = str(a.action)?.toLowerCase();
    if (act === 'notify') {
      const message = str(a.message);
      if (!message) return fail('message', 'Hinweis ohne Text („message“)');
      return ok({ trigger, ...(condition ? { condition } : {}), action: { kind: 'notify', message: message.slice(0, 500) } });
    }
    if (act === 'webhook') {
      const url = str(a.url);
      if (!url || !/^https?:\/\//i.test(url)) return fail('url', 'Webhook braucht eine Adresse („url“, http/https)');
      return ok({ trigger, ...(condition ? { condition } : {}), action: { kind: 'webhook', url }, risk: `Sendet den Eintrag an ${url} – Daten verlassen das Gerät` });
    }
    if (act === 'set_fields' || act === 'create_record') {
      const target = act === 'create_record' ? findTable(str(a.targetTable)) : t;
      if (!target) return fail('table', `Zieltabelle „${String(a.targetTable ?? '')}“ gibt es nicht`);
      const values: AutomationAssignment[] = [];
      for (const [label, value] of Object.entries(isObj(a.set) ? a.set : {})) {
        const f = findField(target, label);
        if (!f) return fail('field', `Feld „${label}“ gibt es in „${target.name}“ nicht`);
        const s = typeof value === 'string' ? value.trim() : undefined;
        const from = s ? /^\[(.+)\]$/.exec(s) : null;
        if (s === 'today' || s === 'heute') values.push({ fieldId: f.id, special: 'today' });
        else if (s === 'now' || s === 'jetzt') values.push({ fieldId: f.id, special: 'now' });
        else if (s === 'trigger' && f.type === 'reference') values.push({ fieldId: f.id, special: 'trigger' });
        else if (from) {
          const src = findField(t, from[1]);
          if (!src) return fail('field', `Feld „${from[1]}“ gibt es in „${t.name}“ nicht`);
          values.push({ fieldId: f.id, fromField: src.id });
        } else {
          const v = jsonValue(f, value);
          if (!v.ok) return v;
          values.push({ fieldId: f.id, value: v.value });
        }
      }
      if (act === 'set_fields') return ok({ trigger, ...(condition ? { condition } : {}), action: { kind: 'set_fields', values } });
      return ok({ trigger, ...(condition ? { condition } : {}), action: { kind: 'create_record', tableId: target.id, values }, risk: `Legt automatisch Einträge in „${target.name}“ an` });
    }
    return fail('action', `Unbekannte Aktion „${String(a.action ?? '')}“ (notify, set_fields, create_record, webhook)`);
  }

  // 7) Dashboards
  (raw.dashboards ?? []).forEach((db, i) => {
    const path = `dashboards[${i}]`;
    if (!db.name) return problem(path, 'Dashboard ohne Namen');
    if ((d.dashboards ?? []).some((x) => norm(x.name) === norm(db.name))) return void items.push({ kind: 'dashboard', name: db.name, existing: true });
    const r = step(addDashboard(d, db.name, ctx), path);
    if (!r) return;
    let count = 0;
    list(db.widgets).forEach((w0, j) => {
      const w = w0 as AiRawWidget;
      const wp = `${path}.widgets[${j}]`;
      const t = findTable(str(w.table));
      if (!t) return problem(wp, `Tabelle „${String(w.table ?? '')}“ gibt es nicht`);
      const type = str(w.type)?.toLowerCase() as WidgetDef['type'] | undefined;
      if (!type || !WIDGET_TYPES.includes(type)) return problem(wp, `Unbekannter Widget-Typ „${String(w.type ?? '')}“ (${WIDGET_TYPES.join(', ')})`);
      const fn = (['count', 'sum', 'avg', 'min', 'max'].includes(str(w.measure) ?? '') ? str(w.measure) : 'count') as WidgetDef['measure']['fn'];
      const mf = findField(t, str(w.field));
      const gf = findField(t, str(w.groupBy));
      if (w.field && !mf) return problem(wp, `Feld „${String(w.field)}“ gibt es in „${t.name}“ nicht`);
      if (w.groupBy && !gf) return problem(wp, `Feld „${String(w.groupBy)}“ gibt es in „${t.name}“ nicht`);
      const input: Omit<WidgetDef, 'id'> = { type, title: str(w.title) ?? t.name, source: { tableId: t.id }, measure: { fn, ...(mf ? { fieldId: mf.id } : {}) }, ...(gf ? { groupBy: { fieldId: gf.id, ...(['date', 'datetime', 'created_at', 'updated_at'].includes(gf.type) ? { bucket: 'month' as const } : {}) } } : {}) };
      const issue = checkWidget(d, input)[0];
      if (issue) return problem(wp, `„${input.title}“: ${issue.message}`);
      if (step(addWidget(d, r.dashboardId, input, ctx), wp)) count++;
    });
    items.push({ kind: 'dashboard', name: db.name, detail: `${count} Widgets` });
  });

  // Prüfung der fertigen Definition (Schema, Semantik, Formeln)
  const errors: AiDraftProblem[] = [];
  if (!d.tables.length) errors.push({ path: 'tables', message: 'Die App braucht mindestens eine Tabelle' });
  else {
    for (const i of validateDefinition(d).issues) if (i.severity === 'error') errors.push({ path: i.path, message: i.message });
    for (const i of checkDefinitionFormulas(d)) errors.push({ path: i.path, message: i.message });
  }
  return { definition: d, items, problems, errors };
}

// ---------- Definition → Rohformat (Beispiel und Kontext für die KI) ----------

/** Stellt eine Definition im Rohformat dar. Was das Rohformat nicht ausdrücken kann (komplexe Bedingungen, Rechenwerte), entfällt. */
export function toAiRawDraft(def: AppDefinition): AiRawDraft {
  const tables = def.tables.filter((t) => !t.archived);
  const tName = (id: string) => def.tables.find((t) => t.id === id)?.name ?? id;
  const inverse = new Set((def.relations ?? []).map((r) => r.to.inverseFieldId).filter(Boolean));
  const fieldById = new Map(def.tables.flatMap((t) => t.fields.map((f) => [f.id, f] as const)));
  const label = (id: string | undefined) => (id ? fieldById.get(id)?.label : undefined);
  const out: AiRawDraft = {
    name: def.app.name,
    ...(def.app.description ? { description: def.app.description } : {}),
    tables: tables.map((t) => {
      const primary = t.fields.find((f) => f.id === t.primaryFieldId);
      const ordered = [...(primary ? [primary] : []), ...t.fields.filter((f) => f.id !== t.primaryFieldId)];
      const fields: AiRawField[] = [];
      for (const f of ordered) {
        if (f.archived || inverse.has(f.id) || f.type === 'rollup') continue;
        const x: AiRawField = { label: f.label, type: f.type };
        if (f.required) x.required = true;
        if (f.unique) x.unique = true;
        if (f.options?.choices) x.choices = f.options.choices.filter((c) => !c.archived).map((c) => c.label);
        if (f.type === 'currency' && f.options?.currency && f.options.currency !== 'EUR') x.currency = f.options.currency;
        if (f.type === 'reference') {
          const rel = (def.relations ?? []).find((r) => r.id === f.options?.relationId);
          if (!rel || rel.to.appId) continue;
          x.target = tName(rel.to.tableId);
          if (rel.kind === 'many_to_many') x.multiple = true;
          const inv = label(rel.to.inverseFieldId);
          if (inv) x.inverse = inv;
        }
        if (f.type === 'formula' && f.options?.expression) {
          x.formula = printFormula(f.options.expression.ast, { def, table: t });
          x.resultType = f.options.resultType ?? 'text';
          if (f.options.currency && f.options.currency !== 'EUR') x.currency = f.options.currency;
        }
        fields.push(x);
      }
      const views: AiRawView[] = (def.views ?? [])
        .filter((v) => v.tableId === t.id && VIEW_TYPES.has(v.type))
        .map((v) => {
          const field = label(v.config?.groupFieldId ?? v.config?.dateFieldId);
          const endField = label(v.config?.endDateFieldId);
          return { name: v.name, type: v.type, ...(field ? { field } : {}), ...(endField ? { endField } : {}) };
        });
      return { name: t.name, ...(t.description ? { description: t.description } : {}), fields, ...(views.length ? { views } : {}) };
    }),
  };
  const automations: AiRawAutomation[] = [];
  for (const a of def.automations ?? []) {
    const x = rawAutomation(def, a, tName, label, fieldById);
    if (x) automations.push(x);
  }
  if (automations.length) out.automations = automations;
  const dashboards: AiRawDashboard[] = (def.dashboards ?? []).map((db) => ({
    name: db.name,
    widgets: db.widgets.filter((w) => !w.source.filter).map((w) => ({ title: w.title, type: w.type, table: tName(w.source.tableId), measure: w.measure.fn, ...(label(w.measure.fieldId) ? { field: label(w.measure.fieldId)! } : {}), ...(label(w.groupBy?.fieldId) ? { groupBy: label(w.groupBy?.fieldId)! } : {}) })),
  }));
  if (dashboards.length) out.dashboards = dashboards;
  return out;
}

function rawValue(f: FieldDef | undefined, v: unknown): unknown {
  if (!f || v === null || v === undefined) return v ?? null;
  if (f.type === 'single_select' && typeof v === 'string') return f.options?.choices?.find((c) => c.id === v)?.label ?? v;
  if (f.type === 'multi_select' && Array.isArray(v)) return v.map((id) => f.options?.choices?.find((c) => c.id === id)?.label ?? id);
  return v;
}

function rawAutomation(def: AppDefinition, a: NonNullable<AppDefinition['automations']>[number], tName: (id: string) => string, label: (id: string | undefined) => string | undefined, fieldById: Map<string, FieldDef>): AiRawAutomation | null {
  if (a.actions.length !== 1 || a.trigger.kind === 'schedule') return null;
  const act = a.actions[0]!;
  const x: AiRawAutomation = { name: a.name, table: tName(a.tableId), trigger: a.trigger.kind, action: act.kind };
  if (a.trigger.kind === 'record_updated' && a.trigger.fields?.length) x.fields = a.trigger.fields.map((id) => label(id) ?? id);
  if (a.trigger.kind === 'date_reached') {
    x.dateField = label(a.trigger.fieldId) ?? a.trigger.fieldId;
    if (a.trigger.offsetDays) x.offsetDays = a.trigger.offsetDays;
  }
  if (a.condition) {
    const c = a.condition;
    if ('field' in c && c.op === 'eq') x.when = { field: label(c.field) ?? c.field, equals: rawValue(fieldById.get(c.field), c.value) };
    else if ('field' in c && c.op === 'is_empty') x.when = { field: label(c.field) ?? c.field, equals: null };
    else return null;
  }
  if (act.kind === 'notify') x.message = act.message;
  else if (act.kind === 'webhook') x.url = act.url;
  else {
    if (act.kind === 'create_record') x.targetTable = tName(act.tableId);
    const set: Record<string, unknown> = {};
    for (const v of act.values) {
      const f = fieldById.get(v.fieldId);
      if (!f || v.formula) return null;
      set[f.label] = v.special ? v.special : v.fromField ? `[${label(v.fromField) ?? v.fromField}]` : rawValue(f, v.value);
    }
    x.set = set;
  }
  return x;
}

// ---------- Auftrag an die KI ----------

/** Kurzbeschreibung je Feldtyp für den Auftrag. Ein Test stellt sicher, dass jeder Typ des Studios hier steht. */
/** Feldtypen, die der KI-Rohentwurf kennt. */
export const AI_DRAFT_TYPES = () => FIELD_TYPE_CATALOG.filter((c) => c.type !== 'rollup');

export const AI_FIELD_TYPE_HELP: Partial<Record<FieldType, string>> = {
  text: 'kurzer Text (Name, Titel, Nummer)',
  long_text: 'mehrzeiliger Text, Notizen',
  email: 'E-Mail-Adresse',
  phone: 'Telefonnummer',
  url: 'Webadresse',
  integer: 'ganze Zahl',
  decimal: 'Dezimalzahl',
  currency: 'Geldbetrag ("currency": "EUR" optional)',
  percent: 'Prozentwert',
  date: 'Datum',
  time: 'Uhrzeit',
  datetime: 'Datum mit Uhrzeit',
  boolean: 'Ja/Nein',
  single_select: 'genau eine Option aus "choices" (Status, Kategorie)',
  multi_select: 'mehrere Optionen aus "choices" (Schlagwörter)',
  reference: 'Verknüpfung zu einer anderen Tabelle ("target", optional "multiple", "inverse")',
  image: 'Bild',
  file: 'Dateianhang',
  formula: 'berechnet ("formula", "resultType")',
  created_at: 'Erstellt am (automatisch)',
  updated_at: 'Geändert am (automatisch)',
};

const FORMAT_EXAMPLE = `{
  "name": "Name der App",
  "description": "Ein Satz, wofür die App da ist",
  "tables": [
    {
      "name": "Kunden",
      "fields": [
        { "label": "Firma", "type": "text", "required": true },
        { "label": "E-Mail", "type": "email" },
        { "label": "Status", "type": "single_select", "choices": ["Interessent", "Aktiv", "Inaktiv"] }
      ],
      "views": [{ "name": "Nach Status", "type": "kanban", "field": "Status" }]
    },
    {
      "name": "Rechnungen",
      "fields": [
        { "label": "Nummer", "type": "text", "required": true, "unique": true },
        { "label": "Kunde", "type": "reference", "target": "Kunden", "inverse": "Rechnungen" },
        { "label": "Netto", "type": "currency" },
        { "label": "Brutto", "type": "formula", "formula": "[Netto] * 1.19", "resultType": "currency" },
        { "label": "Fällig am", "type": "date" },
        { "label": "Bezahlt", "type": "boolean" }
      ]
    }
  ],
  "automations": [
    { "name": "Fälligkeit melden", "table": "Rechnungen", "trigger": "date_reached", "dateField": "Fällig am", "offsetDays": -3,
      "when": { "field": "Bezahlt", "equals": false }, "action": "notify", "message": "Rechnung wird in 3 Tagen fällig" }
  ],
  "dashboards": [
    { "name": "Übersicht", "widgets": [
      { "title": "Summe netto", "type": "kpi", "table": "Rechnungen", "measure": "sum", "field": "Netto" },
      { "title": "Kunden nach Status", "type": "donut", "table": "Kunden", "measure": "count", "groupBy": "Status" }
    ] }
  ]
}`;

/** Format, Regeln und Feldtypen des Rohentwurfs (Teil des Auftrags; einzeln für MCP, ADR-0079). */
export function aiDraftGuide(): string {
  // Zusammenfassungen (ADR-0087) brauchen eine bestehende Verknüpfung – sie entstehen im Studio, nicht im Rohentwurf.
  const types = AI_DRAFT_TYPES().map((c) => `- ${c.type}: ${AI_FIELD_TYPE_HELP[c.type] ?? c.label}`).join('\n');
  return [
    '```json',
    FORMAT_EXAMPLE,
    '```',
    '',
    '## Regeln',
    '- Alle Bezeichnungen auf Deutsch, kurz und eindeutig. Keine IDs erfinden – Tabellen und Felder werden nur über ihren Namen angesprochen.',
    '- Das erste Feld jeder neuen Tabelle ist der Titel eines Eintrags (Typ text, date, email, phone, url, integer, decimal oder currency).',
    '- Verknüpfungen: "type": "reference", "target" = Name der Zieltabelle; "multiple": true für mehrere Einträge; "inverse" = Name des Rückwärtsfelds in der Zieltabelle (optional).',
    `- Formeln: "type": "formula", Feldnamen in eckigen Klammern wie "[Menge] * [Preis]"; "resultType" eine von ${FORMULA_RESULT_TYPES.map((r) => r.type).join(', ')}.`,
    `- Ansichten (optional): "type" eine von ${[...VIEW_TYPES].join(', ')}. kanban braucht "field" = Einfachauswahl; calendar und timeline brauchen "field" = Datumsfeld, timeline optional "endField".`,
    '- Automationen nur, wenn der Auftrag sie verlangt. "trigger": record_created, record_updated (optional "fields") oder date_reached ("dateField", "offsetDays", negativ = vorher). Optional "when": {"field", "equals"}.',
    '  "action": notify ("message"), set_fields ("set": {"Feldname": Wert}), create_record ("targetTable", "set") oder webhook ("url"). Besondere Werte in "set": "today", "now", "trigger" (Verknüpfung zum auslösenden Eintrag), "[Feldname]" (Wert aus dem auslösenden Eintrag).',
    `- Dashboards (optional): Widgets mit "type" ${WIDGET_TYPES.join(', ')}; "measure" count, sum, avg, min oder max; "field" bei sum/avg/min/max (nur Zahlen- oder Geldfelder, keine Formeln); "groupBy" bei bar, line und donut.`,
    '- Nur die folgenden Feldtypen verwenden.',
    '',
    '## Feldtypen',
    types,
  ].join('\n');
}

export interface AiPromptInput {
  /** Wunsch in eigenen Worten. */
  description: string;
  /** Studio: bestehende App, die ergänzt wird. */
  base?: AppDefinition;
  /** Ähnliche Vorlage als Beispiel. */
  example?: AppDefinition;
}

/** Auftrag an die KI (für lokale KI und zum Kopieren in einen Chat). */
export function aiDraftPrompt(input: AiPromptInput): string {
  const parts = [
    'Du entwirfst eine Anwendung für CUONG OS. CUONG OS erzeugt Apps (Tabellen, Formulare, Ansichten, Automationen, Dashboards) aus einer JSON-Beschreibung.',
    '',
    input.base ? '## Gewünschte Ergänzung' : '## Auftrag',
    input.description.trim(),
    '',
    '## Antwortformat',
    'Antworte ausschließlich mit einem JSON-Objekt in diesem Format, ohne Erklärungen davor oder danach:',
    aiDraftGuide(),
  ];
  if (input.base) {
    parts.push(
      '',
      '## Bestehende App',
      'Die App gibt es schon (unten im selben Format). Gib nur die Ergänzungen zurück: neue Tabellen vollständig; um einer vorhandenen Tabelle Felder, Ansichten hinzuzufügen, nenne sie mit ihrem genauen Namen und liste nur die neuen Felder. Vorhandenes wird nicht geändert oder gelöscht. Auf vorhandene Felder und Tabellen darfst du dich beziehen.',
      '```json',
      JSON.stringify(toAiRawDraft(input.base)),
      '```',
    );
  } else if (input.example) {
    parts.push('', '## Beispiel einer ähnlichen App im selben Format', '```json', JSON.stringify(toAiRawDraft(input.example)), '```');
  }
  return parts.join('\n');
}

/** Korrekturauftrag: ursprünglicher Auftrag, letzte Antwort und die gefundenen Probleme. */
export function aiCorrectionPrompt(original: string, answer: string, problems: readonly AiDraftProblem[]): string {
  const json = extractJson(answer);
  return [
    original,
    '',
    '## Dein letzter Entwurf',
    '```json',
    json.ok ? JSON.stringify(json.value) : answer.slice(0, 20_000),
    '```',
    '',
    '## Probleme in deinem Entwurf',
    ...problems.slice(0, 40).map((p) => `- ${p.path}: ${p.message}`),
    '',
    'Gib den vollständigen, korrigierten Entwurf zurück – wieder nur das JSON-Objekt im selben Format.',
  ].join('\n');
}

/** Wählt die Vorlage, deren Name, Beschreibung und Tabellen am besten zum Wunsch passen (einfache Wortübereinstimmung). */
export function pickAiExample(description: string, candidates: readonly { name: string; description?: string; definition: AppDefinition }[]): AppDefinition | undefined {
  const words = (s: string) => new Set(s.toLowerCase().normalize('NFC').split(/[^a-zäöüß0-9]+/).filter((w) => w.length > 3));
  const want = words(description);
  let best: { score: number; def?: AppDefinition } = { score: 0 };
  for (const c of candidates) {
    const have = words([c.name, c.description ?? '', ...c.definition.tables.map((t) => t.name)].join(' '));
    let score = 0;
    for (const w of want) for (const h of have) if (h.startsWith(w.slice(0, 5)) || w.startsWith(h.slice(0, 5))) score++;
    if (score > best.score) best = { score, def: c.definition };
  }
  return best.def;
}

// ---------- Ablauf mit Korrekturschleife ----------

export interface AiDraftRun {
  build: AiDraftBuild | null;
  /** Letzter Auftrag (zum Kopieren) und letzte Antwort. */
  prompt: string;
  answer: string;
  rounds: number;
  /** Fehler, wenn gar kein Entwurf zustande kam. */
  error?: string;
}

export interface AiDraftRunInput extends AiPromptInput, AiDraftOptions {
  /** Ruft das Sprachmodell auf (lokale KI); liefert den Antworttext. */
  chat: (prompt: string) => Promise<Result<string>>;
  maxRounds?: number;
  onRound?: (round: number) => void;
}

/** Antwort lesen und umsetzen. */
export function buildFromAiText(text: string, opts: AiDraftOptions = {}): Result<AiDraftBuild> {
  const raw = parseAiDraft(text);
  if (!raw.ok) return raw;
  return ok(buildAiDraft(raw.value, opts));
}

/** Auftrag → Antwort → Umsetzung; bei Problemen bis zu `maxRounds` Korrekturrunden. */
export async function runAiDraft(input: AiDraftRunInput): Promise<AiDraftRun> {
  const original = aiDraftPrompt(input);
  const maxRounds = Math.min(Math.max(1, input.maxRounds ?? AI_DRAFT_LIMITS.rounds), 5);
  let prompt = original;
  let best: AiDraftRun = { build: null, prompt, answer: '', rounds: 0 };
  for (let round = 1; round <= maxRounds; round++) {
    input.onRound?.(round);
    const r = await input.chat(prompt);
    if (!r.ok) return { ...best, rounds: round, error: r.error.message };
    const built = buildFromAiText(r.value, input);
    const issues: AiDraftProblem[] = built.ok ? [...built.value.problems, ...built.value.errors] : [{ path: '', message: built.error.message }];
    const run: AiDraftRun = { build: built.ok ? built.value : best.build, prompt, answer: r.value, rounds: round, ...(built.ok ? {} : { error: built.error.message }) };
    if (built.ok || !best.build) best = run;
    if (built.ok && !issues.length) return run;
    prompt = aiCorrectionPrompt(original, r.value, issues);
  }
  return best;
}

// ---------- Prüfung für Werkzeuge (MCP, ADR-0079) ----------

export interface AiDraftCheck {
  /** Ohne übersprungene Teile und ohne Fehler: so kann die App in CUONG OS angelegt werden. */
  gueltig: boolean;
  app: string;
  inhalt: { art: AiDraftItemKind; name: string; detail?: string; hinweis?: string }[];
  probleme: AiDraftProblem[];
  naechsterSchritt: string;
}

/**
 * Prüft einen Rohentwurf (Objekt oder JSON-Text), ohne etwas anzulegen. Liefert, was entstehen würde und welche Probleme
 * zu beheben sind – damit korrigiert sich ein Sprachmodell im eigenen Gespräch selbst. Angelegt wird nur in CUONG OS.
 */
export function checkAiDraft(input: unknown, opts: AiDraftOptions = {}): Result<AiDraftCheck> {
  const built = buildDraftInput(input, opts);
  if (!built.ok) return built;
  const b = built.value;
  const probleme = [...b.problems, ...b.errors];
  return ok({
    gueltig: !probleme.length,
    app: b.definition.app.name,
    inhalt: draftContents(b),
    probleme,
    naechsterSchritt: probleme.length
      ? 'Probleme beheben und den vollständigen Entwurf erneut prüfen.'
      : 'Entwurf ist gültig. Mit app_entwurf_vorschlagen als Vorschlag an CUONG OS senden (der Mensch gibt ihn frei) oder in CUONG OS unter Nexus → „Neue App mit KI“ → „Antwort einer KI einfügen“ einfügen.',
  });
}

/**
 * Gültigen Rohentwurf für einen Vorschlag vorbereiten (MCP, ADR-0080): fertige Definition und Inhaltsübersicht für die
 * Freigabe. Ein Entwurf mit Problemen wird abgelehnt (`aidraft.invalid`) – vorgeschlagen wird nur, was vollständig passt.
 */
export function aiDraftProposal(input: unknown, opts: AiDraftOptions = {}): Result<{ definition: AppDefinition; inhalt: AiDraftCheck['inhalt'] }> {
  const built = buildDraftInput(input, opts);
  if (!built.ok) return built;
  const probleme = [...built.value.problems, ...built.value.errors];
  if (probleme.length) {
    const list = probleme.slice(0, 10).map((p) => (p.path ? `${p.path}: ${p.message}` : p.message)).join('; ');
    return fail('invalid', `Der Entwurf hat noch ${probleme.length === 1 ? 'ein Problem' : `${probleme.length} Probleme`} – zuerst mit app_entwurf_pruefen beheben: ${list}`);
  }
  return ok({ definition: built.value.definition, inhalt: draftContents(built.value) });
}

/**
 * Ergänzung einer bestehenden App als Vorschlag (MCP, ADR-0081): Entwurf auf Basis der aktiven Definition (nächste
 * Revision), nur Neues, nichts geändert oder gelöscht. Mit Problemen oder ohne Neues wird abgelehnt.
 */
export function aiExtensionProposal(input: unknown, active: AppDefinition, opts: Omit<AiDraftOptions, 'base'> = {}): Result<{ definition: AppDefinition; inhalt: AiDraftCheck['inhalt'] }> {
  const base = startDraft(active, opts.nowIso ? { nowIso: opts.nowIso } : {});
  const r = aiDraftProposal(input, { ...opts, base });
  if (!r.ok) return r;
  if (!r.value.inhalt.length) return fail('nothing_new', 'Der Entwurf enthält nichts Neues für diese App – nur neue Tabellen, Felder, Ansichten, Automationen oder Dashboards angeben');
  return r;
}

/** Bestehende App im Rohformat (Namen statt IDs) – Grundlage für eine Ergänzung durch die KI. */
export function aiAppStructure(active: AppDefinition): { app: string; hinweis: string; struktur: AiRawDraft } {
  return {
    app: active.app.name,
    hinweis: 'Für eine Ergänzung nur Neues angeben: neue Tabellen vollständig; um einer vorhandenen Tabelle etwas hinzuzufügen, sie mit genauem Namen nennen und nur die neuen Felder, Ansichten usw. auflisten. Vorhandenes wird nie geändert oder gelöscht.',
    struktur: toAiRawDraft(active),
  };
}

function buildDraftInput(input: unknown, opts: AiDraftOptions): Result<AiDraftBuild> {
  let text: string | undefined;
  try {
    text = typeof input === 'string' ? input : JSON.stringify(input);
  } catch {
    return fail('shape', 'Entwurf lässt sich nicht lesen');
  }
  return buildFromAiText(text ?? '', opts);
}

function draftContents(b: AiDraftBuild): AiDraftCheck['inhalt'] {
  return b.items.filter((i) => !i.existing).map((i) => ({ art: i.kind, name: i.name, ...(i.detail ? { detail: i.detail } : {}), ...(i.risk ? { hinweis: i.risk } : {}) }));
}
