/**
 * Skyline (ADR-0116): der Tag als Stadt. Macht aus Terminen, Aufgaben und Zeitblöcken die Häuser eines Tages und sagt, welche
 * Aufgaben noch ohne Platz sind. Rein, ohne Speicher: Abfragen liegen im Dienst, Maße und Formen in @forge/view-model.
 */
import type { FieldDef, TableDef } from '@forge/definition';
import { clockMinutes, sameRef, type PlanRef } from './planning.ts';

/** Heute und die nächsten drei Tage, die als Silhouetten dahinter stehen. */
export const SKYLINE_DAYS = 4;
/** Angenommene Dauer, wenn ein Eintrag kein Ende nennt. */
export const EVENT_MINUTES = 60;
export const TASK_MINUTES = 30;
/** Was an einem Tag länger dauert, gilt als ganztägig und steht als Text am Himmel statt als Haus. */
export const HOUSE_MAX_MINUTES = 12 * 60;
/** Höchstens so viele Aufgaben ohne Platz werden angeboten. */
export const WAITING_MAX = 12;

const MIDNIGHT = 24 * 60;
/** Was am Vortag begann und bis dahin endet, zählt noch zum Vortag. */
const NIGHT_END = 6 * 60;

/** Ein Termin aus dem Kalender über alle Apps; Tage und Uhrzeiten in Ortszeit. */
export interface SkylineEventInput extends PlanRef {
  label: string;
  tableName: string;
  start: string;
  end: string;
  time: string | null;
  endTime: string | null;
  done: boolean;
}

/** Ein Eintrag einer Aufgabenquelle. */
export interface SkylineTaskInput extends PlanRef {
  label: string;
  tableName: string;
  day: string | null;
  time: string | null;
  done: boolean;
  canComplete: boolean;
}

/** Eintrag im Fokus bzw. mit Zeitblock, aufgelöst zu Titel und Stand. */
export interface SkylinePickInput extends PlanRef {
  label: string;
  tableName: string;
  done: boolean;
  canComplete: boolean;
}

export interface SkylineInput {
  today: string;
  events: readonly SkylineEventInput[];
  /** Offene Aufgaben mit Fälligkeit bis zum letzten gezeigten Tag oder ohne Datum sowie erledigte der gezeigten Tage. */
  tasks: readonly SkylineTaskInput[];
  focus: Readonly<Record<string, readonly SkylinePickInput[]>>;
  /** Zeitblöcke je Tag, ab heute auch über die gezeigten Tage hinaus. */
  blocks: Readonly<Record<string, readonly (SkylinePickInput & { at: string; minutes: number })[]>>;
  /** Ziel des Tages aus „Mein Tag“, je Tag. */
  goals: Readonly<Record<string, string>>;
}

export interface SkylineHouse extends PlanRef {
  kind: 'event' | 'task';
  label: string;
  /** Kalender, Lebensbereich oder Kategorie; ohne solche Angabe der Name der Tabelle. Bestimmt die Bauform. */
  group: string;
  /** Minuten seit Mitternacht. */
  start: number;
  end: number;
  /** Das Ende ist angenommen, weil der Eintrag keines nennt. */
  openEnd: boolean;
  /** Von Hand eingeplant: Beginn und Dauer lassen sich ändern. */
  block: boolean;
  /** Rang im Fokus des Tages ab 0, sonst null. */
  focus: number | null;
  done: boolean;
  canComplete: boolean;
}

/** Offene Aufgabe, die an diesem Tag noch keine Uhrzeit hat. */
export interface SkylineWaiting extends PlanRef {
  label: string;
  due: string | null;
  focus: boolean;
}

export interface SkylineDay {
  day: string;
  goal: string | null;
  houses: SkylineHouse[];
  allDay: (PlanRef & { label: string })[];
  waiting: SkylineWaiting[];
  /** Es gibt weitere Aufgaben ohne Platz, die nicht in `waiting` stehen. */
  moreWaiting: boolean;
  /** Erledigte Aufgaben des Tages ohne Uhrzeit: kein Haus, aber ein Stern. */
  stars: number;
}

/**
 * Feld, das Einträge einer Tabelle in Gruppen teilt. So bekommt jeder Kalender, jeder Lebensbereich und jede Kategorie eine eigene
 * Bauform, ohne dass etwas eingestellt werden muss. Erkannt an der Bezeichnung, die genauere zuerst.
 */
const GROUP_LABELS = [/^(kalender|calendar)$/i, /^(lebensbereich|life area)$/i, /^(bereich|area)$/i, /^(liste|list)$/i, /^(kategorie|category)$/i, /^(gruppe|group)$/i, /^(art|typ|type)$/i, /^(projekt|project)$/i];

export function groupField(t: TableDef): FieldDef | null {
  const usable = t.fields.filter((f) => !f.archived && f.id !== t.primaryFieldId && (f.type === 'text' || f.type === 'single_select' || (f.type === 'reference' && f.options?.multiple !== true)));
  for (const re of GROUP_LABELS) {
    const hit = usable.find((f) => re.test(f.label.trim()));
    if (hit) return hit;
  }
  return null;
}

/** Anteil eines Termins an einem Tag: Haus, ganztägig oder nichts. */
export function eventOnDay(e: Pick<SkylineEventInput, 'start' | 'end' | 'time' | 'endTime'>, day: string): { start: number; end: number; openEnd: boolean } | 'all-day' | null {
  if (day < e.start || day > e.end) return null;
  const from = clockMinutes(e.time);
  const until = clockMinutes(e.endTime);
  if (from === null || (e.end > e.start && until === null)) return 'all-day';
  const start = day === e.start ? from : 0;
  let end = day < e.end ? MIDNIGHT : until ?? start;
  if (day > e.start && end <= NIGHT_END) return null;
  const openEnd = end <= start;
  if (openEnd) end = Math.min(MIDNIGHT, start + EVENT_MINUTES);
  return end - start > HOUSE_MAX_MINUTES ? 'all-day' : { start, end, openEnd };
}

/** Die Stadt eines Tages. `groups`: Gruppe je Eintrag (recordId), ergänzt der Dienst. */
export function skylineDay(day: string, x: SkylineInput, groups: ReadonlyMap<string, string> = new Map()): SkylineDay {
  const focus = x.focus[day] ?? [];
  const blocks = x.blocks[day] ?? [];
  const rank = (r: PlanRef) => focus.findIndex((f) => sameRef(f, r));
  const inFocus = (r: PlanRef) => rank(r) >= 0;
  const houses: SkylineHouse[] = [];
  const allDay: SkylineDay['allDay'] = [];
  const build = (kind: SkylineHouse['kind'], r: PlanRef & { label: string; tableName: string; done: boolean }, at: { start: number; end: number; openEnd: boolean }, block: boolean, canComplete: boolean) =>
    houses.push({ appId: r.appId, tableId: r.tableId, recordId: r.recordId, kind, label: r.label, group: groups.get(r.recordId) || r.tableName, ...at, block, focus: inFocus(r) ? rank(r) : null, done: r.done, canComplete });

  for (const e of x.events) {
    const at = eventOnDay(e, day);
    if (at === 'all-day') allDay.push({ appId: e.appId, tableId: e.tableId, recordId: e.recordId, label: e.label });
    else if (at) build('event', e, at, false, false);
  }
  for (const b of blocks) {
    const start = clockMinutes(b.at);
    // Ein Termin im Fokus hat schon ein Haus
    if (start !== null && !houses.some((h) => sameRef(h, b))) build('task', b, { start, end: Math.min(MIDNIGHT, start + b.minutes), openEnd: false }, true, b.canComplete);
  }

  const planned = new Set(Object.entries(x.blocks).filter(([d]) => d >= x.today).flatMap(([, list]) => list.map((b) => b.recordId)));
  const waiting: SkylineWaiting[] = [];
  const wait = (r: PlanRef & { label: string }, due: string | null) => {
    if (!planned.has(r.recordId) && ![...houses, ...allDay, ...waiting].some((o) => sameRef(o, r))) waiting.push({ appId: r.appId, tableId: r.tableId, recordId: r.recordId, label: r.label, due, focus: inFocus(r) });
  };
  let stars = 0;
  for (const t of x.tasks) {
    if (blocks.some((b) => sameRef(b, t))) continue;
    const start = t.day === day ? clockMinutes(t.time) : null;
    if (start !== null) build('task', t, { start, end: Math.min(MIDNIGHT, start + TASK_MINUTES), openEnd: true }, false, t.canComplete);
    else if (t.done) stars += t.day === day ? 1 : 0;
    else if (t.day === null || t.day <= day || inFocus(t)) wait(t, t.day);
  }
  // Im Fokus kann auch etwas stehen, das keine Aufgabenquelle ist
  for (const f of focus) if (!f.done) wait(f, null);

  // Erst der Fokus, dann was an diesem Tag fällig ist, dann Liegengebliebenes, zuletzt Undatiertes
  const order = (w: SkylineWaiting) => (w.focus ? rank(w) : focus.length + (w.due === day ? 0 : w.due ? 1 : 2));
  waiting.sort((a, b) => order(a) - order(b) || (a.due === b.due ? a.label.localeCompare(b.label, 'de') : (a.due ?? '') < (b.due ?? '') ? -1 : 1));
  houses.sort((a, b) => a.start - b.start || a.end - b.end || a.label.localeCompare(b.label, 'de'));
  return { day, goal: x.goals[day] || null, houses, allDay, waiting: waiting.slice(0, WAITING_MAX), moreWaiting: waiting.length > WAITING_MAX, stars };
}
