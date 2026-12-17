/**
 * Bezeichnungen aus dem Kern in der gewählten Sprache (ADR-0068): Feldtypen, Gruppen und Ansichtstypen.
 * Der Kern (@forge/studio-core, @forge/view-model) liefert deutsche Bezeichnungen; die Oberfläche übersetzt sie hier
 * über den technischen Typ. Unbekannte Typen fallen auf die Bezeichnung des Kerns zurück.
 */
import { typeLabel } from '@forge/studio-core';
import { VIEW_TYPE_LABELS } from '@forge/view-model';
import type { AutomationDef, PeriodPreset, TableDef, ViewType, WidgetDef } from '@forge/definition';
import { __ } from './i18n.ts';

type FieldType = Parameters<typeof typeLabel>[0];

const FIELD: Partial<Record<FieldType, string>> = {
  text: __('Text'),
  long_text: __('Langtext'),
  email: __('E-Mail'),
  phone: __('Telefon'),
  url: __('Webadresse'),
  integer: __('Ganzzahl'),
  decimal: __('Dezimalzahl'),
  currency: __('Währung'),
  percent: __('Prozent'),
  date: __('Datum'),
  time: __('Uhrzeit'),
  datetime: __('Datum und Uhrzeit'),
  boolean: __('Ja / Nein'),
  single_select: __('Einfachauswahl'),
  multi_select: __('Mehrfachauswahl'),
  reference: __('Verknüpfung'),
  image: __('Bild'),
  file: __('Datei'),
  formula: __('Formel'),
  created_at: __('Erstellt am'),
  updated_at: __('Geändert am'),
  rollup: __('Zusammenfassung'),
  autonumber: __('Laufende Nummer'),
  address: __('Adresse'),
  geo: __('Geokoordinaten'),
};

const GROUP: Record<string, string> = {
  Text: __('Text'),
  Zahl: __('Zahl'),
  Zeit: __('Zeit'),
  Auswahl: __('Auswahl'),
  Beziehung: __('Beziehung'),
  Datei: __('Datei'),
  Berechnet: __('Berechnet'),
  System: __('System'),
};

const VIEW: Partial<Record<ViewType, string>> = {
  table: __('Tabelle'),
  gallery: __('Galerie'),
  cards: __('Karten'),
  list: __('Liste'),
  kanban: __('Kanban'),
  calendar: __('Kalender'),
  timeline: __('Zeitleiste'),
  gantt: __('Gantt (als Zeitleiste)'),
  graph: __('Graph'),
};

export const fieldTypeLabel = (t: FieldType): string => FIELD[t] ?? typeLabel(t);
export const fieldGroupLabel = (g: string): string => GROUP[g] ?? g;
/** Bezeichnung eines Ansichtstyps; undefined, wenn der Typ nicht eigens gezeichnet wird (wie VIEW_TYPE_LABELS). */
export const viewTypeLabel = (t: ViewType): string | undefined => (VIEW_TYPE_LABELS[t] ? (VIEW[t] ?? VIEW_TYPE_LABELS[t]) : undefined);

/** Darstellung eines Widgets (wie WIDGET_TYPE_LABELS in @forge/studio-core). */
export const WIDGET_LABELS: Record<WidgetDef['type'], string> = { kpi: __('Kennzahl'), bar: __('Balken'), donut: __('Anteile'), line: __('Verlauf (Linie)'), table: __('Tabelle') };
/** Kennzahl eines Widgets (wie MEASURE_LABELS in @forge/studio-core). */
export const MEASURE_NAMES: Record<WidgetDef['measure']['fn'], string> = { count: __('Anzahl'), sum: __('Summe'), avg: __('Durchschnitt'), min: __('Minimum'), max: __('Maximum') };
/** Bedingungen im Filter-Baukasten (wie OPERATOR_LABELS in @forge/studio-core). */
export const OPERATOR_NAMES: Record<string, string> = {
  eq: __('ist'),
  neq: __('ist nicht'),
  lt: __('kleiner als'),
  lte: __('bis'),
  gt: __('größer als'),
  gte: __('ab'),
  contains: __('enthält'),
  starts_with: __('beginnt mit'),
  is_empty: __('ist leer'),
  is_not_empty: __('ist nicht leer'),
};

/** Kurzbeschreibung des Auslösers einer Automation (wie triggerLabel in @forge/definition). */
export function triggerText(a: AutomationDef, t: TableDef | undefined): string {
  const name = t ? `„${t.name}“` : __('Eintrag');
  if (a.trigger.kind === 'record_created') return __('Neuer Eintrag in {table}', { table: name });
  if (a.trigger.kind === 'record_updated') {
    const fields = (a.trigger.fields ?? []).map((id) => t?.fields.find((f) => f.id === id)?.label ?? id);
    return fields.length ? __('{fields} in {table} geändert', { fields: fields.map((x) => `„${x}“`).join(', '), table: name }) : __('Eintrag in {table} geändert', { table: name });
  }
  if (a.trigger.kind === 'date_reached') {
    const id = a.trigger.fieldId;
    const field = `„${t?.fields.find((f) => f.id === id)?.label ?? id}“`;
    const off = a.trigger.offsetDays ?? 0;
    const time = a.trigger.at ?? '07:00';
    if (off === 0) return __('{field} ist heute ({table}, ab {time})', { field, table: name, time });
    const n = Math.abs(off);
    if (off < 0) return n === 1 ? __('1 Tag vor {field} ({table}, ab {time})', { field, table: name, time }) : __('{n} Tage vor {field} ({table}, ab {time})', { n, field, table: name, time });
    return n === 1 ? __('1 Tag nach {field} ({table}, ab {time})', { field, table: name, time }) : __('{n} Tage nach {field} ({table}, ab {time})', { n, field, table: name, time });
  }
  return a.trigger.every === 'hour' ? __('Stündlich ({table})', { table: name }) : __('Täglich um {time} ({table})', { time: a.trigger.at ?? '07:00', table: name });
}

/** Zeitraster eines Verlaufs (wie BUCKET_LABELS in @forge/studio-core). */
export const BUCKET_NAMES: Record<NonNullable<NonNullable<WidgetDef['groupBy']>['bucket']>, string> = { day: __('Tag'), week: __('Woche'), month: __('Monat'), quarter: __('Quartal'), year: __('Jahr') };
/** Zeiträume der Dashboard-Filter (wie PERIOD_LABELS in @forge/studio-core). */
export const PERIOD_NAMES: Record<PeriodPreset, string> = {
  all: __('Gesamter Zeitraum'),
  today: __('Heute'),
  last_7_days: __('Letzte 7 Tage'),
  last_30_days: __('Letzte 30 Tage'),
  last_90_days: __('Letzte 90 Tage'),
  this_month: __('Dieser Monat'),
  last_month: __('Letzter Monat'),
  this_quarter: __('Dieses Quartal'),
  this_year: __('Dieses Jahr'),
  last_year: __('Letztes Jahr'),
};

/** Relatives Datum („heute + 3 Tage“) zur Anzeige; Gegenstück zu relativeDateLabel im Kern. */
export function relativeDayLabel(d: number): string {
  if (d === 0) return __('heute');
  if (d === -1) return __('gestern');
  if (d === 1) return __('morgen');
  return d < 0 ? __('heute − {n} Tage', { n: -d }) : __('heute + {n} Tage', { n: d });
}
