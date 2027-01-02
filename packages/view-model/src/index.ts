/**
 * Ansichtslogik der Runtime (Stufe C). Rein und DOM-frei: die Oberfläche zeichnet nur, was hier berechnet wird.
 * Dazu Himmel und Stadt der Startseite (sky.ts, skyline.ts, ADR-0116).
 * Unterstützte Ansichtstypen: Tabelle, Liste/Karten/Galerie, Kanban, Kalender, Zeitleiste (Gantt wird als Zeitleiste gezeigt), Graph.
 */
import type { CanonicalValue } from '@forge/field-types';
import type { FieldDef, Filter, TableDef, ViewDef, ViewType } from '@forge/definition';

/** Ansichtstypen, die die Runtime darstellt. Andere erscheinen als Tabelle mit Hinweis. */
export const RUNTIME_VIEW_TYPES: readonly ViewType[] = ['table', 'list', 'cards', 'gallery', 'kanban', 'calendar', 'timeline', 'gantt', 'graph'];

export const VIEW_TYPE_LABELS: Partial<Record<ViewType, string>> = {
  table: 'Tabelle',
  gallery: 'Galerie',
  cards: 'Karten',
  list: 'Liste',
  kanban: 'Kanban',
  calendar: 'Kalender',
  timeline: 'Zeitleiste',
  gantt: 'Gantt (als Zeitleiste)',
  graph: 'Graph',
};

/** Darstellung, mit der ein Ansichtstyp gezeichnet wird. */
export type Renderer = 'table' | 'gallery' | 'kanban' | 'calendar' | 'timeline' | 'graph';
export function rendererOf(type: ViewType): Renderer {
  switch (type) {
    case 'gallery':
    case 'cards':
    case 'list':
      return 'gallery';
    case 'kanban':
      return 'kanban';
    case 'calendar':
      return 'calendar';
    case 'timeline':
    case 'gantt':
      return 'timeline';
    case 'graph':
      return 'graph';
    default:
      return 'table';
  }
}

export interface RecordLike {
  id: string;
  version: number;
  values: Record<string, CanonicalValue | null>;
}

// ---------------- Abfrage ----------------

export interface ViewQuery {
  where?: Filter;
  orderBy: { fieldId: string; dir: 'asc' | 'desc' }[];
}

const SORTABLE_EXCLUDED = new Set(['formula', 'multi_select', 'long_text']); // Rollups sortiert SQL (ADR-0087)

/**
 * Abfrage aus gespeicherter Ansicht + Bedienung: Filter der Ansicht UND zusätzlicher Filter (z. B. Kalenderbereich);
 * Sortierung: Klick auf Spalte ersetzt die gespeicherte Sortierung; sonst Ansicht; sonst Primärfeld.
 */
export function viewQuery(table: TableDef, view: ViewDef | undefined, opts: { sort?: { fieldId: string; dir: 'asc' | 'desc' } | null; extraWhere?: Filter } = {}): ViewQuery {
  const parts = [view?.config?.filter, opts.extraWhere].filter((f): f is Filter => !!f);
  const fields = new Map(table.fields.map((f) => [f.id, f] as const));
  const sortable = (id: string) => {
    const f = fields.get(id);
    return !!f && !f.archived && !SORTABLE_EXCLUDED.has(f.type);
  };
  const saved = (view?.config?.sort ?? []).filter((s) => sortable(s.fieldId));
  const orderBy = opts.sort && sortable(opts.sort.fieldId) ? [opts.sort] : saved.length ? saved : [{ fieldId: table.primaryFieldId, dir: 'asc' as const }];
  return { ...(parts.length === 1 ? { where: parts[0] } : parts.length > 1 ? { where: { op: 'and', args: parts } } : {}), orderBy };
}

/** Sichtbare Felder der Ansicht (Spaltenreihenfolge der Ansicht; sonst die ersten `fallback` Felder). */
export function viewFields(table: TableDef, view: ViewDef | undefined, usable: (f: FieldDef) => boolean, fallback = 7): FieldDef[] {
  const byId = new Map(table.fields.map((f) => [f.id, f] as const));
  const fromView = (view?.config?.columns ?? []).filter((c) => !c.hidden).map((c) => byId.get(c.fieldId)).filter((f): f is FieldDef => !!f && usable(f));
  return fromView.length ? fromView : table.fields.filter(usable).slice(0, fallback);
}

// ---------------- Kanban ----------------

export interface KanbanColumn {
  /** Auswahl-ID; `null` = ohne Wert. */
  key: string | null;
  label: string;
  color?: string;
  records: RecordLike[];
}

/** Spalten = aktive Auswahloptionen in Definitionsreihenfolge (+ archivierte, falls noch belegt) + „Ohne“ (falls belegt oder Feld optional). */
export function kanbanColumns(field: FieldDef, records: readonly RecordLike[]): KanbanColumn[] {
  const choices = field.options?.choices ?? [];
  const cols = new Map<string | null, KanbanColumn>();
  for (const c of choices) if (!c.archived) cols.set(c.id, { key: c.id, label: c.label, ...(c.color ? { color: c.color } : {}), records: [] });
  const none: KanbanColumn = { key: null, label: 'Ohne', records: [] };
  for (const r of records) {
    const v = r.values[field.id];
    const key = typeof v === 'string' ? v : null;
    if (key === null) {
      none.records.push(r);
      continue;
    }
    let col = cols.get(key);
    if (!col) {
      const c = choices.find((x) => x.id === key);
      col = { key, label: c ? `${c.label} (archiviert)` : key, records: [] };
      cols.set(key, col);
    }
    col.records.push(r);
  }
  const out = [...cols.values()];
  return none.records.length || !field.required ? [none, ...out] : out;
}

/** Nachbarspalte für „Verschieben“ per Knopf (Tastatur, Touch); `undefined` am Rand. */
export function neighbourColumn(columns: readonly KanbanColumn[], key: string | null, delta: -1 | 1): KanbanColumn | undefined {
  const i = columns.findIndex((c) => c.key === key);
  return i < 0 ? undefined : columns[i + delta];
}

// ---------------- Datum ----------------

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (y: number, m: number, d: number): string => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
};
export const dayNumber = (day: string): number => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / DAY_MS;
export const dayFromNumber = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => dayFromNumber(dayNumber(day) + n);

/**
 * Kalendertag eines Feldwerts: Datum direkt; Zeitpunkt in der lokalen Zeitzone der Anzeige
 * (`zone` = Versatz in Minuten wie Date#getTimezoneOffset, injiziert für Tests).
 */
export function dayOf(value: CanonicalValue | null | undefined, type: string, zoneOffsetMinutes = new Date().getTimezoneOffset()): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (type === 'date') return value.slice(0, 10);
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return new Date(ms - zoneOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

export interface CalendarDay {
  day: string;
  inMonth: boolean;
  isToday: boolean;
  records: RecordLike[];
}

/** Monatsraster (Wochen ab Montag, 6 Zeilen) mit Einträgen je Tag; mehrtägige Einträge (Enddatum) erscheinen an jedem Tag. */
export function calendarMonth(
  year: number,
  month: number,
  records: readonly RecordLike[],
  start: FieldDef,
  end: FieldDef | undefined,
  today: string,
  zone?: number,
): { weeks: CalendarDay[][]; first: string; last: string } {
  const firstOfMonth = isoDay(year, month, 1);
  const weekday = (new Date(dayNumber(firstOfMonth) * DAY_MS).getUTCDay() + 6) % 7; // Mo = 0
  const first = addDays(firstOfMonth, -weekday);
  const last = addDays(first, 41);
  const byDay = new Map<string, RecordLike[]>();
  for (const r of records) {
    const s = dayOf(r.values[start.id], start.type, zone);
    if (!s) continue;
    const e0 = end ? dayOf(r.values[end.id], end.type, zone) : null;
    const e = e0 && e0 >= s ? e0 : s;
    const from = Math.max(dayNumber(s), dayNumber(first));
    const to = Math.min(dayNumber(e), dayNumber(last), dayNumber(s) + 366);
    for (let n = from; n <= to; n++) {
      const d = dayFromNumber(n);
      byDay.set(d, [...(byDay.get(d) ?? []), r]);
    }
  }
  const weeks: CalendarDay[][] = [];
  for (let w = 0; w < 6; w++) {
    const row: CalendarDay[] = [];
    for (let i = 0; i < 7; i++) {
      const day = addDays(first, w * 7 + i);
      row.push({ day, inMonth: day.slice(0, 7) === firstOfMonth.slice(0, 7), isToday: day === today, records: byDay.get(day) ?? [] });
    }
    weeks.push(row);
  }
  return { weeks, first, last };
}

/** Filter für den sichtbaren Datumsbereich [from, to] (Start ≤ to und (Ende ≥ from oder ohne Ende und Start ≥ from)). */
export function rangeFilter(start: FieldDef, end: FieldDef | undefined, from: string, to: string): Filter {
  const v = (f: FieldDef, day: string, endOfDay: boolean) => (f.type === 'date' ? day : endOfDay ? `${addDays(day, 1)}T00:00:00.000Z` : `${addDays(day, -1)}T00:00:00.000Z`);
  // Zeitpunkte: ein Tag Puffer je Seite (Zeitzonen); die genaue Zuordnung macht calendarMonth/timelineLayout.
  const startLte: Filter = { op: 'lte', field: start.id, value: v(start, to, true) };
  const startGte: Filter = { op: 'gte', field: start.id, value: v(start, from, false) };
  if (!end) return { op: 'and', args: [startGte, startLte] };
  return {
    op: 'and',
    args: [startLte, { op: 'or', args: [{ op: 'gte', field: end.id, value: v(end, from, false) }, { op: 'and', args: [{ op: 'is_empty', field: end.id }, startGte] }] }],
  };
}

// ---------------- Zeitleiste ----------------

export interface TimelineItem {
  record: RecordLike;
  start: string;
  end: string;
  /** Position im sichtbaren Bereich in Prozent. */
  left: number;
  width: number;
  clippedStart: boolean;
  clippedEnd: boolean;
}

/** Balken je Eintrag im Bereich [from, to] (inklusive); Einträge ohne Start oder außerhalb entfallen. Sortiert nach Start. */
export function timelineLayout(records: readonly RecordLike[], start: FieldDef, end: FieldDef | undefined, from: string, to: string, zone?: number): TimelineItem[] {
  const a = dayNumber(from);
  const b = dayNumber(to) + 1;
  const span = b - a;
  const out: TimelineItem[] = [];
  for (const r of records) {
    const s = dayOf(r.values[start.id], start.type, zone);
    if (!s) continue;
    const e0 = end ? dayOf(r.values[end.id], end.type, zone) : null;
    const e = e0 && e0 >= s ? e0 : s;
    const s1 = dayNumber(s);
    const e1 = dayNumber(e) + 1;
    if (e1 <= a || s1 >= b) continue;
    const l = Math.max(s1, a);
    const rgt = Math.min(e1, b);
    out.push({ record: r, start: s, end: e, left: ((l - a) / span) * 100, width: ((rgt - l) / span) * 100, clippedStart: s1 < a, clippedEnd: e1 > b });
  }
  return out.sort((x, y) => (x.start < y.start ? -1 : x.start > y.start ? 1 : x.record.id < y.record.id ? -1 : 1));
}

/** Monatsbeschriftungen der Zeitleiste (Beginn in Prozent). */
export function timelineMonths(from: string, to: string): { label: string; left: number; month: string }[] {
  const a = dayNumber(from);
  const span = dayNumber(to) + 1 - a;
  const out: { label: string; left: number; month: string }[] = [];
  let y = +from.slice(0, 4);
  let m = +from.slice(5, 7);
  for (let i = 0; i < 36; i++) {
    const first = isoDay(y, m, 1);
    if (first > to) break;
    const left = Math.max(0, ((dayNumber(first) - a) / span) * 100);
    out.push({ label: first.slice(0, 7), left, month: first });
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}
export * from './charts.ts';
export * from './due-groups.ts';
export * from './onboarding.ts';
export * from './markdown.ts';
export * from './timeline.ts';
export * from './graph-layout.ts';
export * from './drag-graph.ts';
export * from './sky.ts';
export * from './skyline.ts';
