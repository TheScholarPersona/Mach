/**
 * Aufgaben zentral (ADR-0088): offene Einträge aller Aufgabenquellen (= Fällig-Quellen aus ADR-0085) an einem Ort.
 * Rein: Einteilung nach Tagen und Startwert für neue Aufgaben. Abfragen und Commands liegen im Dienst.
 */
import { shiftDay } from './nexus-personal.ts';

export const TASK_BUCKETS = ['overdue', 'today', 'week', 'later', 'none'] as const;
export type TaskBucket = (typeof TASK_BUCKETS)[number];

/** Höchstens so viele offene Einträge je Quelle bzw. insgesamt (Rest: Hinweis „weitere“). */
export const TASKS_PER_SOURCE = 500;
export const TASKS_LIMIT = 1000;

/** Überfällig, heute, nächste 7 Tage, später, ohne Datum. */
export function taskBucket(day: string | null, today: string): TaskBucket {
  if (!day) return 'none';
  if (day < today) return 'overdue';
  if (day === today) return 'today';
  return day <= shiftDay(today, 7) ? 'week' : 'later';
}

/**
 * Wert für das Datumsfeld einer neuen Aufgabe: Datum unverändert, Zeitpunkt um 9 Uhr Ortszeit.
 * null bei leerer oder ungültiger Eingabe (dann ohne Datum).
 */
export function taskDateValue(day: string | null | undefined, type: 'date' | 'datetime'): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || shiftDay(day, 0) !== day) return null;
  if (type === 'date') return day;
  const d = new Date(`${day}T09:00:00`);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}
