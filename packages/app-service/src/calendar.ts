/**
 * Kalender über alle Apps (ADR-0089): Kalenderquellen (Tabelle, Beginn, optional Ende) und reine Hilfen für Zeiträume.
 * Abfragen und Commands liegen im Dienst; Werte von Zeitpunkten zählen nach dem lokalen Kalendertag des Geräts.
 */
import type { TableDef } from '@forge/definition';
import { isDateField, shiftDay, type DueSource } from './nexus-personal.ts';

export interface CalendarSource {
  appId: string;
  tableId: string;
  startFieldId: string;
  /** Optional: Ende (mehrtägige Einträge). */
  endFieldId?: string;
}

export const MAX_CALENDAR_SOURCES = 20;
/** Höchstens so viele Einträge je Quelle bzw. insgesamt in einem Zeitraum. */
export const CALENDAR_PER_SOURCE = 500;
export const CALENDAR_LIMIT = 2000;
/** Längster abfragbarer Zeitraum in Tagen (sechs Wochen Monatsraster plus Puffer). */
export const CALENDAR_SPAN_MAX = 62;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Gespeicherte Quellen tolerant lesen; null = nie gewählt (dann gelten die Aufgabenquellen). */
export function readCalendarSources(raw: unknown): CalendarSource[] | null {
  if (!Array.isArray(raw)) return null;
  const out: CalendarSource[] = [];
  for (const x of raw) {
    const r = (x ?? {}) as Record<string, unknown>;
    const appId = str(r.appId), tableId = str(r.tableId), startFieldId = str(r.startFieldId);
    if (!appId || !tableId || !startFieldId || out.some((s) => s.appId === appId && s.tableId === tableId)) continue;
    const endFieldId = str(r.endFieldId);
    out.push({ appId, tableId, startFieldId, ...(endFieldId && endFieldId !== startFieldId ? { endFieldId } : {}) });
  }
  return out.slice(0, MAX_CALENDAR_SOURCES);
}

/** Ohne eigene Wahl: die Aufgabenquellen (Fälligkeitsdatum als Beginn). */
export function calendarFromDue(due: readonly DueSource[]): CalendarSource[] {
  return due.map((d) => ({ appId: d.appId, tableId: d.tableId, startFieldId: d.dateFieldId }));
}

export function calendarSourceProblem(s: CalendarSource, t: TableDef | undefined): { code: 'calendar.table' | 'calendar.start_field' | 'calendar.end_field'; message: string } | null {
  if (!t || t.archived) return { code: 'calendar.table', message: 'Tabelle nicht gefunden' };
  const start = t.fields.find((f) => f.id === s.startFieldId);
  if (!start || !isDateField(start)) return { code: 'calendar.start_field', message: `„${t.name}“: Der Beginn muss ein Datums- oder Zeitpunktfeld sein` };
  if (s.endFieldId) {
    const end = t.fields.find((f) => f.id === s.endFieldId);
    if (!end || !isDateField(end) || end.id === start.id) return { code: 'calendar.end_field', message: `„${t.name}“: Das Ende muss ein anderes Datums- oder Zeitpunktfeld sein` };
  }
  return null;
}

/** Prüft einen Zeitraum [from, to] (Kalendertage, beide eingeschlossen). */
export function calendarRangeProblem(from: string, to: string): string | null {
  if (!DAY.test(from) || !DAY.test(to) || shiftDay(from, 0) !== from || shiftDay(to, 0) !== to) return 'Ungültiger Zeitraum';
  if (to < from) return 'Das Ende liegt vor dem Beginn';
  let n = 0;
  for (let d = from; d < to && n <= CALENDAR_SPAN_MAX; d = shiftDay(d, 1)) n++;
  return n >= CALENDAR_SPAN_MAX ? `Höchstens ${CALENDAR_SPAN_MAX} Tage auf einmal` : null;
}

/**
 * Vergleichswert für einen Kalendertag: Datum unverändert, Zeitpunkt = lokale Mitternacht dieses Tages (als ISO in UTC).
 * Damit gilt für beide Arten „Wert < Grenze(Tag + 1)“ als „liegt spätestens an diesem Tag“.
 */
export function dayBound(day: string, type: 'date' | 'datetime'): string {
  return type === 'date' ? day : new Date(`${day}T00:00:00`).toISOString();
}

/** Ende eines Eintrags: fehlt es oder liegt es vor dem Beginn, ist es der Beginn; höchstens 366 Tage lang. */
export function eventEnd(start: string, end: string | null): string {
  if (!end || end < start) return start;
  const cap = shiftDay(start, 366);
  return end > cap ? cap : end;
}
