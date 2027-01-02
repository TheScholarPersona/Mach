/**
 * Planung (ADR-0096, Jahr ADR-0097): Tag, Woche und Jahr über Aufgaben- und Kalenderquellen, Fokus des Tages, Verschieben.
 * Reine Logik ohne Speicher: Wochenbeginn, Zeiträume, gespeicherter Fokus, Zeitblöcke und neuer Wert beim Verschieben.
 * Fokus und Zeitblöcke liegen als Workspace-Einstellung `planning` (pro Gerät, in der Sicherung enthalten, nicht synchronisiert).
 */
import type { FieldDef, TableDef } from '@forge/definition';
import { isDoneLabel, shiftDay } from './nexus-personal.ts';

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

// ================= Zeitblöcke (ADR-0116) =================

/** Zeitblock: wann an diesem Tag an einem Eintrag gearbeitet wird. Höchstens einer je Eintrag und Tag. */
export interface PlanBlock extends PlanRef {
  /** Beginn HH:MM (Ortszeit). */
  at: string;
  minutes: number;
}

export const BLOCK_MIN_MINUTES = 5;
export const BLOCK_MAX_MINUTES = 12 * 60;
/** Höchstens so viele Zeitblöcke an einem Tag. */
export const BLOCKS_PER_DAY = 40;

/** Minuten seit Mitternacht aus HH:MM; null bei ungültiger Uhrzeit. */
export function clockMinutes(at: unknown): number | null {
  const m = typeof at === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(at) : null;
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Ein Zeitblock liegt ganz in einem Tag und dauert 5 Minuten bis 12 Stunden. */
export function blockProblem(b: { at: unknown; minutes: unknown }): string | null {
  const start = clockMinutes(b.at);
  if (start === null) return 'Ungültige Uhrzeit';
  const n = b.minutes;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < BLOCK_MIN_MINUTES || n > BLOCK_MAX_MINUTES) return 'Die Dauer liegt zwischen 5 Minuten und 12 Stunden';
  return start + n > 24 * 60 ? 'Der Zeitblock muss vor Mitternacht enden' : null;
}

/** Gespeicherte Zeitblöcke tolerant lesen, je Tag nach Beginn. Abgelegt je Tag und Eintrag: So überschreiben sich zwei Geräte nicht. */
export function readBlocks(raw: unknown): Record<string, PlanBlock[]> {
  const out: Record<string, PlanBlock[]> = {};
  const src = (raw as { blocks?: unknown } | undefined)?.blocks;
  if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
  for (const [day, entries] of Object.entries(src as Record<string, unknown>)) {
    if (!isDay(day) || !entries || typeof entries !== 'object' || Array.isArray(entries)) continue;
    const list: PlanBlock[] = [];
    for (const [recordId, x] of Object.entries(entries as Record<string, unknown>)) {
      const r = (x ?? {}) as Record<string, unknown>;
      const appId = str(r.appId), tableId = str(r.tableId), at = str(r.at);
      if (!appId || !tableId || !at || blockProblem({ at, minutes: r.minutes })) continue;
      list.push({ appId, tableId, recordId, at, minutes: r.minutes as number });
    }
    if (list.length) out[day] = list.sort((a, b) => (a.at !== b.at ? (a.at < b.at ? -1 : 1) : a.recordId < b.recordId ? -1 : 1)).slice(0, BLOCKS_PER_DAY);
  }
  return out;
}

/** Änderung der Einstellung `planning.blocks`: nur dieser Eintrag; gespeicherte Tage, die länger als 14 Tage zurückliegen, fallen weg. */
export function blockPatch(storedDays: readonly string[], day: string, ref: PlanRef, block: { at: string; minutes: number } | null, today: string): Record<string, Record<string, object | null> | null> {
  const keepFrom = shiftDay(today, -FOCUS_KEEP_DAYS);
  return {
    ...Object.fromEntries(storedDays.filter((d) => d < keepFrom && d !== day).map((d) => [d, null])),
    [day]: { [ref.recordId]: block && { appId: ref.appId, tableId: ref.tableId, at: block.at, minutes: block.minutes } },
  };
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

// ================= Jahresplanung: Zielquellen (ADR-0097) =================

/** Eine Tabelle mit Zielen: Zieltermin, optional Fortschritt (0–100 bzw. Prozent) und Erreicht-Feld. */
export interface GoalSource {
  appId: string;
  tableId: string;
  dateFieldId: string;
  progressFieldId?: string;
  doneFieldId?: string;
}

export const MAX_GOAL_SOURCES = 10;
/** Höchstens so viele Ziele je Quelle in einem Jahr. */
export const GOALS_PER_SOURCE = 200;

const GOAL_DONE_WORDS = new Set(['erreicht', 'achieved', 'reached']);
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
const isDateType = (f: FieldDef) => !f.archived && (f.type === 'date' || f.type === 'datetime');
const isProgressType = (f: FieldDef) => !f.archived && (f.type === 'integer' || f.type === 'decimal' || f.type === 'percent');

/** Auswahlwerte, die als erreicht gelten: „Erreicht“ und alle Erledigt-Wörter (ADR-0085). */
export function goalDoneValues(f: FieldDef): (true | string)[] {
  if (f.archived) return [];
  if (f.type === 'boolean') return [true];
  if (f.type === 'single_select') return (f.options?.choices ?? []).filter((c) => GOAL_DONE_WORDS.has(fold(c.label)) || isDoneLabel(c.label)).map((c) => c.id);
  return [];
}

export function readGoalSources(raw: unknown): GoalSource[] {
  if (!Array.isArray(raw)) return [];
  const out: GoalSource[] = [];
  for (const x of raw) {
    const r = (x ?? {}) as Record<string, unknown>;
    const appId = str(r.appId), tableId = str(r.tableId), dateFieldId = str(r.dateFieldId);
    if (!appId || !tableId || !dateFieldId || out.some((s) => s.appId === appId && s.tableId === tableId)) continue;
    const progressFieldId = str(r.progressFieldId), doneFieldId = str(r.doneFieldId);
    out.push({ appId, tableId, dateFieldId, ...(progressFieldId ? { progressFieldId } : {}), ...(doneFieldId ? { doneFieldId } : {}) });
  }
  return out.slice(0, MAX_GOAL_SOURCES);
}

export function goalSourceProblem(s: GoalSource, t: TableDef | undefined): { code: 'planning.goal_table' | 'planning.goal_date' | 'planning.goal_progress' | 'planning.goal_done'; message: string } | null {
  if (!t || t.archived) return { code: 'planning.goal_table', message: 'Tabelle nicht gefunden' };
  const date = t.fields.find((f) => f.id === s.dateFieldId);
  if (!date || !isDateType(date)) return { code: 'planning.goal_date', message: `„${t.name}“: Der Zieltermin muss ein Datums- oder Zeitpunktfeld sein` };
  if (s.progressFieldId) {
    const p = t.fields.find((f) => f.id === s.progressFieldId);
    if (!p || !isProgressType(p)) return { code: 'planning.goal_progress', message: `„${t.name}“: Fortschritt muss eine Zahl oder ein Prozentfeld sein` };
  }
  if (s.doneFieldId) {
    const d = t.fields.find((f) => f.id === s.doneFieldId);
    if (!d || !goalDoneValues(d).length) return { code: 'planning.goal_done', message: `„${t.name}“: Erreicht muss ein Ja/Nein-Feld oder eine Auswahl mit „erreicht“ bzw. „erledigt“ sein` };
  }
  return null;
}

/** Vorschlag für eine Tabelle: Zieltermin, Fortschritt und Erreicht-Feld; null ohne Datumsfeld. */
export function suggestGoalSource(appId: string, t: TableDef): GoalSource | null {
  if (t.archived) return null;
  const dates = t.fields.filter(isDateType);
  if (!dates.length) return null;
  const date = dates.find((f) => /ziel|termin|f(a|ä)llig|deadline|due|ende|bis/i.test(f.label)) ?? dates[0]!;
  const progress = t.fields.filter(isProgressType).find((f) => /fortschritt|progress|%|erreicht/i.test(f.label));
  const done = t.fields.find((f) => f.type === 'single_select' && goalDoneValues(f).length) ?? t.fields.find((f) => f.type === 'boolean' && /erreicht|erledigt|done|abgeschlossen/i.test(f.label));
  return { appId, tableId: t.id, dateFieldId: date.id, ...(progress ? { progressFieldId: progress.id } : {}), ...(done ? { doneFieldId: done.id } : {}) };
}

/** Sieht eine Tabelle nach Zielen aus (Name)? Dann wird sie im Dialog vorgeschlagen. */
export const looksLikeGoals = (t: TableDef): boolean => /ziel|goal|meilenstein|milestone|okr|vorhaben/i.test(t.name);

/**
 * Fortschritt in ganzen Prozent (0–100) aus dem kanonischen Wert: Ganzzahl und Dezimalzahl als Prozentzahl,
 * Prozentfeld als Anteil (skaliert). Ohne Gleitkomma; null bei leerem oder unpassendem Wert.
 */
export function progressPercent(value: unknown, type: string, scale: number): number | null {
  const clamp = (n: number) => Math.max(0, Math.min(100, n));
  if (value === null || value === undefined) return null;
  if (type === 'integer') return typeof value === 'number' && Number.isFinite(value) ? clamp(Math.trunc(value)) : null;
  if (typeof value !== 'bigint') return null;
  const unit = 10n ** BigInt(Math.max(0, scale));
  const pct = type === 'percent' ? (value * 100n) / unit : value / unit;
  return clamp(Number(pct < -1n ? -1n : pct > 101n ? 101n : pct));
}

/** Quartal (1–4) eines Kalendertags. */
export const quarterOf = (day: string): 1 | 2 | 3 | 4 => (Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1) as 1 | 2 | 3 | 4;
