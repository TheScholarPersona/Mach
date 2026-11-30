/**
 * Zeitstrahl (Stufe G2): Einträge nach Kalendertag gruppieren und kurz hintereinander folgende Änderungen
 * desselben Eintrags zusammenfassen. Rein und deterministisch (Zeit und Zeitzone werden übergeben).
 */

export interface TimelineLike {
  at: string;
  kind: string;
  tableId: string | null;
  recordId: string | null;
  fields: { id: string; label: string }[];
}

export type MergedEntry<T extends TimelineLike> = T & {
  /** Zahl zusammengefasster Änderungen (1 = einzeln). */
  count: number;
  /** Ältester Zeitpunkt der Gruppe. */
  firstAt: string;
};

export interface TimelineDay<T extends TimelineLike> {
  /** Lokales Datum JJJJ-MM-TT. */
  key: string;
  label: string;
  entries: MergedEntry<T>[];
}

/** Änderungen desselben Eintrags innerhalb dieses Abstands werden zusammengefasst. */
export const MERGE_WINDOW_MS = 30 * 60 * 1000;

const DAY_FMT = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Lokaler Kalendertag; `tzOffsetMinutes` wie Date#getTimezoneOffset (UTC − lokal, z. B. −60 für MEZ). */
export function localDayKey(ms: number, tzOffsetMinutes: number): string {
  return new Date(ms - tzOffsetMinutes * 60_000).toISOString().slice(0, 10);
}

export function dayLabel(key: string, now: number, tzOffsetMinutes: number): string {
  const today = localDayKey(now, tzOffsetMinutes);
  if (key === today) return 'Heute';
  if (key === localDayKey(Date.parse(`${today}T12:00:00Z`) - 86_400_000, 0)) return 'Gestern';
  const d = Date.parse(`${key}T12:00:00Z`);
  return Number.isNaN(d) ? key : DAY_FMT.format(d);
}

/** Erwartet Einträge neueste zuerst (wie vom Dienst geliefert). */
export function groupTimeline<T extends TimelineLike>(items: readonly T[], now: number, tzOffsetMinutes: number): TimelineDay<T>[] {
  const days: TimelineDay<T>[] = [];
  let last: MergedEntry<T> | null = null;
  let lastDay = '';
  for (const it of items) {
    const ms = Date.parse(it.at);
    const key = Number.isNaN(ms) ? '0000-00-00' : localDayKey(ms, tzOffsetMinutes);
    if (
      last &&
      key === lastDay &&
      it.kind === 'record.update' &&
      last.kind === 'record.update' &&
      it.recordId !== null &&
      it.recordId === last.recordId &&
      it.tableId === last.tableId &&
      Date.parse(last.firstAt) - ms <= MERGE_WINDOW_MS
    ) {
      last.count++;
      last.firstAt = it.at;
      const have = new Set(last.fields.map((f) => f.id));
      last.fields = [...last.fields, ...it.fields.filter((f) => !have.has(f.id))];
      continue;
    }
    if (key !== lastDay) {
      days.push({ key, label: dayLabel(key, now, tzOffsetMinutes), entries: [] });
      lastDay = key;
    }
    last = { ...it, fields: [...it.fields], count: 1, firstAt: it.at };
    days[days.length - 1]!.entries.push(last);
  }
  return days;
}
