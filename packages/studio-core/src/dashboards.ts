/**
 * Dashboards im Studio (Stufe D4). Rein: liefern einen neuen Entwurf oder einen Fehler.
 * Widgets werden mit denselben Regeln geprüft wie in der Definition und der Data Engine (widgetProblems).
 */
import { err, forgeError, newId, ok, type RandomSource, type Result } from '@forge/foundation';
import { fieldType } from '@forge/field-types';
import { CHOICE_FILTER_TYPES, DATE_GROUP_TYPES, GROUP_FIELD_TYPES, MEASURE_FIELD_TYPES, filterProblems, widgetProblems, type AppDefinition, type DashboardDef, type DashboardFilterDef, type FieldDef, type PeriodPreset, type TableDef, type WidgetDef, type WidgetProblem } from '@forge/definition';

const fail = (code: string, message: string): Result<never> => err(forgeError(`studio.${code}`, message));

export const WIDGET_TYPE_LABELS: Record<WidgetDef['type'], string> = { kpi: 'Kennzahl', bar: 'Balken', donut: 'Anteile', line: 'Verlauf (Linie)', table: 'Tabelle' };
export const MEASURE_LABELS: Record<WidgetDef['measure']['fn'], string> = { count: 'Anzahl', sum: 'Summe', avg: 'Durchschnitt', min: 'Minimum', max: 'Maximum' };
export const BUCKET_LABELS: Record<NonNullable<NonNullable<WidgetDef['groupBy']>['bucket']>, string> = { day: 'Tag', week: 'Woche', month: 'Monat', quarter: 'Quartal', year: 'Jahr' };

/** Felder, die als Kennzahl (Summe usw.) bzw. als Gruppierung angeboten werden. */
export const measureFieldsOf = (t: TableDef): FieldDef[] => t.fields.filter((f) => !f.archived && MEASURE_FIELD_TYPES.includes(f.type));
export function groupFieldsForWidget(def: AppDefinition, t: TableDef): FieldDef[] {
  const inverse = new Set((def.relations ?? []).map((r) => r.to.inverseFieldId).filter(Boolean));
  return t.fields.filter((f) => !f.archived && GROUP_FIELD_TYPES.includes(f.type) && !inverse.has(f.id) && fieldType(f.type).supported);
}
export const isDateField = (f: FieldDef | undefined): boolean => !!f && DATE_GROUP_TYPES.includes(f.type);

/** Probleme eines Widgets im Kontext eines Entwurfs (für die Live-Prüfung im Dialog). */
export function checkWidget(def: AppDefinition, w: Omit<WidgetDef, 'id'>): WidgetProblem[] {
  const t = def.tables.find((x) => x.id === w.source.tableId);
  if (!t) return [{ code: 'widget.table', at: '/source/tableId', message: 'Bitte eine Tabelle wählen' }];
  const field = (id?: string) => (id ? t.fields.find((f) => f.id === id) : undefined);
  const out: WidgetProblem[] = [];
  if (!w.title.trim()) out.push({ code: 'widget.title', at: '/title', message: 'Bitte einen Titel angeben' });
  if (w.measure.fieldId && !field(w.measure.fieldId)) out.push({ code: 'widget.field', at: '/measure/fieldId', message: 'Feld nicht gefunden' });
  if (w.groupBy && !field(w.groupBy.fieldId)) out.push({ code: 'widget.field', at: '/groupBy/fieldId', message: 'Feld nicht gefunden' });
  out.push(...widgetProblems({ ...w, id: 'wdg_pruefung000' }, field(w.measure.fieldId), field(w.groupBy?.fieldId), def.relations ?? []));
  return out;
}

/** Bereinigt eine Widget-Eingabe (z. B. keine Gruppierung bei Kennzahl, kein Zeitraster bei Nicht-Datum). */
function normalize(def: AppDefinition, w: Omit<WidgetDef, 'id'>): Omit<WidgetDef, 'id'> {
  const t = def.tables.find((x) => x.id === w.source.tableId);
  const g = w.groupBy && t?.fields.find((f) => f.id === w.groupBy!.fieldId);
  const out: Omit<WidgetDef, 'id'> = { type: w.type, title: w.title.trim(), source: { tableId: w.source.tableId, ...(w.source.filter ? { filter: w.source.filter } : {}) }, measure: { fn: w.measure.fn, ...(w.measure.fieldId ? { fieldId: w.measure.fieldId } : {}) } };
  if (w.width && w.width > 1) out.width = Math.min(4, Math.round(w.width));
  if (w.type !== 'kpi' && w.groupBy) {
    out.groupBy = { fieldId: w.groupBy.fieldId, ...(isDateField(g) ? { bucket: w.groupBy.bucket ?? 'month' } : {}) };
    if (w.sort && w.sort !== 'value_desc') out.sort = w.sort;
    if (w.limit && w.limit !== 12) out.limit = Math.max(1, Math.min(100, Math.round(w.limit)));
  }
  return out;
}

export function addDashboard(def: AppDefinition, name: string, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; dashboardId: string }> {
  if (!name.trim()) return fail('name_required', 'Bitte einen Namen angeben');
  const d = structuredClone(def);
  const dash: DashboardDef = { id: newId('dsh', ctx.random), name: name.trim(), widgets: [] };
  d.dashboards = [...(d.dashboards ?? []), dash];
  return ok({ def: d, dashboardId: dash.id });
}

const dashOf = (d: AppDefinition, id: string) => d.dashboards?.find((x) => x.id === id);

export function updateDashboard(def: AppDefinition, dashboardId: string, patch: { name?: string; description?: string | null }): Result<AppDefinition> {
  const d = structuredClone(def);
  const dash = dashOf(d, dashboardId);
  if (!dash) return fail('dashboard_missing', 'Dashboard nicht gefunden');
  if (patch.name !== undefined) {
    if (!patch.name.trim()) return fail('name_required', 'Bitte einen Namen angeben');
    dash.name = patch.name.trim();
  }
  if (patch.description !== undefined) {
    if (patch.description?.trim()) dash.description = patch.description.trim();
    else delete dash.description;
  }
  return ok(d);
}

/** Entfernt ein Dashboard samt Navigationseinträgen. Daten sind nicht betroffen. */
export function removeDashboard(def: AppDefinition, dashboardId: string): Result<AppDefinition> {
  if (!dashOf(def, dashboardId)) return fail('dashboard_missing', 'Dashboard nicht gefunden');
  const d = structuredClone(def);
  d.dashboards = d.dashboards!.filter((x) => x.id !== dashboardId);
  if (d.navigation) d.navigation.items = d.navigation.items.filter((n) => !(n.target.type === 'dashboard' && n.target.id === dashboardId));
  return ok(d);
}

export function addWidget(def: AppDefinition, dashboardId: string, input: Omit<WidgetDef, 'id'>, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; widgetId: string }> {
  const d = structuredClone(def);
  const dash = dashOf(d, dashboardId);
  if (!dash) return fail('dashboard_missing', 'Dashboard nicht gefunden');
  if (dash.widgets.length >= 48) return fail('widget_limit', 'Höchstens 48 Widgets je Dashboard');
  const w = normalize(d, input);
  const p = checkWidget(d, w);
  if (p.length) return fail('widget_invalid', p[0]!.message);
  const widget: WidgetDef = { id: newId('wdg', ctx.random), ...w };
  dash.widgets.push(widget);
  return ok({ def: d, widgetId: widget.id });
}

export function updateWidget(def: AppDefinition, dashboardId: string, widgetId: string, input: Omit<WidgetDef, 'id'>): Result<AppDefinition> {
  const d = structuredClone(def);
  const dash = dashOf(d, dashboardId);
  const i = dash?.widgets.findIndex((x) => x.id === widgetId) ?? -1;
  if (!dash || i < 0) return fail('widget_missing', 'Widget nicht gefunden');
  const w = normalize(d, input);
  const p = checkWidget(d, w);
  if (p.length) return fail('widget_invalid', p[0]!.message);
  dash.widgets[i] = { id: widgetId, ...w };
  return ok(d);
}

export function removeWidget(def: AppDefinition, dashboardId: string, widgetId: string): Result<AppDefinition> {
  const d = structuredClone(def);
  const dash = dashOf(d, dashboardId);
  if (!dash || !dash.widgets.some((w) => w.id === widgetId)) return fail('widget_missing', 'Widget nicht gefunden');
  dash.widgets = dash.widgets.filter((w) => w.id !== widgetId);
  return ok(d);
}

export function moveWidget(def: AppDefinition, dashboardId: string, widgetId: string, delta: -1 | 1): Result<AppDefinition> {
  const d = structuredClone(def);
  const ws = dashOf(d, dashboardId)?.widgets;
  const i = ws?.findIndex((w) => w.id === widgetId) ?? -1;
  if (!ws || i < 0) return fail('widget_missing', 'Widget nicht gefunden');
  const j = i + delta;
  if (j < 0 || j >= ws.length) return ok(def);
  [ws[i], ws[j]] = [ws[j]!, ws[i]!];
  return ok(d);
}

// ---------------- Dashboard-Filter (Stufe D5) ----------------

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  all: 'Gesamter Zeitraum',
  today: 'Heute',
  last_7_days: 'Letzte 7 Tage',
  last_30_days: 'Letzte 30 Tage',
  last_90_days: 'Letzte 90 Tage',
  this_month: 'Dieser Monat',
  last_month: 'Letzter Monat',
  this_quarter: 'Dieses Quartal',
  this_year: 'Dieses Jahr',
  last_year: 'Letztes Jahr',
};

/** Felder, nach denen ein Dashboard-Filter der Art `kind` filtern kann. */
export function filterFieldsFor(def: AppDefinition, t: TableDef, kind: DashboardFilterDef['kind']): FieldDef[] {
  const inverse = new Set((def.relations ?? []).map((r) => r.to.inverseFieldId).filter(Boolean));
  return t.fields.filter((f) => !f.archived && !inverse.has(f.id) && (kind === 'period' ? DATE_GROUP_TYPES.includes(f.type) : CHOICE_FILTER_TYPES.includes(f.type)));
}

export type NewDashboardFilter = Omit<DashboardFilterDef, 'id'>;

function checkFilter(def: AppDefinition, f: NewDashboardFilter): Result<NewDashboardFilter> {
  if (!f.label.trim()) return fail('name_required', 'Bitte eine Bezeichnung angeben');
  const t = def.tables.find((x) => x.id === f.tableId);
  const field = t?.fields.find((x) => x.id === f.fieldId);
  if (!t || !field) return fail('filter_field', 'Bitte Tabelle und Feld wählen');
  const clean: NewDashboardFilter = { kind: f.kind, label: f.label.trim(), tableId: f.tableId, fieldId: f.fieldId, ...(f.kind === 'period' && f.defaultPeriod && f.defaultPeriod !== 'all' ? { defaultPeriod: f.defaultPeriod } : {}) };
  const p = filterProblems({ id: 'flt_pruefung000', ...clean }, field, def.relations ?? []);
  return p.length ? fail('filter_invalid', p[0]!.message) : ok(clean);
}

export function addDashboardFilter(def: AppDefinition, dashboardId: string, input: NewDashboardFilter, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; filterId: string }> {
  const d = structuredClone(def);
  const dash = dashOf(d, dashboardId);
  if (!dash) return fail('dashboard_missing', 'Dashboard nicht gefunden');
  if ((dash.filters ?? []).length >= 8) return fail('filter_limit', 'Höchstens 8 Filter je Dashboard');
  const c = checkFilter(d, input);
  if (!c.ok) return c;
  const f: DashboardFilterDef = { id: newId('flt', ctx.random), ...c.value };
  dash.filters = [...(dash.filters ?? []), f];
  return ok({ def: d, filterId: f.id });
}

export function updateDashboardFilter(def: AppDefinition, dashboardId: string, filterId: string, input: NewDashboardFilter): Result<AppDefinition> {
  const d = structuredClone(def);
  const fs = dashOf(d, dashboardId)?.filters;
  const i = fs?.findIndex((f) => f.id === filterId) ?? -1;
  if (!fs || i < 0) return fail('filter_missing', 'Filter nicht gefunden');
  const c = checkFilter(d, input);
  if (!c.ok) return c;
  fs[i] = { id: filterId, ...c.value };
  return ok(d);
}

export function removeDashboardFilter(def: AppDefinition, dashboardId: string, filterId: string): Result<AppDefinition> {
  const d = structuredClone(def);
  const dash = dashOf(d, dashboardId);
  if (!dash?.filters?.some((f) => f.id === filterId)) return fail('filter_missing', 'Filter nicht gefunden');
  dash.filters = dash.filters.filter((f) => f.id !== filterId);
  if (!dash.filters.length) delete dash.filters;
  return ok(d);
}
