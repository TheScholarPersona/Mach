/**
 * Operationen auf Definitionsentwürfen für CUONG OS Studio. Alle Funktionen sind rein: Sie verändern die Eingabe nicht
 * und liefern einen neuen Entwurf oder einen Fehler. IDs werden neu erzeugt und nie wiederverwendet (ADR-0006);
 * Keys werden aus Bezeichnungen abgeleitet und bleiben beim Umbenennen unverändert (lesbare Views bleiben stabil).
 */
import { err, forgeError, keyFromLabel, newId, ok, type RandomSource, type Result } from '@forge/foundation';
import { conversionClass, fieldType, MVP_FIELD_TYPES, type Choice, type FieldType } from '@forge/field-types';
import { CSV_SEED, RELATION_CHANGES, type RelationChange, dashboardFieldIds, type AppDefinition, type FieldDef, type FieldOptions, type Filter, type TableDef } from '@forge/definition';
import { formulaUsages } from './formula.ts';
import { rollupUsages } from './rollup.ts';
import { pruneHandoverRefs } from './handovers.ts';

export * from './formula.ts';
export * from './rollup.ts';
export * from './views.ts';
export * from './dashboards.ts';
export * from './automations.ts';
export * from './handovers.ts';
export * from './ai-draft.ts';

export interface StudioContext {
  random?: RandomSource;
  nowIso?: () => string;
}

/** Feldtypen, die das Studio in 0.1 anbietet, mit deutschen Bezeichnungen und Gruppen. */
export const FIELD_TYPE_CATALOG: { type: FieldType; label: string; group: string }[] = [
  { type: 'text', label: 'Text', group: 'Text' },
  { type: 'long_text', label: 'Langtext', group: 'Text' },
  { type: 'email', label: 'E-Mail', group: 'Text' },
  { type: 'phone', label: 'Telefon', group: 'Text' },
  { type: 'url', label: 'Webadresse', group: 'Text' },
  { type: 'integer', label: 'Ganzzahl', group: 'Zahl' },
  { type: 'decimal', label: 'Dezimalzahl', group: 'Zahl' },
  { type: 'currency', label: 'Währung', group: 'Zahl' },
  { type: 'percent', label: 'Prozent', group: 'Zahl' },
  { type: 'date', label: 'Datum', group: 'Zeit' },
  { type: 'time', label: 'Uhrzeit', group: 'Zeit' },
  { type: 'datetime', label: 'Datum und Uhrzeit', group: 'Zeit' },
  { type: 'boolean', label: 'Ja / Nein', group: 'Auswahl' },
  { type: 'single_select', label: 'Einfachauswahl', group: 'Auswahl' },
  { type: 'multi_select', label: 'Mehrfachauswahl', group: 'Auswahl' },
  { type: 'reference', label: 'Verknüpfung', group: 'Beziehung' },
  { type: 'image', label: 'Bild', group: 'Datei' },
  { type: 'file', label: 'Datei', group: 'Datei' },
  { type: 'formula', label: 'Formel', group: 'Berechnet' },
  { type: 'rollup', label: 'Zusammenfassung', group: 'Berechnet' },
  { type: 'created_at', label: 'Erstellt am', group: 'System' },
  { type: 'updated_at', label: 'Geändert am', group: 'System' },
];
const OTHER_LABELS: Partial<Record<FieldType, string>> = {
  reference: 'Verknüpfung',
  formula: 'Formel',
  rollup: 'Zusammenfassung',
  autonumber: 'Laufende Nummer',
  address: 'Adresse',
  geo: 'Geokoordinaten',
  file: 'Datei',
  image: 'Bild',
};
export const typeLabel = (t: FieldType): string => FIELD_TYPE_CATALOG.find((c) => c.type === t)?.label ?? OTHER_LABELS[t] ?? t;

/** Kann ein Feld dieses Typs eindeutig sein? (entspricht der Validierung in @forge/definition) */
export function canBeUnique(type: FieldType): boolean {
  return !fieldType(type).system && !['long_text', 'multi_select', 'file', 'image', 'address', 'geo', 'formula', 'rollup'].includes(type);
}

const fail = (code: string, message: string): Result<never> => err(forgeError(`studio.${code}`, message));
const clone = (d: AppDefinition): AppDefinition => structuredClone(d);
const tableOf = (d: AppDefinition, tableId: string) => d.tables.find((t) => t.id === tableId);
const fieldOf = (t: TableDef, fieldId: string) => t.fields.find((f) => f.id === fieldId);

/** Standardoptionen je Typ (das Schema verlangt z. B. Skala und Währung). */
export function defaultOptions(type: FieldType): FieldOptions | undefined {
  switch (type) {
    case 'decimal':
      return { scale: 2 };
    case 'percent':
      return { scale: 2 };
    case 'currency':
      return { currency: 'EUR', scale: 2 };
    case 'single_select':
    case 'multi_select':
      return { choices: [] };
    default:
      return undefined;
  }
}

/** Neuer Entwurf aus der aktiven Revision: Revision +1. */
export function startDraft(active: AppDefinition, ctx: StudioContext = {}): AppDefinition {
  const d = clone(active);
  d.app.revision = active.app.revision + 1;
  if (ctx.nowIso) d.app.updatedAt = ctx.nowIso();
  return d;
}

/** Neue, leere App mit einer Tabelle „Einträge“ und dem Primärfeld „Titel“. */
export function newAppDefinition(name: string, takenKeys: ReadonlySet<string> = new Set(), ctx: StudioContext = {}): AppDefinition {
  const fieldId = newId('fld', ctx.random);
  const now = ctx.nowIso?.();
  return {
    format: 'forge.app',
    formatVersion: 1,
    app: { id: newId('app', ctx.random), key: keyFromLabel(name, takenKeys), name: name.trim() || 'Neue App', revision: 1, ...(now ? { createdAt: now, updatedAt: now } : {}) },
    tables: [{ id: newId('tbl', ctx.random), key: 'eintraege', name: 'Einträge', primaryFieldId: fieldId, fields: [{ id: fieldId, key: 'titel', label: 'Titel', type: 'text', required: true, createdInRevision: 1 }] }],
  };
}

export function addTable(def: AppDefinition, name: string, ctx: StudioContext = {}): Result<{ def: AppDefinition; tableId: string }> {
  const label = name.trim();
  if (!label) return fail('name_required', 'Bitte einen Namen angeben');
  const d = clone(def);
  const tableId = newId('tbl', ctx.random);
  const fieldId = newId('fld', ctx.random);
  d.tables.push({
    id: tableId,
    key: keyFromLabel(label, new Set(d.tables.map((t) => t.key))),
    name: label,
    primaryFieldId: fieldId,
    fields: [{ id: fieldId, key: 'name', label: 'Name', type: 'text', required: true, createdInRevision: d.app.revision }],
  });
  return ok({ def: d, tableId });
}

export function renameTable(def: AppDefinition, tableId: string, name: string): Result<AppDefinition> {
  const label = name.trim();
  if (!label) return fail('name_required', 'Bitte einen Namen angeben');
  const d = clone(def);
  const t = tableOf(d, tableId);
  if (!t) return fail('table_missing', 'Tabelle nicht gefunden');
  t.name = label;
  return ok(d);
}

export function setTableArchived(def: AppDefinition, tableId: string, archived: boolean): Result<AppDefinition> {
  const d = clone(def);
  const t = tableOf(d, tableId);
  if (!t) return fail('table_missing', 'Tabelle nicht gefunden');
  if (archived && d.tables.filter((x) => !x.archived).length <= 1) return fail('last_table', 'Die letzte aktive Tabelle kann nicht archiviert werden');
  if (archived && (d.relations ?? []).some((r) => r.to.tableId === tableId || r.from.tableId === tableId)) return fail('table_related', 'Bitte zuerst die betroffenen Beziehungen unter „Beziehungen“ lösen');
  t.archived = archived;
  return ok(d);
}

/** Entfernt eine (archivierte) Tabelle und alle Verweise darauf in Ansichten, Formularen und Navigation. */
export function removeTable(def: AppDefinition, tableId: string): Result<AppDefinition> {
  const d = clone(def);
  const t = tableOf(d, tableId);
  if (!t) return fail('table_missing', 'Tabelle nicht gefunden');
  if (!t.archived) return fail('archive_first', 'Tabelle zuerst archivieren und veröffentlichen');
  const dash = (d.dashboards ?? []).filter((x) => x.widgets.some((w) => w.source.tableId === tableId));
  if (dash.length) return fail('dashboard_in_use', `Wird noch im Dashboard „${dash.map((x) => x.name).join('“, „')}“ verwendet`);
  d.tables = d.tables.filter((x) => x.id !== tableId);
  const removedViews = new Set((d.views ?? []).filter((v) => v.tableId === tableId).map((v) => v.id));
  const removedForms = new Set((d.forms ?? []).filter((f) => f.tableId === tableId).map((f) => f.id));
  if (d.views) d.views = d.views.filter((v) => !removedViews.has(v.id));
  if (d.forms) d.forms = d.forms.filter((f) => !removedForms.has(f.id));
  if (d.navigation) d.navigation.items = d.navigation.items.filter((n) => !removedViews.has(n.target.id) && !removedForms.has(n.target.id));
  pruneHandoverRefs(d);
  return ok(d);
}

export interface NewField {
  label: string;
  type: FieldType;
  required?: boolean;
  unique?: boolean;
  options?: FieldOptions;
  description?: string;
}

export function addField(def: AppDefinition, tableId: string, input: NewField, ctx: StudioContext = {}): Result<{ def: AppDefinition; fieldId: string }> {
  const label = input.label.trim();
  if (!label) return fail('name_required', 'Bitte eine Bezeichnung angeben');
  if (!MVP_FIELD_TYPES.includes(input.type)) return fail('type_unsupported', `Feldtyp ${input.type} wird noch nicht unterstützt`);
  if (input.type === 'reference') return fail('use_reference', 'Verknüpfungen bitte über addReferenceField anlegen (Zieltabelle erforderlich)');
  if (input.type === 'formula') return fail('use_formula', 'Formeln bitte über addFormulaField anlegen (Ausdruck erforderlich)');
  if (input.type === 'rollup') return fail('use_rollup', 'Zusammenfassungen bitte über addRollupField anlegen (Verknüpfung erforderlich)');
  const d = clone(def);
  const t = tableOf(d, tableId);
  if (!t) return fail('table_missing', 'Tabelle nicht gefunden');
  const system = fieldType(input.type).system;
  const options = input.options ?? defaultOptions(input.type);
  const f: FieldDef = {
    id: newId('fld', ctx.random),
    key: keyFromLabel(label, new Set(t.fields.map((x) => x.key))),
    label,
    type: input.type,
    ...(input.required && !system ? { required: true } : {}),
    ...(input.unique && canBeUnique(input.type) ? { unique: true } : {}),
    ...(options ? { options: withChoiceIds(options, ctx) } : {}),
    ...(input.description ? { description: input.description } : {}),
    createdInRevision: d.app.revision,
  };
  t.fields.push(f);
  appendToForms(d, tableId, f.id);
  return ok({ def: d, fieldId: f.id });
}

/** Neue Felder erscheinen auch in vorhandenen Formularen (am Ende des letzten Abschnitts). */
function appendToForms(d: AppDefinition, tableId: string, fieldId: string): void {
  for (const form of d.forms ?? []) {
    if (form.tableId !== tableId) continue;
    const last = form.layout.sections[form.layout.sections.length - 1];
    if (last) last.items.push({ fieldId });
  }
}

function withChoiceIds(options: FieldOptions, ctx: StudioContext): FieldOptions {
  if (!options.choices) return options;
  return { ...options, choices: options.choices.map((c) => ({ ...c, id: c.id || newId('opt', ctx.random) })) };
}

export interface FieldPatch {
  label?: string;
  required?: boolean;
  unique?: boolean;
  description?: string | null;
  /** Nur Anzeige-/Formatoptionen; Skala und Währung ändern = Typänderung (changeFieldType). */
  options?: Pick<FieldOptions, 'format' | 'display'>;
}

export function updateField(def: AppDefinition, tableId: string, fieldId: string, patch: FieldPatch): Result<AppDefinition> {
  const d = clone(def);
  const t = tableOf(d, tableId);
  const f = t && fieldOf(t, fieldId);
  if (!t || !f) return fail('field_missing', 'Feld nicht gefunden');
  if (patch.label !== undefined) {
    if (!patch.label.trim()) return fail('name_required', 'Bitte eine Bezeichnung angeben');
    f.label = patch.label.trim();
  }
  // Rückwärtsfelder einer Verknüpfung werden abgefragt, nicht gespeichert: keine Pflicht/Eindeutigkeit.
  const system = fieldType(f.type).system || isInverseField(d, f.id);
  if (patch.required !== undefined) {
    setFlag(f, 'required', patch.required && !system);
    // Beziehung mit „Leeren“ verträgt kein Pflichtfeld → auf „Blockieren“ umstellen.
    if (f.required) for (const r of d.relations ?? []) if (r.from.fieldId === f.id && r.onDelete === 'set_null') r.onDelete = 'restrict';
  }
  if (patch.unique !== undefined) setFlag(f, 'unique', patch.unique && canBeUnique(f.type) && !f.archived && !system);
  if (patch.description !== undefined) {
    if (patch.description) f.description = patch.description;
    else delete f.description;
  }
  if (patch.options) f.options = { ...(f.options ?? {}), ...patch.options };
  return ok(d);
}

/** Ist das Feld die Rückwärtsseite einer Verknüpfung? */
export function isInverseField(def: AppDefinition, fieldId: string): boolean {
  return (def.relations ?? []).some((r) => r.to.inverseFieldId === fieldId);
}

function setFlag(f: FieldDef, k: 'required' | 'unique', v: boolean): void {
  if (v) f[k] = true;
  else delete f[k];
}

/** Ändert Typ oder speicherrelevante Optionen (Skala, Währung). Nur erlaubte Umwandlungen; Standardwert und Regeln werden zurückgesetzt. */
export function changeFieldType(def: AppDefinition, tableId: string, fieldId: string, type: FieldType, options?: FieldOptions, ctx: StudioContext = {}): Result<AppDefinition> {
  const d = clone(def);
  const t = tableOf(d, tableId);
  const f = t && fieldOf(t, fieldId);
  if (!t || !f) return fail('field_missing', 'Feld nicht gefunden');
  if (f.id === t.primaryFieldId && !['text', 'integer', 'decimal', 'currency', 'date', 'datetime', 'email', 'phone', 'url', 'single_select'].includes(type)) {
    return fail('primary_type', 'Dieser Typ eignet sich nicht als Primärfeld');
  }
  if (f.type !== type && conversionClass(f.type, type) === null) return fail('conversion_forbidden', `Umwandlung ${typeLabel(f.type)} → ${typeLabel(type)} ist nicht möglich – bitte ein neues Feld anlegen`);
  const next = options ?? (f.type === type ? f.options : defaultOptions(type));
  // Bei Auswahl → Auswahl die Optionen behalten (IDs bleiben, Werte bleiben gültig).
  const keepChoices = (f.type === 'single_select' || f.type === 'multi_select') && (type === 'single_select' || type === 'multi_select') ? f.options?.choices : undefined;
  f.type = type;
  if (next || keepChoices) f.options = withChoiceIds({ ...(next ?? {}), ...(keepChoices ? { choices: keepChoices } : {}) }, ctx);
  else delete f.options;
  delete f.default;
  delete f.validation;
  if (fieldType(type).system) {
    delete f.required;
    delete f.unique;
  }
  if (!canBeUnique(type)) delete f.unique;
  return ok(d);
}

/**
 * Setzt die Auswahloptionen. Bestehende Optionen werden über ihre ID erkannt (Bezeichnung änderbar, Werte bleiben);
 * neue erhalten eine ID; nicht mehr aufgeführte werden ARCHIVIERT statt entfernt (Werte bleiben gültig).
 */
/** Grenzen eines Datei-/Bildfelds (Stufe F1b). Ändert keine gespeicherten Werte – gilt für künftige Eingaben. */
export function setFileLimits(def: AppDefinition, tableId: string, fieldId: string, limits: { maxFiles?: number; maxSizeMB?: number }): Result<AppDefinition> {
  const d = clone(def);
  const t = tableOf(d, tableId);
  const f = t && fieldOf(t, fieldId);
  if (!t || !f || (f.type !== 'file' && f.type !== 'image')) return fail('field_missing', 'Datei- oder Bildfeld nicht gefunden');
  const o: FieldOptions = { ...(f.options ?? {}) };
  if (limits.maxFiles !== undefined) {
    if (!Number.isInteger(limits.maxFiles) || limits.maxFiles < 1 || limits.maxFiles > 50) return fail('file_limits', 'Anzahl: 1 bis 50 Dateien');
    o.maxFiles = limits.maxFiles;
  }
  if (limits.maxSizeMB !== undefined) {
    if (!(limits.maxSizeMB > 0 && limits.maxSizeMB <= 100)) return fail('file_limits', 'Größe: bis 100 MB je Datei');
    o.maxSizeMB = limits.maxSizeMB;
  }
  f.options = o;
  return ok(d);
}

export function setChoices(def: AppDefinition, tableId: string, fieldId: string, choices: { id?: string; label: string; color?: string }[], ctx: StudioContext = {}): Result<AppDefinition> {
  const d = clone(def);
  const t = tableOf(d, tableId);
  const f = t && fieldOf(t, fieldId);
  if (!t || !f) return fail('field_missing', 'Feld nicht gefunden');
  if (f.type !== 'single_select' && f.type !== 'multi_select') return fail('not_select', 'Kein Auswahlfeld');
  const labels = choices.map((c) => c.label.trim().toLowerCase());
  if (labels.some((l) => !l)) return fail('choice_empty', 'Auswahloptionen brauchen eine Bezeichnung');
  if (new Set(labels).size !== labels.length) return fail('choice_duplicate', 'Auswahloptionen müssen unterschiedlich heißen');
  const old = f.options?.choices ?? [];
  const next: Choice[] = choices.map((c) => ({ id: c.id || newId('opt', ctx.random), label: c.label.trim(), ...(c.color ? { color: c.color } : {}) }));
  const kept = new Set(next.map((c) => c.id));
  for (const o of old) if (!kept.has(o.id)) next.push({ ...o, archived: true });
  f.options = { ...(f.options ?? {}), choices: next };
  return ok(d);
}

export function setFieldArchived(def: AppDefinition, tableId: string, fieldId: string, archived: boolean): Result<AppDefinition> {
  const d = clone(def);
  const t = tableOf(d, tableId);
  const f = t && fieldOf(t, fieldId);
  if (!t || !f) return fail('field_missing', 'Feld nicht gefunden');
  if (archived && f.id === t.primaryFieldId) return fail('primary', 'Das Primärfeld kann nicht archiviert werden');
  if (archived && f.type === 'reference') return fail('reference', 'Verknüpfungen werden über „Beziehungen → Beziehung lösen“ entfernt, nicht archiviert');
  if (archived) {
    f.archived = true;
    delete f.unique;
  } else delete f.archived;
  return ok(d);
}

/** Entfernt ein archiviertes Feld samt Verweisen (Ansichten, Formulare, Indizes, Filter). Daten werden erst beim Veröffentlichen gelöscht. */
export function removeField(def: AppDefinition, tableId: string, fieldId: string, keepDisplay = false): Result<AppDefinition> {
  const d = clone(def);
  const t = tableOf(d, tableId);
  const f = t && fieldOf(t, fieldId);
  if (!t || !f) return fail('field_missing', 'Feld nicht gefunden');
  if (!f.archived) return fail('archive_first', 'Feld zuerst archivieren und veröffentlichen');
  const users = formulaUsages(d, fieldId);
  if (users.length) return fail('formula_in_use', `Wird noch in der Formel „${users.map((u) => u.label).join('“, „')}“ verwendet`);
  const rollups = rollupUsages(d, fieldId);
  if (rollups.length) return fail('rollup_in_use', `Wird noch in der Zusammenfassung „${rollups.map((u) => u.label).join('“, „')}“ verwendet`);
  const dash = (d.dashboards ?? []).filter((x) => dashboardFieldIds(x).has(fieldId));
  if (dash.length) return fail('dashboard_in_use', `Wird noch im Dashboard „${dash.map((x) => x.name).join('“, „')}“ verwendet`);
  t.fields = t.fields.filter((x) => x.id !== fieldId);
  if (t.indexes) t.indexes = t.indexes.filter((i) => !i.fieldIds.includes(fieldId));
  for (const v of d.views ?? []) {
    if (v.tableId !== tableId || !v.config) continue;
    const c = v.config;
    if (!keepDisplay && c.columns) c.columns = c.columns.filter((x) => x.fieldId !== fieldId);
    if (!keepDisplay && c.sort) c.sort = c.sort.filter((x) => x.fieldId !== fieldId);
    if (!keepDisplay && c.groupBy) c.groupBy = c.groupBy.filter((x) => x !== fieldId);
    if (c.filter) {
      const f2 = pruneFilter(c.filter, fieldId);
      if (f2) c.filter = f2;
      else delete c.filter;
    }
    for (const k of ['groupFieldId', 'dateFieldId', 'endDateFieldId', 'imageFieldId'] as const) if (!keepDisplay && c[k] === fieldId) delete c[k];
  }
  // Kanban ohne Spaltenfeld wäre ungültig → solche Ansichten entfernen.
  if (d.views) d.views = d.views.filter((v) => !(v.tableId === tableId && v.type === 'kanban' && !v.config?.groupFieldId));
  for (const form of d.forms ?? []) {
    if (form.tableId !== tableId) continue;
    for (const s of form.layout.sections) {
      s.items = s.items.filter((i) => keepDisplay || i.fieldId !== fieldId).map((i) => (i.visibleIf ? { ...i, visibleIf: pruneFilter(i.visibleIf, fieldId) ?? undefined } : i));
      if (s.visibleIf) s.visibleIf = pruneFilter(s.visibleIf, fieldId) ?? undefined;
      for (const i of s.items) if (i.visibleIf === undefined) delete i.visibleIf;
      if (s.visibleIf === undefined) delete s.visibleIf;
    }
  }
  if (d.navigation) {
    const viewIds = new Set((d.views ?? []).map((v) => v.id));
    const formIds = new Set((d.forms ?? []).map((f) => f.id));
    d.navigation.items = d.navigation.items.filter((n) => (n.target.type === 'view' ? viewIds.has(n.target.id) : n.target.type === 'form' ? formIds.has(n.target.id) : true));
  }
  pruneHandoverRefs(d);
  return ok(d);
}

/** Entfernt Bedingungen auf ein Feld aus einem Filter; liefert null, wenn nichts übrig bleibt. */
export function pruneFilter(f: Filter, fieldId: string): Filter | null {
  if (f.op === 'and' || f.op === 'or') {
    const args = (f as { args: Filter[] }).args.map((a) => pruneFilter(a, fieldId)).filter((a): a is Filter => a !== null);
    return args.length ? ({ op: f.op, args } as Filter) : null;
  }
  if (f.op === 'not') {
    const inner = pruneFilter((f as { arg: Filter }).arg, fieldId);
    return inner ? ({ op: 'not', arg: inner } as Filter) : null;
  }
  return (f as { field: string }).field === fieldId ? null : f;
}

/** Verschiebt ein Feld in der Feldreihenfolge (beeinflusst automatisch erzeugte Formulare und Spalten). */
export function moveField(def: AppDefinition, tableId: string, fieldId: string, delta: -1 | 1): Result<AppDefinition> {
  const d = clone(def);
  const t = tableOf(d, tableId);
  if (!t) return fail('table_missing', 'Tabelle nicht gefunden');
  const i = t.fields.findIndex((f) => f.id === fieldId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= t.fields.length) return ok(d);
  [t.fields[i], t.fields[j]] = [t.fields[j]!, t.fields[i]!];
  return ok(d);
}

export function renameApp(def: AppDefinition, name: string): Result<AppDefinition> {
  if (!name.trim()) return fail('name_required', 'Bitte einen Namen angeben');
  const d = clone(def);
  d.app.name = name.trim();
  return ok(d);
}

export interface NewReference {
  label: string;
  targetTableId: string;
  required?: boolean;
  /** Bezeichnung des Rückwärtsfelds in der Zieltabelle; null = kein Rückwärtsfeld. */
  inverseLabel?: string | null;
  onDelete?: 'restrict' | 'set_null' | 'cascade';
  /** n:m (ADR-0057): mehrere Einträge der Zieltabelle je Eintrag. */
  multiple?: boolean;
}

/**
 * Legt eine Verknüpfung n:1 (oder mit `multiple` n:m) an: Referenzfeld in `tableId`, Beziehung, optional Rückwärtsfeld in der Zieltabelle.
 * „Leeren“ (set_null) ist bei Pflichtfeldern nicht möglich und wird dann auf „restrict“ gesetzt.
 */
export function addReferenceField(def: AppDefinition, tableId: string, input: NewReference, ctx: StudioContext = {}): Result<{ def: AppDefinition; fieldId: string; relationId: string }> {
  const label = input.label.trim();
  if (!label) return fail('name_required', 'Bitte eine Bezeichnung angeben');
  const d = clone(def);
  const t = tableOf(d, tableId);
  const target = tableOf(d, input.targetTableId);
  if (!t || !target) return fail('table_missing', 'Tabelle nicht gefunden');
  if (t.archived) return fail('source_archived', 'Die Quelltabelle ist archiviert');
  if (target.archived) return fail('target_archived', 'Die Zieltabelle ist archiviert');
  const relationId = newId('rel', ctx.random);
  const fieldId = newId('fld', ctx.random);
  const onDelete = input.onDelete === 'set_null' && input.required ? 'restrict' : (input.onDelete ?? 'restrict');
  t.fields.push({
    id: fieldId,
    key: keyFromLabel(label, new Set(t.fields.map((x) => x.key))),
    label,
    type: 'reference',
    ...(input.required ? { required: true } : {}),
    // n:m (ADR-0057): Liste von Einträgen
    options: { relationId, ...(input.multiple ? { multiple: true } : {}) },
    createdInRevision: d.app.revision,
  });
  let inverseFieldId: string | undefined;
  const invLabel = input.inverseLabel?.trim();
  if (invLabel) {
    inverseFieldId = newId('fld', ctx.random);
    // Bei Selbstbezug liegt das Rückwärtsfeld in derselben Tabelle → Keys gemeinsam prüfen.
    target.fields.push({
      id: inverseFieldId,
      key: keyFromLabel(invLabel, new Set(target.fields.map((x) => x.key))),
      label: invLabel,
      type: 'reference',
      options: { relationId },
      createdInRevision: d.app.revision,
    });
  }
  (d.relations ??= []).push({
    id: relationId,
    kind: input.multiple ? 'many_to_many' : 'many_to_one',
    from: { tableId, fieldId },
    to: { tableId: target.id, ...(inverseFieldId ? { inverseFieldId } : {}) },
    onDelete,
  });
  appendToForms(d, tableId, fieldId);
  return ok({ def: d, fieldId, relationId });
}

/** Ändert die Löschregel einer Beziehung (reine Definition, keine Datenänderung). */
export function setRelationOnDelete(def: AppDefinition, relationId: string, onDelete: 'restrict' | 'set_null' | 'cascade'): Result<AppDefinition> {
  const d = clone(def);
  const r = (d.relations ?? []).find((x) => x.id === relationId);
  if (!r) return fail('relation_missing', 'Beziehung nicht gefunden');
  const from = tableOf(d, r.from.tableId)?.fields.find((f) => f.id === r.from.fieldId);
  if (onDelete === 'set_null' && from?.required) return fail('set_null_required', '„Leeren“ ist bei einem Pflichtfeld nicht möglich');
  r.onDelete = onDelete;
  return ok(d);
}

/** Beziehungsenden aus dem Entwurf entfernen. Abhängigkeiten wie bei der Feldentfernung prüfen. */
export function changeRelation(def: AppDefinition, change: RelationChange, published = true): Result<AppDefinition> {
  let next = clone(def);
  const relation = next.relations?.find((r) => r.id === change.relationId);
  if (!relation) return fail('relation_missing', 'Beziehung nicht gefunden.');
  const source = tableOf(next, relation.from.tableId)!;
  const oldTarget = tableOf(next, relation.to.tableId)!;
  const owner = source.fields.find((f) => f.id === relation.from.fieldId)!;
  const inverse = oldTarget.fields.find((f) => f.id === relation.to.inverseFieldId);
  const target = change.target ? tableOf(next, change.target) : undefined;
  if (change.target && (!target || target.archived || target.id === oldTarget.id))
    return fail('target', 'Bitte eine andere aktive Zieltabelle wählen.');
  const pending = (next[RELATION_CHANGES] ?? []) as RelationChange[];
  if (pending.some((x) => x.relationId === relation.id))
    return fail('pending', 'Diese Änderung ist bereits im Entwurf. Bitte veröffentlichen oder den Entwurf verwerfen.');
  for (const [table, field] of [
    [source, owner],
    [oldTarget, inverse],
  ] as const) {
    if (!field) continue;
    if (field.id === table.primaryFieldId) return fail('primary', 'Das Primärfeld wird von dieser Beziehung verwendet.');
    const used = (next.automations ?? []).find((a) => JSON.stringify(a).includes(JSON.stringify(field.id)));
    if (used) return fail('automation', 'Bitte zuerst die Automation „' + used.name + '“ anpassen.');
    const formula = next.tables
      .flatMap((t) => t.fields)
      .find((f) => f.type === 'formula' && JSON.stringify(f.options).includes(JSON.stringify(relation.id)));
    if (formula) return fail('formula', 'Bitte zuerst die Formel „' + formula.label + '“ anpassen.');
    const rollup = rollupUsages(next, relation.id)[0];
    if (rollup) return fail('rollup', 'Bitte zuerst die Zusammenfassung „' + rollup.label + '“ anpassen.');
    tableOf(next, table.id)!.fields.find((f) => f.id === field.id)!.archived = true;
    const result = removeField(next, table.id, field.id, !!target && field.id === owner.id);
    if (!result.ok) return result;
    next = result.value;
  }
  const updated = next.relations!.find((r) => r.id === relation.id)!;
  if (!target) next.relations = next.relations!.filter((r) => r.id !== relation.id);
  else {
    const restored = structuredClone(def.tables.find((t) => t.id === source.id)!.fields.find((f) => f.id === owner.id)!);
    tableOf(next, source.id)!.fields.splice(
      source.fields.findIndex((f) => f.id === owner.id),
      0,
      restored,
    );
    updated.to = { tableId: target.id };
    if (inverse) {
      const t = tableOf(next, target.id)!;
      const field = { ...inverse, id: newId('fld'), key: keyFromLabel(inverse.label, new Set(t.fields.map((f) => f.key))) };
      delete field.archived;
      t.fields.push(field);
      updated.to.inverseFieldId = field.id;
    }
  }
  if (published) next[RELATION_CHANGES] = [...pending, change];
  return ok(next);
}

export function tableFromCsv(
  def: AppDefinition,
  name: string,
  headers: string[],
  rows: string[][],
): Result<{ def: AppDefinition; tableId: string }> {
  if (name.trim().length > 200) return fail('table_name', 'Der Tabellenname darf höchstens 200 Zeichen lang sein.');
  if (def.tables.some((t) => t.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase()))
    return fail('duplicate_table', 'Bitte einen neuen Tabellennamen wählen.');
  if (
    !headers.length ||
    headers.some((h) => !h.trim() || h.length > 200) ||
    new Set(headers.map((h) => h.trim().toLocaleLowerCase('de'))).size !== headers.length ||
    rows.some((r) => r.length !== headers.length)
  )
    return fail('csv_shape', 'Kopfzeile und Spaltenanzahl prüfen.');
  const result = addTable(def, name);
  if (!result.ok) return result;
  const table = result.value.def.tables.at(-1)!;
  const keys = new Set<string>(['id']);
  table.fields = headers.map((label, i) => {
    const key = keyFromLabel(label, keys);
    keys.add(key);
    return { id: i ? newId('fld') : table.primaryFieldId, key, label, type: 'text' };
  });
  table[CSV_SEED] = { fields: table.fields.map((f) => f.id), rows };
  return result;
}
