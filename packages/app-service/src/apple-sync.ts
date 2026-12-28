/**
 * Zweiseitiger Abgleich mit Apple Kalender, Erinnerungen und Kontakten (ADR-0106) – reine Logik ohne Netz, Speicher und Browser.
 *
 * Das Hilfsprogramm auf dem Mac (cuong-os-apple.mjs) liefert und schreibt Einträge; hier wird entschieden, was auf welcher Seite
 * geändert wird: Dreiwege-Vergleich je Feld gegen den zuletzt abgeglichenen Stand (`base`). Beide Seiten werden dafür in dieselbe
 * Form gebracht (`Shared`), und zwar in der Genauigkeit des Feldes in CUONG OS: Ein reines Datumsfeld verliert die Uhrzeit nicht,
 * sondern lässt sie auf der Apple-Seite stehen.
 */
import { err, forgeError, newId, ok, type RandomSource, type Result } from '@forge/foundation';
import { fieldType, type FieldSpec, type JsonCell } from '@forge/field-types';
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';
import { doneValue, isDone, isDateField, shiftDay } from './nexus-personal.ts';

export type AppleKind = 'event' | 'reminder' | 'contact';
export const APPLE_KINDS: readonly AppleKind[] = ['event', 'reminder', 'contact'];
/** both = beide Richtungen; import = nur von Apple hierher; export = nur von hier zu Apple. */
export type AppleDirection = 'both' | 'import' | 'export';

/** Eintrag, wie ihn das Hilfsprogramm liefert: ganztägig = Kalendertag (Ende = letzter Tag), sonst Zeitpunkt in UTC. */
export interface AppleItem {
  id: string;
  listId: string;
  title: string;
  notes: string;
  location: string;
  allDay: boolean;
  start: string | null;
  end: string | null;
  done: boolean;
  /** 0 = keine, 1 = hoch, 5 = mittel, 9 = niedrig. */
  priority: number;
  /** Letzte Änderung; '' = unbekannt (Kontakte: macOS gibt keinen Zeitpunkt heraus). */
  modified: string;
  recurring: boolean;
  /** Nur lesen: Vorkommen einer Terminserie oder Termin mit Teilnehmern (sonst verschickte macOS Einladungen und Absagen). */
  locked: boolean;
  // Nur Kontakte; `title` ist dort „Vorname Nachname“, sonst die Firma
  given?: string;
  family?: string;
  company?: string;
  phone?: string;
  email?: string;
  birthday?: string | null;
}

export const APPLE_FIELD_KEYS = ['title', 'start', 'end', 'time', 'allDay', 'location', 'notes', 'done', 'priority', 'company', 'phone', 'email', 'birthday', 'list'] as const;
export type AppleFieldKey = (typeof APPLE_FIELD_KEYS)[number];
/** Zuordnung Bedeutung → Feld der Tabelle. */
export type AppleFields = { title: string } & Partial<Record<AppleFieldKey, string>>;
export type SharedKey = Exclude<AppleFieldKey, 'list'>;
export type SharedValue = string | boolean | null;
export type Shared = Partial<Record<SharedKey, SharedValue>>;

export interface AppleLink {
  id: string;
  kind: AppleKind;
  listId: string;
  /** Name beim Verbinden; steht als Wert im Feld „Kalender“ bzw. „Liste“. */
  listTitle: string;
  writable: boolean;
  appId: string;
  tableId: string;
  fields: AppleFields;
  direction: AppleDirection;
}

export interface AppleConflict {
  linkId: string;
  title: string;
  /** Bezeichnung des Feldes in CUONG OS. */
  field: string;
  /** Welche Seite gilt. */
  kept: 'cuong' | 'apple';
  lost: SharedValue;
}

export interface AppleLinkReport {
  linkId: string;
  listTitle: string;
  createdHere: number;
  updatedHere: number;
  deletedHere: number;
  createdThere: number;
  updatedThere: number;
  deletedThere: number;
  /** Hier geändert, aber bei Apple nur lesbar (Serie, Termin mit Teilnehmern, abonnierter Kalender): nicht übertragen. */
  readOnly: number;
  problems: string[];
}

export interface AppleReport {
  at: string;
  executed: boolean;
  links: AppleLinkReport[];
  conflicts: AppleConflict[];
  /** Ungewöhnlich viele Löschungen: nichts ausgeführt, erst bestätigen. */
  confirmDeletes?: { here: number; there: number };
  txIds: string[];
}

export interface AppleSettings {
  url: string;
  token: string;
  enabled: boolean;
  links: AppleLink[];
  /** App, die beim Verbinden angelegt wurde (Ziel für weitere Kalender und Listen). */
  appId?: string;
  /** App „Kontakte“, ebenso. */
  contactsAppId?: string;
  lastReport?: AppleReport;
  lastError?: string;
}

export interface AppleLists {
  access: Record<AppleKind, string>;
  event: { id: string; title: string; writable: boolean }[];
  reminder: { id: string; title: string; writable: boolean }[];
  contact: { id: string; title: string; writable: boolean }[];
}

export const APPLE_DEFAULT_URL = 'http://127.0.0.1:8790';
/** Zeitfenster um heute: Termine so weit zurück und voraus; Vorkommen von Serien nur bis SERIES Tage. */
export const APPLE_PAST_DAYS = 30;
export const APPLE_FUTURE_DAYS = 365;
export const APPLE_SERIES_DAYS = 90;
export const APPLE_MAX_LINKS = 30;
/** Höchstens so viele Einträge je Tabelle nehmen am Abgleich teil. */
export const APPLE_MAX_RECORDS = 10_000;
/** So viele Änderungen je Aufruf des Hilfsprogramms. */
export const APPLE_BATCH = 100;
/** Ab so vielen Löschungen in einem Durchgang wird nachgefragt. */
export const APPLE_DELETE_LIMIT = 10;
export const UNTITLED = '(ohne Titel)';
const MAX_CONFLICTS = 50;

// ---------- Einstellungen und Antworten lesen ----------

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function readAppleSettings(raw: unknown): AppleSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const links: AppleLink[] = [];
  for (const x of Array.isArray(o.links) ? o.links : []) {
    const l = (x ?? {}) as Partial<AppleLink>;
    if (!str(l.id) || !str(l.listId) || !str(l.appId) || !str(l.tableId) || !str(l.fields?.title) || !APPLE_KINDS.includes(l.kind as AppleKind)) continue;
    links.push({ id: l.id!, kind: l.kind as AppleKind, listId: l.listId!, listTitle: str(l.listTitle), writable: l.writable !== false, appId: l.appId!, tableId: l.tableId!, fields: l.fields!, direction: l.direction === 'import' || l.direction === 'export' ? l.direction : 'both' });
  }
  const report = o.lastReport as AppleReport | undefined;
  return {
    url: str(o.url),
    token: str(o.token),
    enabled: o.enabled === true,
    links: links.slice(0, APPLE_MAX_LINKS),
    ...(str(o.appId) ? { appId: str(o.appId) } : {}),
    ...(str(o.contactsAppId) ? { contactsAppId: str(o.contactsAppId) } : {}),
    ...(report && Array.isArray(report.links) ? { lastReport: report } : {}),
    ...(str(o.lastError) ? { lastError: str(o.lastError) } : {}),
  };
}

const bad = (what: string) => err(forgeError('apple.format', `Das Hilfsprogramm antwortet unerwartet (${what})`));

export function parseAppleLists(json: unknown): Result<AppleLists> {
  const j = (json ?? {}) as Record<string, unknown>;
  const access = (j.access ?? {}) as Record<string, unknown>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x) => str(x?.id)).map((x) => ({ id: str(x.id), title: str(x.title) || UNTITLED, writable: x.writable !== false })) : []);
  if (!j.access) return bad('keine Liste der Kalender');
  return ok({ access: { event: str(access.event), reminder: str(access.reminder), contact: str(access.contact) }, event: list(j.event), reminder: list(j.reminder), contact: list(j.contact) });
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Einträge des Hilfsprogramms sind fremde Daten: nur bekannte Felder in erwarteter Form übernehmen. */
export function parseAppleItems(json: unknown, kind: AppleKind): Result<{ items: AppleItem[]; truncated: boolean }> {
  const j = (json ?? {}) as { items?: unknown; truncated?: unknown };
  if (!Array.isArray(j.items)) return bad('keine Einträge');
  const items: AppleItem[] = [];
  for (const x of j.items as Record<string, unknown>[]) {
    const allDay = x?.allDay === true;
    const when = (v: unknown): string | null => (typeof v !== 'string' ? null : allDay ? (DAY.test(v) ? v : null) : Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null);
    const start = when(x?.start);
    if (!str(x?.id) || (kind === 'event' && !start)) return bad('unvollständiger Eintrag');
    items.push({
      id: str(x.id), listId: str(x.listId), title: str(x.title).slice(0, 1000), notes: str(x.notes), location: str(x.location), allDay: start ? allDay : true, start,
      end: kind === 'event' ? (when(x.end) ?? start) : null, done: x.done === true, priority: Number(x.priority) || 0, modified: str(x.modified), recurring: x.recurring === true, locked: x.locked === true,
      ...(kind === 'contact' ? { given: str(x.given).slice(0, 200), family: str(x.family).slice(0, 200), company: str(x.company).slice(0, 300), phone: str(x.phone).slice(0, 60), email: str(x.email).slice(0, 254), birthday: DAY.test(str(x.birthday)) ? str(x.birthday) : null } : {}),
    });
  }
  return ok({ items, truncated: j.truncated === true });
}

// ---------- Tage und Zeitpunkte (Zeitzone dieses Geräts) ----------

const pad = (n: number) => String(n).padStart(2, '0');
export const dayOfInstant = (iso: string): string => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const timeOfInstant = (iso: string): string => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const instantOf = (day: string, time = '00:00'): string => {
  const [y, m, d] = day.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return new Date(y!, m! - 1, d!, h!, mi!).toISOString();
};
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const dayOf = (v: string): string => (DAY.test(v) ? v : dayOfInstant(v));

// ---------- Felder zuordnen ----------

const field = (t: TableDef, id: string | undefined): FieldDef | undefined => (id ? t.fields.find((f) => f.id === id && !f.archived) : undefined);
const specOf = (f: FieldDef): FieldSpec => ({ type: f.type, ...(f.options ? { options: f.options } : {}) }) as FieldSpec;
const TEXT = new Set(['text', 'long_text']);
const PRIORITY = [
  { value: 'high', apple: 1, re: /^(hoch|high|dringend|wichtig|a)$/i },
  { value: 'medium', apple: 5, re: /^(mittel|normal|medium|b)$/i },
  { value: 'low', apple: 9, re: /^(niedrig|gering|low|c)$/i },
] as const;
const priorityChoice = (f: FieldDef, value: SharedValue): string | null => {
  const p = PRIORITY.find((x) => x.value === value);
  return p ? (f.options?.choices?.find((c) => !c.archived && p.re.test(c.label.trim()))?.id ?? null) : null;
};

const ALLOWED: Record<AppleFieldKey, (f: FieldDef) => boolean> = {
  title: (f) => f.type === 'text',
  start: isDateField,
  end: isDateField,
  time: (f) => f.type === 'time',
  allDay: (f) => f.type === 'boolean',
  location: (f) => TEXT.has(f.type),
  notes: (f) => TEXT.has(f.type),
  done: (f) => doneValue(f) !== null,
  priority: (f) => f.type === 'single_select' && priorityChoice(f, 'high') !== null,
  company: (f) => f.type === 'text',
  phone: (f) => f.type === 'phone' || f.type === 'text',
  email: (f) => f.type === 'email' || f.type === 'text',
  birthday: (f) => f.type === 'date',
  list: (f) => f.type === 'text',
};
/** Welche Bedeutungen es je Art gibt. */
export const APPLE_KEYS: Record<AppleKind, readonly AppleFieldKey[]> = {
  event: ['title', 'start', 'end', 'allDay', 'location', 'notes', 'list'],
  reminder: ['title', 'start', 'time', 'done', 'priority', 'notes', 'list'],
  contact: ['title', 'company', 'phone', 'email', 'birthday', 'list'],
};
/** Bezeichnungen für Meldungen (Dativ Plural). */
export const APPLE_KIND_DATIVE: Record<AppleKind, string> = { event: 'Terminen', reminder: 'Erinnerungen', contact: 'Kontakten' };
/** Name des Textfeldes, das die Herkunft zeigt. */
export const APPLE_LIST_LABEL: Record<AppleKind, string> = { event: 'Kalender', reminder: 'Liste', contact: 'Adressbuch' };

/** Vorschlag für eine vorhandene Tabelle; null, wenn sie nicht passt (Termine brauchen ein Datum, Erinnerungen ein Erledigt-Feld oder Datum, Kontakte Telefon oder E-Mail). */
export function suggestAppleFields(kind: AppleKind, t: TableDef): AppleFields | null {
  if (t.archived) return null;
  const live = t.fields.filter((f) => !f.archived);
  const primary = field(t, t.primaryFieldId);
  if (!primary || primary.type !== 'text') return null;
  const pick = (key: AppleFieldKey, re: RegExp, fallback = false): string | undefined => {
    const fits = live.filter((f) => f.id !== primary.id && ALLOWED[key](f));
    return (fits.find((f) => re.test(f.label)) ?? (fallback ? fits[0] : undefined))?.id;
  };
  if (kind === 'contact') {
    const typed = (type: string, key: AppleFieldKey, re: RegExp) => live.find((f) => f.type === type)?.id ?? pick(key, re);
    const phone = typed('phone', 'phone', /telefon|mobil|handy|phone/i), email = typed('email', 'email', /e-?mail/i);
    if (!phone && !email) return null;
    const some = { title: primary.id, company: pick('company', /firma|unternehmen|organisation|company/i), phone, email, birthday: pick('birthday', /geburt|birth/i), list: pick('list', /^adressbuch$/i) };
    return Object.fromEntries(Object.entries(some).filter(([, v]) => v)) as AppleFields;
  }
  const start = pick('start', /beginn|start|f(a|ä)llig|termin|frist|datum|wann|due/i, true);
  const done = pick('done', /erledigt|fertig|status|done/i, true);
  if (kind === 'event' ? !start : !start && !done) return null;
  const endId = live.find((f) => isDateField(f) && f.id !== start && /ende|bis|end\b/i.test(f.label))?.id;
  const all: Partial<Record<AppleFieldKey, string | undefined>> = {
    title: primary.id, start, notes: pick('notes', /notiz|beschreibung|inhalt|notes|description/i, true),
    ...(kind === 'event' ? { end: endId, allDay: pick('allDay', /ganzt|all.?day/i), location: pick('location', /ort|raum|adresse|location/i) } : { time: pick('time', /uhr|zeit|time/i, true), done, priority: pick('priority', /priorit/i, true) }),
    list: pick('list', kind === 'event' ? /^kalender$/i : /^liste$/i),
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v)) as AppleFields;
}

export function appleFieldsProblem(kind: AppleKind, fields: AppleFields, t: TableDef | undefined): string | null {
  if (!t || t.archived) return 'Die Tabelle gibt es nicht mehr';
  for (const [key, id] of Object.entries(fields) as [AppleFieldKey, string][]) {
    if (!APPLE_KEYS[kind].includes(key)) return `„${key}“ gibt es bei ${APPLE_KIND_DATIVE[kind]} nicht`;
    const f = field(t, id);
    if (!f || !ALLOWED[key](f)) return `Ein zugeordnetes Feld der Tabelle „${t.name}“ fehlt oder passt nicht mehr (${key})`;
  }
  if (!fields.title) return 'Ein Textfeld für den Titel fehlt';
  if (kind === 'event' && !fields.start) return 'Termine brauchen ein Datums- oder Zeitpunktfeld für den Beginn';
  const required = t.fields.filter((f) => f.required && !f.archived && f.default === undefined && !Object.values(fields).includes(f.id));
  if (required.length) return `Pflichtfeld „${required[0]!.label}“ der Tabelle „${t.name}“ kommt bei Apple nicht vor`;
  return null;
}

// ---------- Beide Seiten in dieselbe Form bringen ----------

/** Wert so, wie ihn das Feld nach dem Speichern zurückgibt; Unpassendes wird leer. */
function canon(f: FieldDef, v: JsonCell): JsonCell {
  if (v === null || v === '') return null;
  const m = fieldType(f.type);
  const r = m.fromJson(v, specOf(f));
  return r.ok && r.value !== null ? m.toJson(r.value, specOf(f)) : null;
}

const mappedKeys = (link: AppleLink): SharedKey[] => APPLE_KEYS[link.kind].filter((k): k is SharedKey => k !== 'list' && !!link.fields[k]);

/** Apple-Eintrag in der Genauigkeit der zugeordneten Felder. */
export function sharedFromApple(item: AppleItem, link: AppleLink, t: TableDef): Shared {
  const out: Shared = {};
  for (const k of mappedKeys(link)) {
    const f = field(t, link.fields[k]);
    if (!f) continue;
    const when = (v: string | null): string | null => (v === null ? null : f.type === 'date' ? dayOf(v) : item.allDay ? instantOf(v) : v);
    switch (k) {
      case 'title': out.title = (canon(f, item.title.replace(/\s+/g, ' ').trim()) as string | null) ?? UNTITLED; break;
      case 'notes': out.notes = canon(f, item.notes) as string | null; break;
      case 'location': out.location = canon(f, item.location) as string | null; break;
      case 'start': out.start = canon(f, when(item.start)) as string | null; break;
      case 'end': out.end = canon(f, when(item.end)) as string | null; break;
      case 'time': out.time = item.allDay || !item.start ? null : timeOfInstant(item.start); break;
      case 'allDay': out.allDay = item.allDay; break;
      case 'done': out.done = item.done; break;
      case 'company': case 'phone': case 'email': case 'birthday': {
        // Was das Feld nicht annimmt (Kurzwahl, unvollständige Adresse), bleibt bei Apple und erscheint hier leer
        const m = fieldType(f.type), r = m.parse(item[k] ?? null, specOf(f), { locale: 'de-DE' });
        out[k] = r.ok && r.value !== null ? (m.toJson(r.value, specOf(f)) as string) : null;
        break;
      }
      case 'priority': {
        const p = item.priority === 0 ? null : item.priority < 5 ? 'high' : item.priority === 5 ? 'medium' : 'low';
        out.priority = priorityChoice(f, p) ? p : null;
      }
    }
  }
  return out;
}

/** Eintrag aus CUONG OS (JSON-Werte je Feld) in derselben Form. */
export function sharedFromRecord(values: Readonly<Record<string, JsonCell>>, link: AppleLink, t: TableDef): Shared {
  const out: Shared = {};
  for (const k of mappedKeys(link)) {
    const f = field(t, link.fields[k]);
    if (!f) continue;
    const v = values[f.id] ?? null;
    if (k === 'done') out.done = isDone(f, v);
    else if (k === 'allDay') out.allDay = v === true;
    else if (k === 'time') out.time = typeof v === 'string' ? v.slice(0, 5) : null;
    else if (k === 'priority') out.priority = PRIORITY.find((p) => typeof v === 'string' && priorityChoice(f, p.value) === v)?.value ?? null;
    else out[k] = typeof v === 'string' && v !== '' ? v : null;
  }
  // Eine Uhrzeit ohne Datum gibt es bei Apple nicht: hier stehen lassen, nicht vergleichen
  if (out.time && !out.start) out.time = null;
  return out;
}

/** Geänderte gemeinsame Werte → JSON-Werte der Felder. */
export function recordPatch(patch: Shared, link: AppleLink, t: TableDef, current: Readonly<Record<string, JsonCell>> = {}): Record<string, JsonCell> {
  const out: Record<string, JsonCell> = {};
  for (const [k, v] of Object.entries(patch) as [SharedKey, SharedValue][]) {
    const f = field(t, link.fields[k]);
    if (!f) continue;
    if (k === 'done' && f.type === 'single_select') {
      if (v === true) out[f.id] = doneValue(f) as string;
      else if (isDone(f, current[f.id]) || current[f.id] === undefined) out[f.id] = (f.options?.choices ?? []).find((c) => !c.archived && !isDone(f, c.id))?.id ?? null;
    } else if (k === 'priority') out[f.id] = priorityChoice(f, v);
    else out[f.id] = v as JsonCell;
  }
  return out;
}

/** „Vorname Nachname“ in zwei Felder: am unveränderten Teil ausgerichtet, sonst am letzten Leerzeichen samt „von“, „van“, „de“ … */
export function splitName(name: string, cur: Pick<AppleItem, 'given' | 'family'> | null): { given: string; family: string } {
  const n = name.replace(/\s+/g, ' ').trim();
  if (cur?.given && n.startsWith(`${cur.given} `)) return { given: cur.given, family: n.slice(cur.given.length + 1) };
  if (cur?.family && n.endsWith(` ${cur.family}`)) return { given: n.slice(0, -cur.family.length - 1), family: cur.family };
  const m = /^(.+?) ((?:(?:von|vom|van|de|der|den|zu|zur|zum|ten|ter|la|le|di|da|dos|du|el|al|bin) )*[^ ]+)$/i.exec(n);
  return m ? { given: m[1]!, family: m[2]! } : { given: n, family: '' };
}

/** Änderung für das Hilfsprogramm: nur, was sich geändert hat; was das Feld nicht ausdrücken kann (Uhrzeit, Dauer), bleibt bei Apple stehen. */
export function appleChange(link: AppleLink, t: TableDef, cur: AppleItem | null, next: Shared, changed: ReadonlySet<SharedKey>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const touched = (k: SharedKey) => k in next && (cur ? changed.has(k) : next[k] !== null);
  if (link.kind === 'contact') {
    const name = String(next.title ?? '') || UNTITLED;
    // Firma ohne Ansprechpartner: der Name ist die Firma
    const company = cur ? !cur.given && !cur.family : !!next.company && sameText(name, next.company);
    if (!cur || touched('title')) Object.assign(out, company ? { company: name } : splitName(name, cur));
    for (const k of ['company', 'phone', 'email'] as const) if (touched(k) && !(k in out)) out[k] = next[k] ?? '';
    if (touched('birthday')) out.birthday = next.birthday ?? null;
    return out;
  }
  if (!cur || touched('title')) out.title = next.title || UNTITLED;
  if (touched('notes')) out.notes = next.notes ?? '';
  if (touched('location')) out.location = next.location ?? '';
  const startsAsDay = field(t, link.fields.start)?.type === 'date';
  const start = (next.start as string | null | undefined) ?? null;
  const midnight = (v: string) => timeOfInstant(v) === '00:00';
  if (link.kind === 'reminder') {
    if (touched('done')) out.done = next.done === true;
    if (touched('priority')) out.priority = PRIORITY.find((p) => p.value === next.priority)?.apple ?? 0;
    if (touched('start') || touched('time')) {
      if (!start) Object.assign(out, { start: null, allDay: true });
      else {
        const day = dayOf(start);
        const time = startsAsDay ? (link.fields.time ? (next.time as string | null) : cur && !cur.allDay && cur.start ? timeOfInstant(cur.start) : null) : midnight(start) && (!cur || cur.allDay) ? null : timeOfInstant(start);
        Object.assign(out, time ? { start: instantOf(day, time), allDay: false } : { start: day, allDay: true });
      }
    }
    return out;
  }
  if (start && (!cur || touched('start') || touched('end') || touched('allDay'))) {
    const allDay = startsAsDay ? !cur || cur.allDay || next.allDay === true : link.fields.allDay ? next.allDay === true : !!cur?.allDay && midnight(start);
    const from = allDay ? dayOf(start) : startsAsDay ? instantOf(start, timeOfInstant(cur!.start!)) : start;
    const wantedEnd = link.fields.end ? ((next.end as string | null | undefined) ?? null) : null;
    let to: string;
    if (wantedEnd && (!cur || touched('end') || touched('allDay') || !touched('start'))) {
      const endAsDay = DAY.test(wantedEnd);
      to = allDay ? dayOf(wantedEnd) : endAsDay ? instantOf(wantedEnd, timeOfInstant(cur?.end && !cur.allDay ? cur.end : from)) : wantedEnd;
    } else if (cur?.start && cur.end) {
      // Nur der Beginn wurde verschoben: Dauer beibehalten
      to = allDay ? shiftDay(from, cur.allDay ? daysBetween(cur.start, cur.end) : 0) : cur.allDay ? new Date(Date.parse(from) + 3_600_000).toISOString() : new Date(Date.parse(from) + Date.parse(cur.end) - Date.parse(cur.start)).toISOString();
    } else to = allDay ? from : new Date(Date.parse(from) + 3_600_000).toISOString();
    Object.assign(out, { start: from, end: to < from ? from : to, allDay });
  }
  return out;
}

// ---------- Planen ----------

export interface LocalEntry {
  id: string;
  updatedAt: string;
  shared: Shared;
  /** Wert des Feldes „Kalender“ bzw. „Liste“ ('' = leer oder nicht zugeordnet). */
  list: string;
}
export interface Pair {
  externalId: string;
  recordId: string;
  base: Shared;
}

export interface ApplePlan {
  createHere: { item: AppleItem; shared: Shared }[];
  updateHere: { recordId: string; item: AppleItem; patch: Shared; next: Shared }[];
  /** `forget`: der Apple-Eintrag ist weg, das Paar entfällt. */
  deleteHere: Pair[];
  createThere: { recordId: string; shared: Shared }[];
  updateThere: { recordId: string; item: AppleItem; changed: SharedKey[]; next: Shared }[];
  deleteThere: Pair[];
  /** Nur die Zuordnung ändert sich (erste Paarung, gleicher Stand). */
  settle: Pair[];
  forget: Pair[];
  conflicts: { recordId: string; title: string; key: SharedKey; kept: 'cuong' | 'apple'; lost: SharedValue }[];
  readOnly: number;
}

export interface PlanInput {
  link: AppleLink;
  pairs: readonly Pair[];
  /** Einträge dieser Tabelle, die zu dieser Verknüpfung gehören, dazu alle bereits zugeordneten. */
  locals: ReadonlyMap<string, LocalEntry>;
  /** Einträge bei Apple: Zeitfenster und nachgeschlagene. */
  remotes: ReadonlyMap<string, AppleItem>;
  /** Kennungen, die es bei Apple nachweislich nicht mehr gibt. */
  gone: ReadonlySet<string>;
  shared: (item: AppleItem) => Shared;
  from: string;
  to: string;
}

const sameText = (a: SharedValue | undefined, b: SharedValue | undefined) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

export function planAppleSync(p: PlanInput): ApplePlan {
  const { link } = p;
  const plan: ApplePlan = { createHere: [], updateHere: [], deleteHere: [], createThere: [], updateThere: [], deleteThere: [], settle: [], forget: [], conflicts: [], readOnly: 0 };
  const pull = link.direction !== 'export';
  const push = link.direction !== 'import' && link.writable;
  const usedHere = new Set<string>();
  const usedThere = new Set<string>();
  const changedSince = (now: Shared, base: Shared) => (Object.keys(now) as SharedKey[]).some((k) => k in base && now[k] !== base[k]);
  const eligible = (l: LocalEntry) => (link.kind === 'event' ? typeof l.shared.start === 'string' && dayOf(l.shared.start) >= p.from && dayOf(l.shared.start) <= p.to : link.kind === 'contact' || l.shared.done !== true);

  const key = (s: Shared) => `${String(s.title ?? '').trim().toLowerCase()}|${typeof s.start === 'string' ? dayOf(s.start) : ''}`;
  /** Einträge bei Apple ohne Zuordnung, nach Titel und Tag. */
  const known = new Set(p.pairs.map((x) => x.externalId));
  const unknown = new Map<string, AppleItem[]>();
  for (const item of p.remotes.values()) if (!known.has(item.id)) unknown.set(key(p.shared(item)), [...(unknown.get(key(p.shared(item))) ?? []), item]);

  const merge = (pair: Pair, local: LocalEntry, item: AppleItem, first: boolean, renewed = false) => {
    const theirs = p.shared(item);
    const next: Shared = {};
    const patchHere: Shared = {};
    const there: SharedKey[] = [];
    let skipped = false;
    for (const k of Object.keys(theirs) as SharedKey[]) {
      const l = local.shared[k] ?? null, r = theirs[k] ?? null;
      const known = !first && k in pair.base;
      const b = pair.base[k] ?? null;
      if (l === r) next[k] = l;
      else {
        const appleChanged = !known || r !== b;
        const cuongChanged = !known || l !== b;
        const both = appleChanged && cuongChanged;
        const mayPush = push && !item.locked;
        // Beide geändert: die spätere Änderung gilt; ist eine Richtung gesperrt, gilt die andere Seite
        // Ohne Zeitpunkt (Kontakte) gilt Apple: Der Wert von hier bleibt im Verlauf und im Bericht erhalten
        const apple = both ? (pull && mayPush ? !item.modified || item.modified >= local.updatedAt : pull) : appleChanged;
        if (apple && pull) {
          patchHere[k] = r;
          next[k] = r;
        } else if (!apple && mayPush) {
          there.push(k);
          next[k] = l;
        } else {
          // Nicht übertragbar: alter Stand bleibt gemerkt, damit eine spätere Änderung erkannt wird
          skipped ||= !apple;
          if (known) next[k] = b;
          continue;
        }
        if (both && known) plan.conflicts.push({ recordId: local.id, title: String(local.shared.title ?? ''), key: k, kept: apple ? 'apple' : 'cuong', lost: apple ? l : r });
      }
    }
    if (skipped) plan.readOnly++;
    if (Object.keys(patchHere).length) plan.updateHere.push({ recordId: local.id, item, patch: patchHere, next });
    if (there.length) plan.updateThere.push({ recordId: local.id, item, changed: there, next });
    if (!Object.keys(patchHere).length && !there.length && (first || renewed || JSON.stringify(next) !== JSON.stringify(pair.base))) plan.settle.push({ externalId: item.id, recordId: local.id, base: next });
  };

  for (const pair of p.pairs) {
    const local = p.locals.get(pair.recordId);
    const item = p.remotes.get(pair.externalId);
    usedHere.add(pair.recordId);
    usedThere.add(pair.externalId);
    if (local && item) merge(pair, local, item, false);
    else if (!local && item) {
      const appleChanged = changedSince(p.shared(item), pair.base);
      if (item.locked) continue; // Nur lesbarer Termin hier gelöscht: ausgeblendet lassen
      if (appleChanged && pull) {
        // Hier gelöscht, dort geändert: die Änderung gewinnt, der Eintrag entsteht neu
        plan.forget.push(pair);
        plan.createHere.push({ item, shared: p.shared(item) });
      } else if (push) plan.deleteThere.push(pair);
    } else if (local && p.gone.has(pair.externalId)) {
      // macOS vergibt Kennungen nach einem vollständigen Abgleich mit dem Server manchmal neu: denselben Eintrag wiederfinden
      const again = [...(unknown.get(key(local.shared)) ?? []), ...(unknown.get(key(pair.base)) ?? [])].find((i) => !usedThere.has(i.id));
      if (again) {
        usedThere.add(again.id);
        plan.forget.push(pair);
        merge({ ...pair, externalId: again.id }, local, again, false, true);
      } else if (push && (changedSince(local.shared, pair.base) || !pull)) {
        plan.forget.push(pair);
        if (eligible(local)) plan.createThere.push({ recordId: local.id, shared: local.shared });
      } else if (pull) plan.deleteHere.push(pair);
    } else if (!local && p.gone.has(pair.externalId)) plan.forget.push(pair);
    // Sonst: außerhalb des Zeitfensters und unverändert – nichts tun
  }

  // Erste Paarung: gleicher Titel und gleicher Tag auf beiden Seiten gelten als derselbe Eintrag (keine Doppelten)
  const freeHere = [...p.locals.values()].filter((l) => !usedHere.has(l.id));
  const byKey = new Map<string, LocalEntry[]>();
  for (const l of freeHere) byKey.set(key(l.shared), [...(byKey.get(key(l.shared)) ?? []), l]);
  for (const item of p.remotes.values()) {
    if (usedThere.has(item.id)) continue;
    const theirs = p.shared(item);
    const twin = byKey.get(key(theirs))?.find((l) => !usedHere.has(l.id) && (sameText(l.shared.time, theirs.time) || !l.shared.time || !theirs.time));
    if (twin) {
      usedHere.add(twin.id);
      merge({ externalId: item.id, recordId: twin.id, base: {} }, twin, item, true);
    } else if (pull) plan.createHere.push({ item, shared: theirs });
  }
  if (push) for (const l of freeHere) if (!usedHere.has(l.id) && eligible(l)) plan.createThere.push({ recordId: l.id, shared: l.shared });
  return plan;
}

/** Zu viele Löschungen auf einmal? Schützt vor einem versehentlich geleerten Kalender auf einer der beiden Seiten. */
export const deletesNeedConfirm = (here: number, there: number): boolean => here > APPLE_DELETE_LIMIT || there > APPLE_DELETE_LIMIT;

export const clipConflicts = (list: AppleConflict[]): AppleConflict[] => list.slice(0, MAX_CONFLICTS);

/** App „Kalender & Erinnerungen“ mit je einer Tabelle, die beim ersten Verbinden angelegt wird. */
export function appleAppDefinition(takenKeys: ReadonlySet<string>, random: RandomSource): { definition: AppDefinition; event: { tableId: string; fields: AppleFields }; reminder: { tableId: string; fields: AppleFields } } {
  let key = 'kalender_erinnerungen';
  for (let i = 2; takenKeys.has(key); i++) key = `kalender_erinnerungen_${i}`;
  const f = (k: string, label: string, type: string, extra: object = {}) => ({ id: newId('fld', random), key: k, label, type, ...extra });
  const choice = (label: string, color: string) => ({ id: newId('opt', random), label, color });
  const ev = {
    title: f('titel', 'Titel', 'text', { required: true }), start: f('beginn', 'Beginn', 'datetime', { required: true }), end: f('ende', 'Ende', 'datetime'), allDay: f('ganztaegig', 'Ganztägig', 'boolean'),
    location: f('ort', 'Ort', 'text'), list: f('kalender', 'Kalender', 'text'), notes: f('notizen', 'Notizen', 'long_text'),
  };
  const re = {
    title: f('titel', 'Titel', 'text', { required: true }), done: f('erledigt', 'Erledigt', 'boolean'), start: f('faellig_am', 'Fällig am', 'date'), time: f('uhrzeit', 'Uhrzeit', 'time'),
    priority: f('prioritaet', 'Priorität', 'single_select', { options: { choices: [choice('Hoch', 'red'), choice('Mittel', 'amber'), choice('Niedrig', 'slate')] } }),
    list: f('liste', 'Liste', 'text'), notes: f('notizen', 'Notizen', 'long_text'),
  };
  const evTable = newId('tbl', random), reTable = newId('tbl', random);
  const ids = (o: Record<string, { id: string }>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.id])) as AppleFields;
  const columns = (...x: { id: string }[]) => x.map((c) => ({ fieldId: c.id }));
  const definition = {
    format: 'forge.app',
    formatVersion: 1,
    app: { id: newId('app', random), key, name: 'Kalender & Erinnerungen', description: 'Termine und Erinnerungen im Abgleich mit Apple.', revision: 1 },
    tables: [
      { id: evTable, key: 'termine', name: 'Termine', primaryFieldId: ev.title.id, fields: Object.values(ev) },
      { id: reTable, key: 'erinnerungen', name: 'Erinnerungen', primaryFieldId: re.title.id, fields: Object.values(re) },
    ],
    views: [
      { id: newId('viw', random), tableId: evTable, name: 'Kalender', type: 'calendar', config: { dateFieldId: ev.start.id, endDateFieldId: ev.end.id } },
      { id: newId('viw', random), tableId: evTable, name: 'Alle Termine', type: 'table', config: { sort: [{ fieldId: ev.start.id, dir: 'asc' }], columns: columns(ev.title, ev.start, ev.end, ev.location, ev.list) } },
      { id: newId('viw', random), tableId: reTable, name: 'Offen', type: 'table', config: { filter: { op: 'neq', field: re.done.id, value: true }, sort: [{ fieldId: re.start.id, dir: 'asc' }], columns: columns(re.title, re.start, re.time, re.priority, re.list) } },
      { id: newId('viw', random), tableId: reTable, name: 'Alle', type: 'table', config: { columns: columns(re.title, re.done, re.start, re.list) } },
    ],
  } as unknown as AppDefinition;
  return { definition, event: { tableId: evTable, fields: ids(ev) }, reminder: { tableId: reTable, fields: ids(re) } };
}

/** App „Kontakte“, die beim ersten Verbinden eines Adressbuchs angelegt wird. */
export function appleContactsDefinition(takenKeys: ReadonlySet<string>, random: RandomSource): { definition: AppDefinition; contact: { tableId: string; fields: AppleFields } } {
  let key = 'kontakte';
  for (let i = 2; takenKeys.has(key); i++) key = `kontakte_${i}`;
  const f = (k: string, label: string, type: string, extra: object = {}) => ({ id: newId('fld', random), key: k, label, type, ...extra });
  const c = {
    title: f('name', 'Name', 'text', { required: true }), company: f('firma', 'Firma', 'text'), phone: f('telefon', 'Telefon', 'phone'), email: f('email', 'E-Mail', 'email'),
    birthday: f('geburtstag', 'Geburtstag', 'date'), list: f('adressbuch', 'Adressbuch', 'text'),
  };
  const notes = f('notizen', 'Notizen', 'long_text'); // nur hier: macOS gibt Notizen von Kontakten nicht frei
  const tableId = newId('tbl', random);
  const definition = {
    format: 'forge.app',
    formatVersion: 1,
    app: { id: newId('app', random), key, name: 'Kontakte', description: 'Kontakte im Abgleich mit Apple.', revision: 1 },
    tables: [{ id: tableId, key: 'kontakte', name: 'Kontakte', primaryFieldId: c.title.id, fields: [...Object.values(c), notes] }],
    views: [{ id: newId('viw', random), tableId, name: 'Alle Kontakte', type: 'table', config: { sort: [{ fieldId: c.title.id, dir: 'asc' }], columns: [c.title, c.company, c.phone, c.email, c.birthday].map((x) => ({ fieldId: x.id })) } }],
  } as unknown as AppDefinition;
  return { definition, contact: { tableId, fields: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.id])) as AppleFields } };
}
