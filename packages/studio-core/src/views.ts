/**
 * Ansichten und Formularlayout im Studio (Stufe C). Rein: liefern einen neuen Entwurf oder einen Fehler.
 * Ansichten und Formulare speichern keine Daten – Änderungen sind beim Veröffentlichen immer „sicher“.
 */
import { err, forgeError, newId, ok, type RandomSource, type Result } from '@forge/foundation';
import { fieldOperators, fieldType } from '@forge/field-types';
import { pruneHandoverRefs } from './handovers.ts';
import type { AppDefinition, FieldDef, Filter, FormDef, FormSection, TableDef, ViewConfig, ViewDef, ViewType } from '@forge/definition';

const fail = (code: string, message: string): Result<never> => err(forgeError(`studio.${code}`, message));
const DATE_TYPES = ['date', 'datetime', 'created_at', 'updated_at'];

/** Ansichtstypen, die das Studio anbietet (alle werden von der Runtime dargestellt). */
export const STUDIO_VIEW_TYPES: { type: ViewType; label: string; needs?: 'group' | 'date' }[] = [
  { type: 'table', label: 'Tabelle' },
  { type: 'gallery', label: 'Galerie' },
  { type: 'kanban', label: 'Kanban', needs: 'group' },
  { type: 'calendar', label: 'Kalender', needs: 'date' },
  { type: 'timeline', label: 'Zeitleiste', needs: 'date' },
  { type: 'graph', label: 'Graph' },
];

export interface NewView {
  name: string;
  type: ViewType;
  groupFieldId?: string;
  dateFieldId?: string;
  endDateFieldId?: string;
}

const tableOf = (d: AppDefinition, id: string) => d.tables.find((t) => t.id === id);
const fieldIn = (t: TableDef, id: string | undefined) => (id ? t.fields.find((f) => f.id === id && !f.archived) : undefined);

/** Felder, die als Kanban-Spalten bzw. Datumsachse taugen. */
export const groupFieldsOf = (t: TableDef): FieldDef[] => t.fields.filter((f) => !f.archived && f.type === 'single_select');
export const dateFieldsOf = (t: TableDef): FieldDef[] => t.fields.filter((f) => !f.archived && DATE_TYPES.includes(f.type));
export const endDateFieldsOf = (t: TableDef): FieldDef[] => t.fields.filter((f) => !f.archived && (f.type === 'date' || f.type === 'datetime'));

function checkConfig(t: TableDef, type: ViewType, cfg: ViewConfig): Result<true> {
  if (type === 'kanban' && fieldIn(t, cfg.groupFieldId)?.type !== 'single_select') return fail('view_group', 'Kanban braucht ein Einfachauswahl-Feld für die Spalten');
  if (['calendar', 'timeline', 'gantt'].includes(type) && !DATE_TYPES.includes(fieldIn(t, cfg.dateFieldId)?.type ?? '')) return fail('view_date', 'Bitte ein Datumsfeld wählen');
  if (cfg.endDateFieldId) {
    const e = fieldIn(t, cfg.endDateFieldId);
    if (!e || !['date', 'datetime'].includes(e.type)) return fail('view_end', 'Enddatum muss ein Datumsfeld sein');
    if (e.id === cfg.dateFieldId) return fail('view_end', 'Enddatum muss ein anderes Feld als der Beginn sein');
  }
  return ok(true);
}

export function addView(def: AppDefinition, tableId: string, input: NewView, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; viewId: string }> {
  const name = input.name.trim();
  if (!name) return fail('name_required', 'Bitte einen Namen angeben');
  const d = structuredClone(def);
  const t = tableOf(d, tableId);
  if (!t) return fail('table_missing', 'Tabelle nicht gefunden');
  const config: ViewConfig = {};
  if (input.type === 'kanban' && input.groupFieldId) config.groupFieldId = input.groupFieldId;
  if (['calendar', 'timeline', 'gantt'].includes(input.type)) {
    if (input.dateFieldId) config.dateFieldId = input.dateFieldId;
    if (input.endDateFieldId) config.endDateFieldId = input.endDateFieldId;
  }
  const c = checkConfig(t, input.type, config);
  if (!c.ok) return c;
  const v: ViewDef = { id: newId('viw', ctx.random), tableId, name, type: input.type, ...(Object.keys(config).length ? { config } : {}) };
  d.views = [...(d.views ?? []), v];
  return ok({ def: d, viewId: v.id });
}

export interface ViewPatch {
  name?: string;
  /** Sichtbare Felder in Reihenfolge (leer = Standard: erste Felder). */
  columns?: string[];
  sort?: { fieldId: string; dir: 'asc' | 'desc' }[];
  /** `null` entfernt den Filter. */
  filter?: Filter | null;
  groupFieldId?: string;
  dateFieldId?: string;
  endDateFieldId?: string | null;
}

export function updateView(def: AppDefinition, viewId: string, patch: ViewPatch): Result<AppDefinition> {
  const d = structuredClone(def);
  const v = d.views?.find((x) => x.id === viewId);
  const t = v && tableOf(d, v.tableId);
  if (!v || !t) return fail('view_missing', 'Ansicht nicht gefunden');
  if (patch.name !== undefined) {
    if (!patch.name.trim()) return fail('name_required', 'Bitte einen Namen angeben');
    v.name = patch.name.trim();
  }
  const cfg: ViewConfig = { ...(v.config ?? {}) };
  if (patch.columns !== undefined) {
    const ids = patch.columns.filter((id, i, a) => a.indexOf(id) === i && fieldIn(t, id));
    const widths = new Map((cfg.columns ?? []).map((c) => [c.fieldId, c.width] as const));
    if (ids.length) cfg.columns = ids.map((fieldId) => ({ fieldId, ...(widths.get(fieldId) ? { width: widths.get(fieldId)! } : {}) }));
    else delete cfg.columns;
  }
  if (patch.sort !== undefined) {
    const s = patch.sort.filter((x) => fieldIn(t, x.fieldId));
    if (s.length) cfg.sort = s;
    else delete cfg.sort;
  }
  if (patch.filter !== undefined) {
    if (patch.filter) cfg.filter = patch.filter;
    else delete cfg.filter;
  }
  if (patch.groupFieldId !== undefined) cfg.groupFieldId = patch.groupFieldId;
  if (patch.dateFieldId !== undefined) cfg.dateFieldId = patch.dateFieldId;
  if (patch.endDateFieldId !== undefined) {
    if (patch.endDateFieldId) cfg.endDateFieldId = patch.endDateFieldId;
    else delete cfg.endDateFieldId;
  }
  const c = checkConfig(t, v.type, cfg);
  if (!c.ok) return c;
  if (Object.keys(cfg).length) v.config = cfg;
  else delete v.config;
  return ok(d);
}

/** Entfernt eine Ansicht samt Navigationseinträgen. */
export function removeView(def: AppDefinition, viewId: string): Result<AppDefinition> {
  if (!def.views?.some((v) => v.id === viewId)) return fail('view_missing', 'Ansicht nicht gefunden');
  const d = structuredClone(def);
  d.views = d.views!.filter((v) => v.id !== viewId);
  if (d.navigation) d.navigation.items = d.navigation.items.filter((n) => !(n.target.type === 'view' && n.target.id === viewId));
  pruneHandoverRefs(d);
  return ok(d);
}

export function moveView(def: AppDefinition, viewId: string, delta: -1 | 1): Result<AppDefinition> {
  const d = structuredClone(def);
  const views = d.views ?? [];
  const i = views.findIndex((v) => v.id === viewId);
  if (i < 0) return fail('view_missing', 'Ansicht nicht gefunden');
  // Nur innerhalb derselben Tabelle tauschen
  let j = i + delta;
  while (j >= 0 && j < views.length && views[j]!.tableId !== views[i]!.tableId) j += delta;
  if (j < 0 || j >= views.length) return ok(def);
  [views[i], views[j]] = [views[j]!, views[i]!];
  return ok(d);
}

// ---------------- einfacher Filter-Baukasten ----------------

/** Eine Bedingung, wie sie der Filter-Baukasten im Studio bearbeitet. */
export interface Condition {
  fieldId: string;
  op: string;
  value?: unknown;
}

/** UND-Liste von Bedingungen → Filter (null bei leerer Liste). */
export function conditionsToFilter(conds: readonly Condition[]): Filter | null {
  const leaves = conds.map((c) => ({ op: c.op, field: c.fieldId, ...(c.value !== undefined ? { value: c.value } : {}) }) as Filter);
  return leaves.length === 0 ? null : leaves.length === 1 ? leaves[0]! : { op: 'and', args: leaves };
}

/** Filter → Bedingungen, falls er eine einfache UND-Liste ist; sonst `null` (bleibt im Studio unverändert). */
export function filterToConditions(f: Filter | undefined): Condition[] | null {
  if (!f) return [];
  const leaf = (x: Filter): Condition | null => ('field' in x ? { fieldId: x.field, op: x.op, ...(x.value !== undefined ? { value: x.value } : {}) } : null);
  if (f.op === 'and' && 'args' in f) {
    const out = f.args.map(leaf);
    return out.every((x): x is Condition => !!x) ? out : null;
  }
  const l = leaf(f);
  return l ? [l] : null;
}

/** Operatoren eines Feldes mit deutschen Bezeichnungen (für den Baukasten). */
export const OPERATOR_LABELS: Record<string, string> = {
  eq: 'ist',
  neq: 'ist nicht',
  lt: 'kleiner als',
  lte: 'bis',
  gt: 'größer als',
  gte: 'ab',
  contains: 'enthält',
  starts_with: 'beginnt mit',
  is_empty: 'ist leer',
  is_not_empty: 'ist nicht leer',
};
export function operatorsFor(f: FieldDef): string[] {
  return fieldOperators(fieldType(f.type), { type: f.type, options: f.options as never, validation: f.validation }).filter((op) => op in OPERATOR_LABELS);
}

// ---------------- Formularlayout ----------------

const isFormField = (def: AppDefinition, f: FieldDef) => {
  const m = fieldType(f.type);
  const inverse = (def.relations ?? []).some((r) => r.to.inverseFieldId === f.id);
  return !f.archived && !inverse && (f.type === 'formula' || (m.supported && !m.system));
};

/** Formular der Tabelle; legt bei Bedarf eines mit allen Feldern an (ein Abschnitt, zwei Spalten). */
export function ensureForm(def: AppDefinition, tableId: string, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; formId: string }> {
  const existing = def.forms?.find((f) => f.tableId === tableId);
  if (existing) return ok({ def, formId: existing.id });
  const d = structuredClone(def);
  const t = tableOf(d, tableId);
  if (!t) return fail('table_missing', 'Tabelle nicht gefunden');
  const form: FormDef = {
    id: newId('frm', ctx.random),
    tableId,
    name: `${t.name} bearbeiten`,
    layout: { mode: 'sections', sections: [{ id: newId('sec', ctx.random), title: t.name, columns: 2, items: t.fields.filter((f) => isFormField(d, f)).map((f) => ({ fieldId: f.id })) }] },
  };
  d.forms = [...(d.forms ?? []), form];
  return ok({ def: d, formId: form.id });
}

function formOf(d: AppDefinition, formId: string): FormDef | undefined {
  return d.forms?.find((f) => f.id === formId);
}

export function addSection(def: AppDefinition, formId: string, title: string, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; sectionId: string }> {
  const d = structuredClone(def);
  const form = formOf(d, formId);
  if (!form) return fail('form_missing', 'Formular nicht gefunden');
  const s: FormSection = { id: newId('sec', ctx.random), ...(title.trim() ? { title: title.trim() } : {}), columns: 2, items: [] };
  form.layout.sections.push(s);
  delete form.autoGenerated;
  return ok({ def: d, sectionId: s.id });
}

export function updateSection(def: AppDefinition, formId: string, sectionId: string, patch: { title?: string; columns?: number }): Result<AppDefinition> {
  const d = structuredClone(def);
  const s = formOf(d, formId)?.layout.sections.find((x) => x.id === sectionId);
  if (!s) return fail('section_missing', 'Abschnitt nicht gefunden');
  if (patch.title !== undefined) {
    if (patch.title.trim()) s.title = patch.title.trim();
    else delete s.title;
  }
  if (patch.columns !== undefined) {
    s.columns = Math.max(1, Math.min(4, Math.round(patch.columns)));
    for (const i of s.items) if (i.span && i.span > s.columns) i.span = s.columns;
  }
  return ok(d);
}

/** Entfernt einen Abschnitt; seine Felder wandern in den vorherigen (bzw. nächsten) Abschnitt. */
export function removeSection(def: AppDefinition, formId: string, sectionId: string): Result<AppDefinition> {
  const d = structuredClone(def);
  const form = formOf(d, formId);
  const secs = form?.layout.sections ?? [];
  const i = secs.findIndex((x) => x.id === sectionId);
  if (!form || i < 0) return fail('section_missing', 'Abschnitt nicht gefunden');
  if (secs.length === 1) return fail('last_section', 'Der letzte Abschnitt kann nicht entfernt werden');
  const target = secs[i - 1] ?? secs[i + 1]!;
  target.items.push(...secs[i]!.items);
  secs.splice(i, 1);
  return ok(d);
}

export function moveSection(def: AppDefinition, formId: string, sectionId: string, delta: -1 | 1): Result<AppDefinition> {
  const d = structuredClone(def);
  const secs = formOf(d, formId)?.layout.sections;
  const i = secs?.findIndex((x) => x.id === sectionId) ?? -1;
  if (!secs || i < 0) return fail('section_missing', 'Abschnitt nicht gefunden');
  const j = i + delta;
  if (j < 0 || j >= secs.length) return ok(def);
  [secs[i], secs[j]] = [secs[j]!, secs[i]!];
  return ok(d);
}

/** Verschiebt ein Feld an Position `index` in `sectionId` (auch neu ins Formular, falls es noch fehlte). */
export function placeFormField(def: AppDefinition, formId: string, fieldId: string, sectionId: string, index: number): Result<AppDefinition> {
  const d = structuredClone(def);
  const form = formOf(d, formId);
  const t = form && tableOf(d, form.tableId);
  const f = t?.fields.find((x) => x.id === fieldId);
  const target = form?.layout.sections.find((s) => s.id === sectionId);
  if (!form || !f || !target) return fail('form_missing', 'Formular, Feld oder Abschnitt nicht gefunden');
  if (!isFormField(d, f)) return fail('form_field', 'Dieses Feld kann nicht im Formular stehen');
  let item = { fieldId } as FormSection['items'][number];
  for (const s of form.layout.sections) {
    const k = s.items.findIndex((x) => x.fieldId === fieldId);
    if (k >= 0) {
      if (s === target && k < index) index--;
      item = s.items.splice(k, 1)[0]!;
    }
  }
  target.items.splice(Math.max(0, Math.min(index, target.items.length)), 0, item);
  return ok(d);
}

/** Nimmt ein Feld aus dem Formular (Pflichtfelder nicht). */
export function hideFormField(def: AppDefinition, formId: string, fieldId: string): Result<AppDefinition> {
  const d = structuredClone(def);
  const form = formOf(d, formId);
  const f = form && tableOf(d, form.tableId)?.fields.find((x) => x.id === fieldId);
  if (!form || !f) return fail('form_missing', 'Formular oder Feld nicht gefunden');
  if (f.required) return fail('required_in_form', 'Pflichtfelder müssen im Formular bleiben');
  for (const s of form.layout.sections) s.items = s.items.filter((i) => i.fieldId !== fieldId);
  return ok(d);
}

export function setFormItem(def: AppDefinition, formId: string, fieldId: string, patch: { span?: number; readOnly?: boolean; help?: string | null }): Result<AppDefinition> {
  const d = structuredClone(def);
  const form = formOf(d, formId);
  const sec = form?.layout.sections.find((s) => s.items.some((i) => i.fieldId === fieldId));
  const item = sec?.items.find((i) => i.fieldId === fieldId);
  if (!sec || !item) return fail('form_missing', 'Feld steht nicht im Formular');
  if (patch.span !== undefined) {
    const span = Math.max(1, Math.min(sec.columns ?? 1, Math.round(patch.span)));
    if (span > 1) item.span = span;
    else delete item.span;
  }
  if (patch.readOnly !== undefined) {
    if (patch.readOnly) item.readOnly = true;
    else delete item.readOnly;
  }
  if (patch.help !== undefined) {
    if (patch.help?.trim()) item.help = patch.help.trim();
    else delete item.help;
  }
  return ok(d);
}

/** Felder der Tabelle, die (noch) nicht im Formular stehen. */
export function fieldsNotInForm(def: AppDefinition, formId: string): FieldDef[] {
  const form = def.forms?.find((f) => f.id === formId);
  const t = form && tableOf(def, form.tableId);
  if (!form || !t) return [];
  const used = new Set(form.layout.sections.flatMap((s) => s.items.map((i) => i.fieldId)));
  return t.fields.filter((f) => isFormField(def, f) && !used.has(f.id));
}
