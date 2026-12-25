/**
 * Affirmationen im Life-OS-Cockpit (ADR-0103): Karten und Verlauf als gewöhnliche Tabellen der App, Tageskarte als Auswertung.
 * Rein, ohne Speicherzugriff. Die Karten selbst bringt der Anwender mit (Tabelle oder HTML-App) – hier liegt kein Inhalt.
 */
import { newId, type RandomSource } from '@forge/foundation';
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';

export const CARD_TABLE = 'affirmationen';
export const DRAW_TABLE = 'gezogene_karten';
export const CARD_CATEGORIES = ['Wachstum & Mut', 'Ruhe & Präsenz', 'Fülle & Möglichkeiten', 'Selbstliebe & Selbstvertrauen'] as const;
export const CARD_LANGUAGES = ['Deutsch', 'Englisch', 'Vietnamesisch'] as const;
export const DAY_CARD = 'Tageskarte';

export interface AffirmationCard {
  id: string;
  text: string;
  english: string | null;
  vietnamese: string | null;
  category: string | null;
  active: boolean;
}
export interface CardDraw {
  id: string;
  date: string;
  text: string;
  card: string | null;
  day: boolean;
  language: string | null;
  createdAt: string;
}
/** Stand für das Cockpit; „missing“ = Tabellen noch nicht eingerichtet, „empty“ = keine aktive Karte. */
export interface AffirmationsView {
  state: 'missing' | 'empty' | 'ready';
  today: { id: string; text: string; category: string | null } | null;
  /** Zuletzt gezogene Karten, neueste zuerst (ohne die heutige Tageskarte). */
  recent: { id: string; date: string; text: string; day: boolean }[];
}

/** Felder, ohne die Tageskarte und Verlauf nicht funktionieren. */
const NEED: Record<string, readonly string[]> = {
  [CARD_TABLE]: ['affirmation', 'kategorie', 'englisch', 'vietnamesisch', 'aktiv'],
  [DRAW_TABLE]: ['affirmation', 'datum', 'karte', 'art', 'sprache'],
};

export function affirmationTables(def: AppDefinition): { cards: TableDef; draws: TableDef } | null {
  const find = (key: string) => def.tables.find((t) => t.key === key && !t.archived && NEED[key]!.every((k) => t.fields.some((f) => f.key === k && !f.archived)));
  const cards = find(CARD_TABLE);
  const draws = find(DRAW_TABLE);
  return cards && draws ? { cards, draws } : null;
}

/** Heutige Tageskarte: die zuerst angelegte (zwei Geräte können vor dem Sync je eine ziehen). */
export const dayCardOf = (draws: readonly CardDraw[], today: string): CardDraw | null =>
  draws.filter((d) => d.day && d.date === today).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1))[0] ?? null;

export function affirmationsView(cards: readonly AffirmationCard[], draws: readonly CardDraw[], today: string): AffirmationsView {
  const day = dayCardOf(draws, today);
  const recent = [...draws]
    .filter((d) => d.id !== day?.id)
    .sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1))
    .slice(0, 5)
    .map((d) => ({ id: d.id, date: d.date, text: d.text, day: d.day }));
  return {
    state: day || cards.some((c) => c.active) ? 'ready' : 'empty',
    today: day ? { id: day.id, text: day.text, category: cards.find((c) => c.id === day.card)?.category ?? null } : null,
    recent,
  };
}

/** Text in der Sprache; fehlt die Übersetzung, gilt Deutsch. */
export function cardText(c: AffirmationCard, language: string | null): string {
  return (language === 'Englisch' ? c.english : language === 'Vietnamesisch' ? c.vietnamese : null) || c.text;
}

/**
 * Tageskarte wählen: zufällig unter den aktiven Karten, die am seltensten Tageskarte waren – so kommt jede Karte einmal,
 * bevor sich eine wiederholt. `random` liefert eine ganze Zahl von 0 bis n − 1.
 */
export function pickDayCard(cards: readonly AffirmationCard[], draws: readonly CardDraw[], random: (n: number) => number): AffirmationCard | null {
  const active = cards.filter((c) => c.active);
  if (!active.length) return null;
  const count = new Map<string, number>();
  for (const d of draws) if (d.day && d.card) count.set(d.card, (count.get(d.card) ?? 0) + 1);
  const least = active.reduce((m, c) => Math.min(m, count.get(c.id) ?? 0), Infinity);
  const pool = active.filter((c) => (count.get(c.id) ?? 0) === least);
  return pool[random(pool.length)] ?? pool[0]!;
}

/** Zufällige ganze Zahl von 0 bis n − 1 (32 Bit, Verzerrung bei Kartenzahlen vernachlässigbar). */
export function randomIndex(random: RandomSource, n: number): number {
  const b = random.bytes(4);
  return (((b[0]! << 24) | (b[1]! << 16) | (b[2]! << 8) | b[3]!) >>> 0) % n;
}

/** Beide Tabellen samt Verknüpfung und Ansichten ergänzen (nur Neues, nächste Revision). null = Schlüssel oder Name schon vergeben. */
export function withAffirmations(active: AppDefinition, ctx: { random: RandomSource; nowIso: string }): AppDefinition | null {
  const taken = (key: string, name: string) => active.tables.some((t) => t.key === key || t.name === name);
  if (taken(CARD_TABLE, 'Affirmationen') || taken(DRAW_TABLE, 'Gezogene Karten')) return null;
  const def = structuredClone(active);
  const rev = active.app.revision + 1;
  def.app.revision = rev;
  def.app.updatedAt = ctx.nowIso;
  const id = <P extends Parameters<typeof newId>[0]>(p: P) => newId(p, ctx.random);
  const field = (key: string, label: string, type: FieldDef['type'], more: Partial<FieldDef> = {}): FieldDef => ({ id: id('fld'), key, label, type, ...more, createdInRevision: rev });
  const choices = (labels: readonly string[]) => ({ options: { choices: labels.map((label) => ({ id: id('opt'), label })) } });
  const relationId = id('rel');
  const cf = {
    text: field('affirmation', 'Affirmation', 'text', { required: true }),
    no: field('nummer', 'Nummer', 'integer'),
    cat: field('kategorie', 'Kategorie', 'single_select', choices(CARD_CATEGORIES)),
    en: field('englisch', 'Englisch', 'text'),
    vi: field('vietnamesisch', 'Vietnamesisch', 'text'),
    on: field('aktiv', 'Aktiv', 'boolean', { default: true }),
    inv: field('gezogen', 'Gezogen', 'reference', { options: { relationId } }),
  };
  const df = {
    text: field('affirmation', 'Affirmation', 'text', { required: true }),
    date: field('datum', 'Datum', 'date', { required: true }),
    kind: field('art', 'Art', 'single_select', choices([DAY_CARD, 'Gezogen'])),
    lang: field('sprache', 'Sprache', 'single_select', choices(CARD_LANGUAGES)),
    card: field('karte', 'Karte', 'reference', { options: { relationId } }),
  };
  const cards: TableDef = { id: id('tbl'), key: CARD_TABLE, name: 'Affirmationen', description: 'Affirmationskarten, auf Wunsch in drei Sprachen. Nur aktive Karten werden gezogen.', primaryFieldId: cf.text.id, fields: Object.values(cf) };
  const draws: TableDef = { id: id('tbl'), key: DRAW_TABLE, name: 'Gezogene Karten', description: 'Verlauf der gezogenen Karten; höchstens eine Tageskarte je Tag.', primaryFieldId: df.text.id, fields: Object.values(df) };
  def.tables.push(cards, draws);
  // Wird eine Karte gelöscht, bleibt der Verlauf mit seinem Text erhalten
  (def.relations ??= []).push({ id: relationId, kind: 'many_to_one', from: { tableId: draws.id, fieldId: df.card.id }, to: { tableId: cards.id, inverseFieldId: cf.inv.id }, onDelete: 'set_null' });
  const col = (...f: FieldDef[]) => f.map((x) => ({ fieldId: x.id }));
  (def.views ??= []).push(
    { id: id('viw'), tableId: cards.id, name: 'Alle Affirmationen', type: 'table', config: { columns: col(cf.no, cf.text, cf.cat, cf.en, cf.vi, cf.on), sort: [{ fieldId: cf.no.id, dir: 'asc' }] } },
    { id: id('viw'), tableId: draws.id, name: 'Verlauf', type: 'table', config: { columns: col(df.date, df.text, df.kind, df.lang), sort: [{ fieldId: df.date.id, dir: 'desc' }] } },
    { id: id('viw'), tableId: draws.id, name: 'Kalender', type: 'calendar', config: { dateFieldId: df.date.id } },
  );
  return def;
}
