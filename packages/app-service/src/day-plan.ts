/**
 * „Mein Tag“ im Life-OS-Cockpit (ADR-0111): Tagesziel, Vorsatz und Abendabschluss als gewöhnliche Tabelle „Tage“ der App.
 * Rein, ohne Speicherzugriff. Aufgaben stehen nicht in der Tabelle: „Was mache ich?“ ist der Fokus der Planung (ADR-0096).
 */
import { newId, type RandomSource } from '@forge/foundation';
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';
import { affirmationTables, withAffirmations } from './affirmations.ts';
import { shiftDay } from './nexus-personal.ts';

export const DAY_TABLE = 'tage';
export type DayResult = 'ja' | 'teilweise' | 'nein';
export const DAY_RESULTS: readonly { result: DayResult; label: string }[] = [
  { result: 'ja', label: 'Ja' },
  { result: 'teilweise', label: 'Teilweise' },
  { result: 'nein', label: 'Nein' },
];

export interface DayEntry {
  id: string;
  date: string;
  goal: string;
  /** Eintrag aus „Ziele“, auf den der Tag einzahlt. */
  goalId: string | null;
  intention: string | null;
  result: DayResult | null;
  review: string | null;
  createdAt: string;
}

/** Eingaben für den heutigen Tag; nur genannte Felder ändern sich, leerer Text leert das Feld. */
export interface DayInput {
  goal?: string;
  goalId?: string | null;
  intention?: string | null;
  result?: DayResult | null;
  review?: string | null;
}

const NEED = ['ziel_des_tages', 'datum', 'ziel', 'vorsatz', 'erreicht', 'rueckblick'] as const;

export function dayTable(def: AppDefinition): TableDef | null {
  return def.tables.find((t) => t.key === DAY_TABLE && !t.archived && NEED.every((k) => t.fields.some((f) => f.key === k && !f.archived))) ?? null;
}

/** Eintrag eines Tages: der zuerst angelegte (zwei Geräte können vor dem Abgleich je einen anlegen). */
export const dayEntryOf = (days: readonly DayEntry[], date: string): DayEntry | null =>
  days.filter((d) => d.date === date).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1))[0] ?? null;

/** Verlauf: letzte sieben Tage mit Eintrag vor heute und Bilanz der abgeschlossenen Tage der letzten 30 Tage (mit heute). */
export function dayHistory(days: readonly DayEntry[], today: string): { recent: DayEntry[]; closed: number; reached: number } {
  const dates = [...new Set(days.map((d) => d.date))].filter((d) => d <= today).sort().reverse();
  const one = dates.map((d) => dayEntryOf(days, d)!);
  const from = shiftDay(today, -29);
  const closed = one.filter((d) => d.date >= from && d.result);
  return { recent: one.filter((d) => d.date < today).slice(0, 7), closed: closed.length, reached: closed.filter((d) => d.result === 'ja').length };
}

/**
 * Tabelle „Tage“ ergänzen, dazu die Affirmationen (ADR-0103), falls sie noch fehlen und ihre Namen frei sind.
 * Nur Neues, eine Revision. null = Schlüssel oder Name „Tage“ schon vergeben oder keine Tabelle „Ziele“.
 */
export function withDayPlan(active: AppDefinition, ctx: { random: RandomSource; nowIso: string }): AppDefinition | null {
  const goals = active.tables.find((t) => t.key === 'ziele' && !t.archived);
  if (!goals || active.tables.some((t) => t.key === DAY_TABLE || t.name === 'Tage')) return null;
  const rev = active.app.revision + 1;
  const def = (affirmationTables(active) ? null : withAffirmations(active, ctx)) ?? structuredClone(active);
  def.app.revision = rev;
  def.app.updatedAt = ctx.nowIso;
  const id = <P extends Parameters<typeof newId>[0]>(p: P) => newId(p, ctx.random);
  const field = (key: (typeof NEED)[number], label: string, type: FieldDef['type'], more: Partial<FieldDef> = {}): FieldDef => ({ id: id('fld'), key, label, type, ...more, createdInRevision: rev });
  const relationId = id('rel');
  const f = {
    goal: field('ziel_des_tages', 'Ziel des Tages', 'text', { required: true, description: 'Woran merke ich heute Abend, dass es ein guter Tag war?' }),
    date: field('datum', 'Datum', 'date', { required: true }),
    link: field('ziel', 'Zahlt ein auf', 'reference', { options: { relationId } }),
    intention: field('vorsatz', 'Vorsatz', 'text', { description: 'Was nehme ich mir vor? Haltung oder Verhalten, keine Aufgabe.' }),
    result: field('erreicht', 'Erreicht', 'single_select', { options: { choices: DAY_RESULTS.map(({ label }) => ({ id: id('opt'), label })) } }),
    review: field('rueckblick', 'Rückblick', 'long_text', { description: 'Was nehme ich mit?' }),
  };
  const table: TableDef = { id: id('tbl'), key: DAY_TABLE, name: 'Tage', description: 'Ziel, Vorsatz und Rückblick je Tag; das Cockpit zeigt den heutigen als „Mein Tag“.', primaryFieldId: f.goal.id, fields: Object.values(f) };
  def.tables.push(table);
  // Ohne Rückwärtsfeld: „Ziele“ bleibt unverändert. Wird ein Ziel gelöscht, bleibt der Tag erhalten.
  (def.relations ??= []).push({ id: relationId, kind: 'many_to_one', from: { tableId: table.id, fieldId: f.link.id }, to: { tableId: goals.id }, onDelete: 'set_null' });
  const col = (...x: FieldDef[]) => x.map((y) => ({ fieldId: y.id }));
  (def.views ??= []).push(
    { id: id('viw'), tableId: table.id, name: 'Alle Tage', type: 'table', config: { columns: col(f.date, f.goal, f.result, f.intention, f.review, f.link), sort: [{ fieldId: f.date.id, dir: 'desc' }] } },
    { id: id('viw'), tableId: table.id, name: 'Kalender', type: 'calendar', config: { dateFieldId: f.date.id } },
  );
  return def;
}
