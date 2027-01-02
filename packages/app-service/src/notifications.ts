/**
 * Mitteilungen (ADR-0115): was gemeldet wird, wann, unter welchem Schlüssel und in welchem Wortlaut.
 * Rein: Uhrzeit und Werte kommen herein. Abfragen liegen im Dienst (`dueNotifications`), Versand und Ablage im Anwendungsserver.
 * Alle Uhrzeiten gelten in der Zeitzone des Rechners, auf dem der Kern läuft.
 */
import { local } from './automation-engine.ts';

export type NotifyKind = 'event' | 'task' | 'notice' | 'approval' | 'overview';
export type NotifyLang = 'de' | 'en';

export interface NotifySettings {
  events: boolean;
  /** Minuten vor Beginn (aus EVENT_LEADS). */
  eventLead: number;
  tasks: boolean;
  /** Hinweise und wartende Freigaben aus Automationen. */
  notices: boolean;
  overview: boolean;
  /** Uhrzeiten als HH:MM. */
  overviewAt: string;
  quiet: boolean;
  quietFrom: string;
  quietTo: string;
  /** Nur Art, Zahl und Uhrzeit – keine Titel auf dem Sperrbildschirm. */
  private: boolean;
  /** Mit Apple abgeglichene Termine bzw. Erinnerungen ebenfalls melden. */
  appleEvents: boolean;
  appleReminders: boolean;
}

export const EVENT_LEADS = [0, 5, 10, 15, 30, 60, 120, 1440] as const;
export const NOTIFY_DEFAULTS: Readonly<NotifySettings> = {
  events: true, eventLead: 15, tasks: true, notices: true, overview: true, overviewAt: '07:00',
  quiet: true, quietFrom: '22:00', quietTo: '07:00', private: false, appleEvents: true, appleReminders: false,
};

const SWITCHES = ['events', 'tasks', 'notices', 'overview', 'quiet', 'private', 'appleEvents', 'appleReminders'] as const;
const TIMES = ['overviewAt', 'quietFrom', 'quietTo'] as const;

/** Liest gespeicherte oder eingesandte Werte tolerant: Fehlendes und Ungültiges behält den Wert aus `base`. */
export function readNotifySettings(raw: unknown, base: NotifySettings = NOTIFY_DEFAULTS): NotifySettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...base };
  for (const k of SWITCHES) if (typeof o[k] === 'boolean') out[k] = o[k];
  for (const k of TIMES) if (typeof o[k] === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(o[k])) out[k] = o[k];
  if ((EVENT_LEADS as readonly unknown[]).includes(o.eventLead)) out.eventLead = o.eventLead as number;
  return out;
}

// ================= Zeiten =================

/** Ein Termin wird bis kurz nach Beginn gemeldet, z. B. nach einem Neustart des Servers. */
export const EVENT_GRACE_MS = 5 * 60_000;
/** Aufgaben und Hinweise werden höchstens so lange nachgeholt und ausgeliefert. */
export const CATCH_UP_MS = 24 * 3_600_000;
export const OVERVIEW_SPAN_MS = 5 * 3_600_000;
const LATE_MS = 5 * 60_000;

/** Lokaler Tag und Uhrzeit als Zeitpunkt. */
export const momentOf = (day: string, time: string): number => new Date(`${day}T${time}:00`).getTime();
const clockTime = (ms: number): string => {
  const { minute } = local(ms);
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
};

/** Ruhezeit, auch über Mitternacht; gleiche Uhrzeiten = keine. */
export function inQuietHours(s: NotifySettings, ms: number): boolean {
  if (!s.quiet) return false;
  const now = clockTime(ms);
  return s.quietFrom <= s.quietTo ? now >= s.quietFrom && now < s.quietTo : now >= s.quietFrom || now < s.quietTo;
}

/**
 * Muss bis zum Ende der Ruhezeit warten? Hinweise aus Automationen immer, alles andere nur, wenn es zu spät dran ist.
 * Termine nie: Sie liegen noch bevor, und wer sie in die Ruhezeit legt, will daran erinnert werden.
 */
export const heldBack = (s: NotifySettings, kind: NotifyKind, dueAt: number, now: number): boolean =>
  kind !== 'event' && inQuietHours(s, now) && (kind === 'notice' || kind === 'approval' || now - dueAt > LATE_MS);

/** Ist ein Termin jetzt zu melden? `since` = seit wann Mitteilungen an sind. */
export const eventIsDue = (start: number, leadMinutes: number, since: number, now: number): boolean =>
  start >= since && start - leadMinutes * 60_000 <= now && now < start + EVENT_GRACE_MS;

/** Ab diesem Zeitpunkt zählen Aufgaben und Hinweise noch. */
export const catchUpFrom = (since: number, now: number): number => Math.max(since, now - CATCH_UP_MS);

// ================= Ziel beim Antippen =================

export type NotifyTarget =
  | { kind: 'record'; appId: string; tableId: string; recordId: string }
  | { kind: 'app'; appId: string }
  | { kind: 'planning' | 'tasks' | 'notices' | 'settings' };

/** Ziel als Adresszusatz; er enthält nur Kennungen, nie Inhalte. */
export const targetHash = (t: NotifyTarget): string =>
  `#ziel=${(t.kind === 'record' ? [t.kind, t.appId, t.tableId, t.recordId] : t.kind === 'app' ? [t.kind, t.appId] : [t.kind]).join('/')}`;

export function parseTargetHash(hash: string): NotifyTarget | null {
  const m = /^#ziel=([a-z]+(?:\/[\w-]{1,64})*)$/.exec(hash);
  const [kind, appId, tableId, recordId, ...rest] = m?.[1]!.split('/') ?? [];
  if (rest.length) return null;
  if (kind === 'record') return appId && tableId && recordId ? { kind, appId, tableId, recordId } : null;
  if (kind === 'app') return appId && !tableId ? { kind, appId } : null;
  return !appId && (kind === 'planning' || kind === 'tasks' || kind === 'notices' || kind === 'settings') ? { kind } : null;
}

// ================= Nachrichten =================

/** Ein Anlass: ein Eintrag zu einem Zeitpunkt. */
export interface Occasion {
  /** Unveränderlich je Anlass – so wird er genau einmal gemeldet. Ein verschobener Eintrag ist ein neuer Anlass. */
  key: string;
  kind: Exclude<NotifyKind, 'overview'>;
  /** Name des Eintrags, Text des Hinweises oder Name der wartenden Automation. */
  title: string;
  /** Zweite Zeile, z. B. die App. */
  detail: string;
  /** Beginn, Fälligkeit oder Zeitpunkt des Hinweises. */
  at: number;
  target: NotifyTarget;
}

/** Inhalt der Tagesübersicht. */
export interface DayOverview {
  events: { label: string; time: string | null }[];
  /** Heute fällig. */
  tasks: string[];
  overdue: number;
  /** Kontakte mit Erinnerungen bis heute, aus dem CRM. */
  contacts: string[];
  focus: string[];
  /** null = noch offen; fehlt, wenn „Mein Tag“ nicht eingerichtet ist. */
  goal?: string | null;
}

export type NotifyContent = { occasions: Occasion[] } | { overview: DayOverview };

export interface NotifyMessage {
  kind: NotifyKind;
  /** Anlässe, die mit dieser Nachricht gemeldet sind. */
  keys: string[];
  dueAt: number;
  /** Danach hat die Nachricht keinen Sinn mehr. */
  expiresAt: number;
  target: NotifyTarget;
  content: NotifyContent;
}

/** So viele gleichartige Meldungen kommen einzeln; darüber wird zusammengefasst. */
const SINGLE_MAX = 3;
const BUNDLE_TARGET: Record<Occasion['kind'], NotifyTarget> = { event: { kind: 'planning' }, task: { kind: 'tasks' }, notice: { kind: 'notices' }, approval: { kind: 'notices' } };

/** Macht aus Anlässen Nachrichten: einzeln oder, ab vier gleichartigen, als eine. */
export function toMessages(occasions: readonly Occasion[], now: number): NotifyMessage[] {
  const out: NotifyMessage[] = [];
  for (const kind of ['event', 'task', 'notice', 'approval'] as const) {
    const all = occasions.filter((x) => x.kind === kind).sort((a, b) => a.at - b.at);
    for (const group of all.length > SINGLE_MAX ? [all] : all.map((x) => [x])) {
      const last = group[group.length - 1]!;
      out.push({
        kind, keys: group.map((x) => x.key), dueAt: last.at,
        expiresAt: kind === 'event' ? last.at + EVENT_GRACE_MS : now + CATCH_UP_MS,
        target: group.length === 1 ? last.target : BUNDLE_TARGET[kind],
        content: { occasions: group },
      });
    }
  }
  return out;
}

// ================= Wortlaut =================

/** Eine Zeile, nach Zeichen gekürzt. Die Grenzen halten eine Nachricht unter den 4 KB, die Push-Dienste annehmen. */
function line(s: string, max: number): string {
  const chars = [...s.replace(/[\s\p{Cc}]+/gu, ' ').trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}
const TITLE_MAX = 100;
const NAME_MAX = 40;
const LIST_MAX = 3;

/** Titel und Text einer Nachricht in der Sprache des Geräts. */
export function notificationText(m: NotifyMessage, o: { lang: NotifyLang; private: boolean; now: number }): { title: string; body: string } {
  const en = o.lang === 'en';
  const t = (de: string, english: string) => (en ? english : de);
  const count = (n: number, de: [string, string], english: [string, string]) => `${n} ${(en ? english : de)[n === 1 ? 0 : 1]}`;
  const date = (ms: number, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(en ? 'en-GB' : 'de-DE', opts).format(ms);
  const list = (names: readonly string[]) => {
    const more = names.length - LIST_MAX;
    return names.slice(0, LIST_MAX).map((x) => line(x, NAME_MAX)).join(', ') + (more > 0 ? t(` und ${more} mehr`, ` and ${more} more`) : '');
  };
  // Wochentag statt „morgen“: bleibt richtig, auch wenn das Gerät die Nachricht erst nach Mitternacht bekommt
  const when = (ms: number) => {
    const day = local(ms).day === local(o.now).day ? '' : t(`am ${date(ms, { weekday: 'long' })} `, `on ${date(ms, { weekday: 'long' })} `);
    return t(`${day}um ${clockTime(ms)} Uhr`, `${day}at ${clockTime(ms)}`);
  };

  if ('overview' in m.content) {
    const d = m.content.overview;
    const title = date(m.dueAt, { weekday: 'long', day: 'numeric', month: 'long' });
    const counts = {
      events: count(d.events.length, ['Termin', 'Termine'], ['event', 'events']),
      tasks: count(d.tasks.length, ['Aufgabe', 'Aufgaben'], ['task', 'tasks']),
      contacts: count(d.contacts.length, ['Kontakt', 'Kontakte'], ['contact', 'contacts']),
      overdue: t(`${d.overdue} überfällig`, `${d.overdue} overdue`),
    };
    const nothing = !d.events.length && !d.tasks.length && !d.overdue && !d.contacts.length ? [t('Keine Termine, nichts fällig', 'No events, nothing due')] : [];
    if (o.private) return { title, body: [...nothing, ...(['events', 'tasks', 'overdue', 'contacts'] as const).filter((k) => (k === 'overdue' ? d.overdue : d[k].length)).map((k) => counts[k])].join(', ') };
    const body = [
      ...nothing,
      d.events.length && `${counts.events}: ${list(d.events.map((e) => (e.time ? `${e.time} ${e.label}` : e.label)))}`,
      d.tasks.length && `${counts.tasks}: ${list(d.tasks)}`,
      d.overdue && counts.overdue,
      d.contacts.length && `${counts.contacts}: ${list(d.contacts)}`,
      d.focus.length && t(`Fokus: ${list(d.focus)}`, `Focus: ${list(d.focus)}`),
      d.goal !== undefined && `${t('Ziel des Tages', 'Goal of the day')}: ${d.goal ? line(d.goal, TITLE_MAX) : t('noch offen', 'still open')}`,
    ];
    return { title, body: body.filter(Boolean).join('\n') };
  }

  const all = m.content.occasions;
  const x = all[0]!;
  if (all.length > 1) {
    const title = {
      event: () => count(all.length, ['Termin', 'Termine'], ['event', 'events']),
      task: () => count(all.length, ['Aufgabe', 'Aufgaben'], ['task', 'tasks']),
      notice: () => count(all.length, ['Hinweis', 'Hinweise'], ['notice', 'notices']),
      approval: () => count(all.length, ['Freigabe nötig', 'Freigaben nötig'], ['approval needed', 'approvals needed']),
    }[x.kind]();
    return { title, body: o.private ? '' : list(all.map((y) => (y.kind === 'event' ? `${clockTime(y.at)} ${y.title}` : y.title))) };
  }
  const head = { event: t('Termin', 'Event'), task: t('Aufgabe', 'Task'), notice: t('Hinweis aus einer Automation', 'Notice from an automation'), approval: t('Freigabe nötig', 'Approval needed') }[x.kind];
  const timed = x.kind === 'event' || x.kind === 'task' ? `${head} ${when(x.at)}` : head;
  if (o.private) return { title: timed, body: '' };
  if (x.kind === 'approval') return { title: line(`${head}: ${x.title}`, TITLE_MAX), body: line(x.detail, TITLE_MAX) };
  return { title: line(x.title, TITLE_MAX), body: line(x.kind === 'notice' ? x.detail : `${timed} · ${x.detail}`, TITLE_MAX) };
}
