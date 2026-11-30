/**
 * Dashboard-Filter (Stufe D5): Auswahl des Betrachters → zusätzlicher Filter-AST je Widget.
 * Rein (ohne SQL): das Ergebnis läuft durch dieselbe Filterübersetzung wie Ansichten.
 */
import type { DashboardDef, DashboardFilterDef, FieldDef, Filter, PeriodPreset, WidgetDef } from '@forge/definition';
import type { AppModel } from './model.ts';

/** Auswahl je Filter-ID: Zeitraum-Voreinstellung bzw. Wert ('' = alle, '__empty__' = ohne Wert). */
export type DashboardSelections = Readonly<Record<string, string>>;
export const EMPTY_CHOICE = '__empty__';

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
const add = (day: string, n: number) => iso(ms(day) + n * DAY);
const monthStart = (y: number, m: number) => `${y}-${pad(m)}-01`; // m 1–12
const monthEnd = (y: number, m: number) => add(m === 12 ? `${y + 1}-01-01` : monthStart(y, m + 1), -1);

/** Bereich (inklusive) einer Voreinstellung relativ zu `today` (JJJJ-MM-TT); `null` = ohne Einschränkung. */
export function periodRange(preset: PeriodPreset, today: string): { from: string; to: string } | null {
  const y = +today.slice(0, 4);
  const m = +today.slice(5, 7);
  switch (preset) {
    case 'all':
      return null;
    case 'today':
      return { from: today, to: today };
    case 'last_7_days':
      return { from: add(today, -6), to: today };
    case 'last_30_days':
      return { from: add(today, -29), to: today };
    case 'last_90_days':
      return { from: add(today, -89), to: today };
    case 'this_month':
      return { from: monthStart(y, m), to: monthEnd(y, m) };
    case 'last_month':
      return m === 1 ? { from: monthStart(y - 1, 12), to: monthEnd(y - 1, 12) } : { from: monthStart(y, m - 1), to: monthEnd(y, m - 1) };
    case 'this_quarter': {
      const q0 = Math.floor((m - 1) / 3) * 3 + 1;
      return { from: monthStart(y, q0), to: monthEnd(y, q0 + 2) };
    }
    case 'this_year':
      return { from: `${y}-01-01`, to: `${y}-12-31` };
    case 'last_year':
      return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  }
}

/** Heute in der Anzeigezeitzone (Versatz östlich von UTC in Minuten). */
export function localToday(nowMs: number, zoneOffsetMinutes = 0): string {
  return iso(nowMs + zoneOffsetMinutes * 60_000);
}

/** Filter-AST für einen Bereich: Datum direkt; Zeitpunkte von lokaler Mitternacht bis vor der nächsten. */
export function periodFilter(field: FieldDef, range: { from: string; to: string }, zoneOffsetMinutes = 0): Filter {
  if (field.type === 'date') {
    return { op: 'and', args: [{ op: 'gte', field: field.id, value: range.from }, { op: 'lte', field: field.id, value: range.to }] };
  }
  const instant = (day: string) => new Date(ms(day) - zoneOffsetMinutes * 60_000).toISOString();
  return { op: 'and', args: [{ op: 'gte', field: field.id, value: instant(range.from) }, { op: 'lt', field: field.id, value: instant(add(range.to, 1)) }] };
}

export function choiceFilter(field: FieldDef, value: string): Filter {
  if (value === EMPTY_CHOICE) return { op: 'is_empty', field: field.id };
  if (field.type === 'boolean') return { op: 'eq', field: field.id, value: value === 'true' };
  return { op: 'eq', field: field.id, value };
}

/** Wirksame Auswahl eines Filters (Auswahl des Betrachters, sonst Voreinstellung). */
export function effectiveSelection(f: DashboardFilterDef, selections: DashboardSelections): string {
  const s = selections[f.id];
  if (s !== undefined) return s;
  return f.kind === 'period' ? (f.defaultPeriod ?? 'all') : '';
}

/** Filter des Dashboards, die auf ein Widget wirken (gleiche Tabelle, aktive Auswahl). */
export function activeFiltersFor(dash: DashboardDef, w: WidgetDef, selections: DashboardSelections): DashboardFilterDef[] {
  return (dash.filters ?? []).filter((f) => {
    if (f.tableId !== w.source.tableId) return false;
    const s = effectiveSelection(f, selections);
    return f.kind === 'period' ? s !== 'all' && s !== '' : s !== '';
  });
}

/** Widget mit zusätzlich angewendeten Dashboard-Filtern (UND mit dem eigenen Filter des Widgets). */
export function applyDashboardFilters(model: AppModel, dash: DashboardDef, w: WidgetDef, selections: DashboardSelections, today: string, zoneOffsetMinutes = 0): WidgetDef {
  const tm = model.tables.get(w.source.tableId);
  if (!tm) return w;
  const extra: Filter[] = [];
  for (const f of activeFiltersFor(dash, w, selections)) {
    const field = tm.fields.get(f.fieldId)?.field;
    if (!field) continue;
    const s = effectiveSelection(f, selections);
    if (f.kind === 'period') {
      const r = periodRange(s as PeriodPreset, today);
      if (r) extra.push(periodFilter(field, r, zoneOffsetMinutes));
    } else extra.push(choiceFilter(field, s));
  }
  if (!extra.length) return w;
  const all = [...(w.source.filter ? [w.source.filter] : []), ...extra];
  return { ...w, source: { ...w.source, filter: all.length === 1 ? all[0]! : { op: 'and', args: all } } };
}
