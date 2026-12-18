/**
 * Planung (ADR-0096): Tag und Woche über Aufgaben- und Kalenderquellen, Fokus des Tages, Verschieben.
 * Reine Logik ohne Speicher: Wochenbeginn, Zeiträume, gespeicherter Fokus und neuer Wert beim Verschieben.
 * Der Fokus liegt als Workspace-Einstellung `planning` (pro Gerät, in der Sicherung enthalten, nicht synchronisiert).
 */
import { shiftDay } from './nexus-personal.ts';

/** Höchstens so viele Fokus-Einträge je Tag. */
export const FOCUS_MAX = 3;
/** Fokus älterer Tage wird nach so vielen Tagen verworfen. */
export const FOCUS_KEEP_DAYS = 14;
/** Höchstens so viele Tage mit gespeichertem Fokus. */
export const FOCUS_DAYS_MAX = 60;

export interface PlanRef {
  appId: string;
  tableId: string;
  recordId: string;
}

export interface PlanningSettings {
  /** Fokus je Kalendertag (yyyy-mm-dd), höchstens drei Einträge. */
  focus: Record<string, PlanRef[]>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Gültiger Kalendertag yyyy-mm-dd. */
export function isDay(day: unknown): day is string {
  return typeof day === 'string' && DAY.test(day) && shiftDay(day, 0) === day;
}

export const sameRef = (a: PlanRef, b: PlanRef): boolean => a.appId === b.appId && a.tableId === b.tableId && a.recordId === b.recordId;

/** Montag der Woche eines Tages (ISO-Woche). */
export function weekStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const wd = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay(); // 0 = Sonntag
  return shiftDay(day, -((wd + 6) % 7));
}

/** Tage eines Zeitraums ab `from` (1 = Tag, 7 = Woche). */
export function planDays(from: string, days: 1 | 7): string[] {
  return Array.from({ length: days }, (_, i) => shiftDay(from, i));
}

export function planRangeProblem(from: unknown, days: unknown): string | null {
  if (!isDay(from)) return 'Ungültiger Tag';
  if (days !== 1 && days !== 7) return 'Nur Tag (1) oder Woche (7)';
  return null;
}

function readRefs(raw: unknown): PlanRef[] {
  if (!Array.isArray(raw)) return [];
  const out: PlanRef[] = [];
  for (const x of raw) {
    const r = (x ?? {}) as Record<string, unknown>;
    const appId = str(r.appId), tableId = str(r.tableId), recordId = str(r.recordId);
    if (!appId || !tableId || !recordId) continue;
    const ref = { appId, tableId, recordId };
    if (!out.some((o) => sameRef(o, ref))) out.push(ref);
  }
  return out.slice(0, FOCUS_MAX);
}

/** Gespeicherte Planung tolerant lesen. */
export function readPlanning(raw: unknown): PlanningSettings {
  const focus: Record<string, PlanRef[]> = {};
  const src = (raw as { focus?: unknown } | undefined)?.focus;
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    for (const [day, refs] of Object.entries(src as Record<string, unknown>)) {
      if (!isDay(day)) continue;
      const list = readRefs(refs);
      if (list.length) focus[day] = list;
    }
  }
  return { focus };
}

/** Setzt den Fokus eines Tages und verwirft Tage, die länger als 14 Tage zurückliegen (und zu viele Tage). */
export function withFocus(p: PlanningSettings, day: string, refs: readonly PlanRef[], today: string): PlanningSettings {
  const focus: Record<string, PlanRef[]> = {};
  const keepFrom = shiftDay(today, -FOCUS_KEEP_DAYS);
  for (const [d, list] of Object.entries(p.focus)) if (d >= keepFrom && d !== day) focus[d] = list;
  const list = readRefs(refs);
  if (list.length) focus[day] = list;
  const days = Object.keys(focus).sort();
  for (const d of days.slice(0, Math.max(0, days.length - FOCUS_DAYS_MAX))) delete focus[d];
  return { focus };
}

/**
 * Neuer Wert für das Fälligkeitsfeld beim Verschieben auf `day`: Datum unverändert; bei Zeitpunkten bleibt die lokale Uhrzeit
 * des bisherigen Werts, sonst 9 Uhr Ortszeit. null = Datum entfernen („ohne Datum“).
 */
export function rescheduleValue(current: unknown, day: string | null, type: 'date' | 'datetime'): string | null {
  if (day === null) return null;
  if (type === 'date') return day;
  const prev = typeof current === 'string' ? new Date(current) : null;
  const ok = prev && Number.isFinite(prev.getTime());
  const [y, m, d] = day.split('-').map(Number);
  const at = new Date(y!, m! - 1, d!, ok ? prev.getHours() : 9, ok ? prev.getMinutes() : 0);
  return at.toISOString();
}
