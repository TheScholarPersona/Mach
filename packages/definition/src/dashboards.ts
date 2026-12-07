/**
 * Dashboards (Stufe D, ADR-0024): gemeinsame Regeln für Prüfung (semantics), Studio und Data Engine.
 * Kennzahlen werden in SQL über gespeicherte Spalten berechnet – Formelfelder sind daher (noch) keine Kennzahl [OFFEN].
 */
import type { FieldType } from '@forge/field-types';
import type { DashboardDef, DashboardFilterDef, FieldDef, PeriodPreset, RelationDef, WidgetDef } from './types.ts';

/** Felder, über die summiert/gemittelt werden kann (exakte Dezimalspalten oder Ganzzahl). */
export const MEASURE_FIELD_TYPES: readonly FieldType[] = ['integer', 'decimal', 'currency', 'percent'];
/** Datumsartige Gruppierfelder – brauchen ein Zeitraster (`bucket`). */
export const DATE_GROUP_TYPES: readonly FieldType[] = ['date', 'datetime', 'created_at', 'updated_at'];
/** Felder, nach denen gruppiert werden kann. */
export const GROUP_FIELD_TYPES: readonly FieldType[] = ['text', 'email', 'single_select', 'boolean', 'reference', ...DATE_GROUP_TYPES];

export const WIDGET_TYPES: readonly WidgetDef['type'][] = ['kpi', 'bar', 'line', 'donut', 'table'];

/** Felder für Auswahlfilter eines Dashboards (Stufe D5). */
export const CHOICE_FILTER_TYPES: readonly FieldType[] = ['single_select', 'boolean', 'reference'];
export const PERIOD_PRESETS: readonly PeriodPreset[] = ['all', 'today', 'last_7_days', 'last_30_days', 'last_90_days', 'this_month', 'last_month', 'this_quarter', 'this_year', 'last_year'];

/** Fachliche Prüfung eines Dashboard-Filters gegen sein Feld. */
export function filterProblems(f: DashboardFilterDef, field: FieldDef | undefined, relations: readonly RelationDef[]): WidgetProblem[] {
  const out: WidgetProblem[] = [];
  if (!field) return out;
  if (f.kind === 'period') {
    if (!DATE_GROUP_TYPES.includes(field.type)) out.push({ code: 'filter.period_type', at: '/fieldId', message: `Zeitraum-Filter: „${field.label}“ ist kein Datumsfeld` });
  } else {
    const inverse = relations.some((r) => r.to.inverseFieldId === field.id) || field.options?.multiple === true;
    if (!CHOICE_FILTER_TYPES.includes(field.type) || inverse) out.push({ code: 'filter.choice_type', at: '/fieldId', message: `Auswahl-Filter: nach „${field.label}“ kann nicht gefiltert werden (Auswahl, Ja/Nein oder Verknüpfung)` });
    if (f.defaultPeriod) out.push({ code: 'filter.default_period', at: '/defaultPeriod', message: 'Eine Zeitraum-Voreinstellung gibt es nur beim Zeitraum-Filter' });
  }
  return out;
}

export interface WidgetProblem {
  code: string;
  /** Pfad relativ zum Widget, z. B. "/measure/fieldId". */
  at: string;
  message: string;
}

/**
 * Fachliche Prüfung eines Widgets gegen die Felder seiner Tabelle (ohne Verweisprüfung – die macht semantics).
 * `relations` dienen der Erkennung von Rückwärtsfeldern (nicht gruppierbar: keine Spalte).
 */
export function widgetProblems(w: WidgetDef, measureField: FieldDef | undefined, groupField: FieldDef | undefined, relations: readonly RelationDef[]): WidgetProblem[] {
  const out: WidgetProblem[] = [];
  if (w.measure.fn !== 'count') {
    if (!w.measure.fieldId) out.push({ code: 'widget.measure_field', at: '/measure', message: 'Summe, Durchschnitt, Minimum und Maximum brauchen ein Zahlenfeld' });
    else if (measureField && !MEASURE_FIELD_TYPES.includes(measureField.type)) out.push({ code: 'widget.measure_type', at: '/measure/fieldId', message: `„${measureField.label}“ ist kein Zahlenfeld (Formeln folgen später)` });
  } else if (measureField && (measureField.type === 'formula' || measureField.type === 'rollup')) {
    out.push({ code: 'widget.measure_type', at: '/measure/fieldId', message: 'Berechnete Felder können (noch) nicht gezählt werden' });
  }
  if (w.type === 'kpi') {
    if (w.groupBy) out.push({ code: 'widget.kpi_group', at: '/groupBy', message: 'Eine Kennzahl hat keine Gruppierung' });
    return out;
  }
  if (!w.groupBy) {
    out.push({ code: 'widget.group_missing', at: '', message: 'Diagramme und Tabellen brauchen ein Feld zum Gruppieren' });
    return out;
  }
  if (groupField) {
    const inverse = relations.some((r) => r.to.inverseFieldId === groupField.id) || groupField.options?.multiple === true; // n:m: noch nicht gruppierbar
    if (!GROUP_FIELD_TYPES.includes(groupField.type) || inverse) out.push({ code: 'widget.group_type', at: '/groupBy/fieldId', message: `Nach „${groupField.label}“ kann nicht gruppiert werden` });
    const isDate = DATE_GROUP_TYPES.includes(groupField.type);
    if (isDate && !w.groupBy.bucket) out.push({ code: 'widget.bucket_missing', at: '/groupBy', message: 'Bei Datumsfeldern bitte ein Zeitraster wählen (Tag, Woche, Monat, Quartal, Jahr)' });
    if (!isDate && w.groupBy.bucket) out.push({ code: 'widget.bucket_type', at: '/groupBy/bucket', message: 'Ein Zeitraster gibt es nur bei Datumsfeldern' });
    if (w.type === 'line' && !isDate) out.push({ code: 'widget.line_date', at: '/groupBy/fieldId', message: 'Ein Liniendiagramm braucht ein Datumsfeld als Achse' });
  }
  return out;
}

/** Felder, die ein Dashboard verwendet (für Studio: Löschschutz). */
export function dashboardFieldIds(d: DashboardDef): Set<string> {
  const ids = new Set<string>();
  const walk = (f: unknown): void => {
    if (!f || typeof f !== 'object') return;
    const o = f as { field?: string; args?: unknown[]; arg?: unknown };
    if (typeof o.field === 'string') ids.add(o.field);
    o.args?.forEach(walk);
    if (o.arg) walk(o.arg);
  };
  for (const w of d.widgets) {
    if (w.measure.fieldId) ids.add(w.measure.fieldId);
    if (w.groupBy) ids.add(w.groupBy.fieldId);
    walk(w.source.filter);
  }
  for (const f of d.filters ?? []) ids.add(f.fieldId);
  return ids;
}
