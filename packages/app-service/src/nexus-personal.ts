/**
 * Nexus persönlich (ADR-0085): Favoriten, Fälliges und Kartenanordnung der Startseite.
 * Reine Logik ohne Speicher- und Browserzugriff – der Dienst liest und schreibt die Einstellungen
 * als Workspace-Einstellung `nexus` (pro Gerät, in der Sicherung enthalten, nicht synchronisiert).
 */
import type { CalendarSource } from './calendar.ts';
import type { FieldDef, TableDef } from '@forge/definition';

export type FavoriteKind = 'record' | 'table' | 'dashboard';

export interface NexusFavorite {
  kind: FavoriteKind;
  appId: string;
  tableId?: string;
  recordId?: string;
  dashboardId?: string;
}

/** Eine Tabelle, deren Einträge unter „Fällig“ erscheinen. */
export interface DueSource {
  appId: string;
  tableId: string;
  /** Datums- oder Zeitpunktfeld, nach dem fällig ist. */
  dateFieldId: string;
  /** Ja/Nein- oder Auswahlfeld, das „erledigt“ bedeutet; ohne dieses Feld kein Abhaken. */
  doneFieldId?: string;
}

export const NEXUS_CARDS = ['favorites', 'due', 'notices', 'health', 'recent', 'apps'] as const;
export type NexusCardId = (typeof NEXUS_CARDS)[number];

export interface NexusSettings {
  favorites: NexusFavorite[];
  due: DueSource[];
  cards: { order: NexusCardId[]; hidden: NexusCardId[] };
  /** Kalenderquellen (ADR-0089); fehlt = Aufgabenquellen verwenden. Liest der Dienst (readCalendarSources). */
  calendar?: CalendarSource[];
}

export const MAX_FAVORITES = 50;
export const MAX_DUE_SOURCES = 20;
export const DUE_DAYS_DEFAULT = 7;
export const DUE_DAYS_MAX = 60;

export type DueBucket = 'overdue' | 'today' | 'soon';

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Liest gespeicherte Einstellungen tolerant: Unbekanntes fällt weg, fehlende Karten werden ergänzt. */
export function readNexusSettings(raw: unknown): NexusSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const favorites: NexusFavorite[] = [];
  for (const f of Array.isArray(o.favorites) ? o.favorites : []) {
    const fav = normalizeFavorite(f);
    if (fav && !favorites.some((x) => favoriteKey(x) === favoriteKey(fav))) favorites.push(fav);
  }
  const due: DueSource[] = [];
  for (const d of Array.isArray(o.due) ? o.due : []) {
    const r = (d ?? {}) as Record<string, unknown>;
    const appId = str(r.appId), tableId = str(r.tableId), dateFieldId = str(r.dateFieldId);
    if (!appId || !tableId || !dateFieldId || due.some((x) => x.appId === appId && x.tableId === tableId)) continue;
    const doneFieldId = str(r.doneFieldId);
    due.push({ appId, tableId, dateFieldId, ...(doneFieldId ? { doneFieldId } : {}) });
  }
  const c = (o.cards && typeof o.cards === 'object' ? o.cards : {}) as Record<string, unknown>;
  return { favorites: favorites.slice(0, MAX_FAVORITES), due: due.slice(0, MAX_DUE_SOURCES), cards: { order: cardOrder(c.order), hidden: cardList(c.hidden) } };
}

function cardList(v: unknown): NexusCardId[] {
  const out: NexusCardId[] = [];
  for (const x of Array.isArray(v) ? v : []) if ((NEXUS_CARDS as readonly unknown[]).includes(x) && !out.includes(x as NexusCardId)) out.push(x as NexusCardId);
  return out;
}

/** Vollständige Kartenreihenfolge: gespeicherte zuerst, danach neue Karten in Standardreihenfolge. */
export function cardOrder(v: unknown): NexusCardId[] {
  const out = cardList(v);
  for (const c of NEXUS_CARDS) if (!out.includes(c)) out.push(c);
  return out;
}

export function normalizeFavorite(v: unknown): NexusFavorite | null {
  const r = (v ?? {}) as Record<string, unknown>;
  const appId = str(r.appId);
  if (!appId) return null;
  if (r.kind === 'record') {
    const tableId = str(r.tableId), recordId = str(r.recordId);
    return tableId && recordId ? { kind: 'record', appId, tableId, recordId } : null;
  }
  if (r.kind === 'table') {
    const tableId = str(r.tableId);
    return tableId ? { kind: 'table', appId, tableId } : null;
  }
  if (r.kind === 'dashboard') {
    const dashboardId = str(r.dashboardId);
    return dashboardId ? { kind: 'dashboard', appId, dashboardId } : null;
  }
  return null;
}

/** Stabiler Schlüssel eines Favoriten (für Vergleich und Befehlsmenü). */
export function favoriteKey(f: NexusFavorite): string {
  if (f.kind === 'record') return `record:${f.appId}:${f.tableId}:${f.recordId}`;
  if (f.kind === 'table') return `table:${f.appId}:${f.tableId}`;
  return `dashboard:${f.appId}:${f.dashboardId}`;
}

/** Schaltet einen Favoriten um; neue Favoriten stehen vorne. Gibt die neue Liste und den neuen Zustand zurück. */
export function toggleFavoriteIn(list: readonly NexusFavorite[], f: NexusFavorite): { list: NexusFavorite[]; favorite: boolean } {
  const key = favoriteKey(f);
  if (list.some((x) => favoriteKey(x) === key)) return { list: list.filter((x) => favoriteKey(x) !== key), favorite: false };
  return { list: [f, ...list].slice(0, MAX_FAVORITES), favorite: true };
}

// ================= Fälliges =================

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Kalendertag + n Tage (yyyy-mm-dd), unabhängig von Sommerzeit. */
export function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Kalendertag eines Wertes: Datum unverändert, Zeitpunkt (UTC gespeichert) als lokaler Tag dieses Geräts. */
export function dayOf(value: unknown, type: 'date' | 'datetime'): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? localDay(new Date(ms)) : null;
}

/** Erster Moment nach dem Zeitfenster als Filtergrenze: Tag danach (Datum) bzw. dessen lokale Mitternacht in UTC (Zeitpunkt). */
export function dueUpperBound(today: string, days: number, type: 'date' | 'datetime'): string {
  const end = shiftDay(today, days + 1);
  if (type === 'date') return end;
  const [y, m, d] = end.split('-').map(Number);
  return new Date(y!, m! - 1, d!).toISOString();
}

/** Einordnung: überfällig (vor heute), heute, bald (bis heute + days). Außerhalb oder ohne Datum: null. */
export function dueBucket(day: string | null, today: string, days: number): DueBucket | null {
  if (!day) return null;
  if (day < today) return 'overdue';
  if (day === today) return 'today';
  return day <= shiftDay(today, days) ? 'soon' : null;
}

/** Auswahlwerte, die „erledigt“ bedeuten (nach Bezeichnung, ohne Groß-/Kleinschreibung und Akzente). */
const DONE_WORDS = new Set(['erledigt', 'fertig', 'abgeschlossen', 'abgehakt', 'geschlossen', 'bezahlt', 'gelesen', 'done', 'finished', 'completed', 'complete', 'closed', 'paid']);
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

export function isDoneLabel(label: string): boolean {
  return DONE_WORDS.has(fold(label));
}

export const isDateField = (f: FieldDef): boolean => !f.archived && (f.type === 'date' || f.type === 'datetime');

/** Wert, der beim Abhaken gesetzt wird: Ja bzw. die erste „erledigt“-Auswahl. Null, wenn das Feld nicht taugt. */
export function doneValue(f: FieldDef): true | string | null {
  if (f.archived) return null;
  if (f.type === 'boolean') return true;
  if (f.type === 'single_select') return f.options?.choices?.find((c) => !c.archived && isDoneLabel(c.label))?.id ?? null;
  return null;
}

/** Alle Werte, die als erledigt gelten (für den Filter „nicht erledigt“). */
export function doneValues(f: FieldDef): (true | string)[] {
  if (f.type === 'boolean') return [true];
  if (f.type === 'single_select') return (f.options?.choices ?? []).filter((c) => isDoneLabel(c.label)).map((c) => c.id);
  return [];
}

export function isDone(f: FieldDef | undefined, value: unknown): boolean {
  if (!f) return false;
  if (f.type === 'boolean') return value === true;
  return typeof value === 'string' && doneValues(f).includes(value);
}

/**
 * Vorschlag für eine Tabelle: erstes Datumsfeld (bevorzugt mit „fällig/termin/datum/frist“ im Namen)
 * und ein Erledigt-Feld (Ja/Nein oder Auswahl mit „erledigt“). Ohne Datumsfeld: null.
 */
export function suggestDueSource(appId: string, t: TableDef): DueSource | null {
  if (t.archived) return null;
  const dates = t.fields.filter(isDateField);
  if (!dates.length) return null;
  const prefer = /f(a|ä)llig|termin|frist|deadline|due|datum|wann/i;
  const date = dates.find((f) => prefer.test(f.label)) ?? dates[0]!;
  const done = t.fields.find((f) => !f.archived && f.type === 'single_select' && doneValue(f) !== null)
    ?? t.fields.find((f) => !f.archived && f.type === 'boolean' && /erledigt|fertig|done|abgeschlossen|bezahlt/i.test(f.label))
    ?? t.fields.find((f) => !f.archived && f.type === 'boolean');
  return { appId, tableId: t.id, dateFieldId: date.id, ...(done ? { doneFieldId: done.id } : {}) };
}

/** Prüft eine Quelle gegen die Tabelle; liefert eine Problembeschreibung oder null. */
export function dueSourceProblem(s: DueSource, t: TableDef | undefined): { code: 'nexus.due_field' | 'nexus.done_field' | 'nexus.due_table'; message: string } | null {
  if (!t || t.archived) return { code: 'nexus.due_table', message: 'Tabelle nicht gefunden' };
  const date = t.fields.find((f) => f.id === s.dateFieldId);
  if (!date || !isDateField(date)) return { code: 'nexus.due_field', message: `„${t.name}“: Fällig braucht ein Datums- oder Zeitpunktfeld` };
  if (s.doneFieldId) {
    const done = t.fields.find((f) => f.id === s.doneFieldId);
    if (!done || doneValue(done) === null) return { code: 'nexus.done_field', message: `„${t.name}“: Erledigt muss ein Ja/Nein-Feld oder eine Auswahl mit „erledigt“ sein` };
  }
  return null;
}
