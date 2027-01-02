/**
 * Erinnerungen im persönlichen CRM: eigene Termine, Kontaktrhythmus und Geburtstage eines Kontakts als eine Liste.
 * Rein und ohne Speicher – die CRM-Ansicht zeigt sie an, die Tagesübersicht (ADR-0115) zählt sie mit.
 */
import { addDays, isoDay } from '@forge/view-model';

export interface CrmTalk {
  id: string;
  date: string;
  kind: string;
  note: string;
}
export interface CrmReminder {
  id: string;
  date: string;
  reason: string;
  source?: string;
  done?: boolean;
  hidden?: boolean;
}
export interface CrmPerson {
  /** Werte nach Feldschlüssel der Vorlage, leer statt null. */
  data: Record<string, string>;
  talks: CrmTalk[];
  reminders: CrmReminder[];
}

/** Gespräche und Erinnerungen stehen als JSON in Textfeldern; Unlesbares wirft – die Aufrufer entscheiden. */
export const crmPerson = (data: Record<string, string>): CrmPerson => ({ data, talks: JSON.parse(data.verlauf || '[]') as CrmTalk[], reminders: JSON.parse(data.termine || '[]') as CrmReminder[] });

/** Tag des letzten Gesprächs, sonst leer. */
export const lastTalk = (p: CrmPerson): string => p.talks.reduce((last, t) => (t.date > last ? t.date : last), '');

/** Nächster Geburtstag ab `day`; am 29. Februar nur in Schaltjahren. */
export function nextBirthday(p: CrmPerson, day: string): string {
  const [d, m] = (p.data.geburtstag ?? '').split('.').map(Number);
  if (!d || !m) return '';
  const year = Number(day.slice(0, 4));
  for (let y = year; y < year + 9; y++) {
    const when = isoDay(y, m, d);
    if (when >= day && new Date(`${when}T12:00:00Z`).getUTCDate() === d) return when;
  }
  return '';
}

/** Alle sichtbaren Erinnerungen nach Datum. Erzeugte (Rhythmus, Geburtstag) tragen ihr Datum in der Kennung, damit „erledigt“ haften bleibt. */
export function crmReminders(p: CrmPerson, day: string): CrmReminder[] {
  const result = p.reminders.filter((r) => !r.id.startsWith('rhythmus-') && !r.id.startsWith('geburtstag-'));
  const recurring = (id: string, date: string, reason: string) => result.push(p.reminders.find((r) => r.id === id) ?? { id, date, reason });
  const base = lastTalk(p) || p.data.start;
  if (base && Number(p.data.rhythmus) > 0) {
    const date = addDays(base, Number(p.data.rhythmus));
    recurring(`rhythmus-${date}`, date, 'Kontaktrhythmus');
  }
  const birthday = nextBirthday(p, day);
  if (birthday) recurring(`geburtstag-${birthday}`, addDays(birthday, -Number(p.data.vorlauf || 0)), `Geburtstag am ${birthday.split('-').reverse().join('.')}`);
  for (const r of p.reminders) {
    const deferredBirthday = r.id.startsWith('geburtstag-') && r.date > r.id.slice('geburtstag-'.length);
    if ((r.done || deferredBirthday) && !result.some((x) => x.id === r.id)) result.push(r);
  }
  return result.filter((r) => !r.hidden).sort((a, b) => a.date.localeCompare(b.date));
}
