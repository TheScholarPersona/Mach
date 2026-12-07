/**
 * Life OS – Cockpit (ADR-0059): reine Auswertung über die Einträge der Vorlage „Life OS“ (ADR-0058).
 * Kein Speicherzugriff, keine Gleitkommazahlen im Ergebnis: Mittelwerte als Zehntel (ganzzahlig).
 *
 * Regeln aus dem Rahmen (docs/produkt/life-os.md §4–§6):
 * - Zufriedenheit je Bereich = **letzte** Bewertung; Säule = Mittel ihrer drei Bereiche; gesamt = Mittel aller zwölf.
 *   Unbewertete Bereiche bleiben unbewertet; Mittelwerte aus weniger Bereichen sind als unvollständig gekennzeichnet.
 * - Zufriedenheit, Zielfortschritt und Gewohnheitstreue bleiben getrennt.
 * - Fokusregeln warnen: höchstens drei aktive Jahres-Prioritäten, höchstens drei unterstützende Gewohnheiten je Priorität.
 */

export type Cadence = 'tag' | 'woche' | 'monat' | 'quartal' | 'jahr';
export type HabitFrequency = 'tag' | 'woche' | 'monat';

export interface LifeOsInput {
  /** Heute (JJJJ-MM-TT) in der Zeitzone der Laufzeit. */
  today: string;
  pillars: { id: string; label: string }[];
  areas: { id: string; name: string; pillar: string | null; order: number | null }[];
  assessments: { area: string; date: string; score: number }[];
  visions: { id: string; title: string; active: boolean }[];
  goals: { id: string; title: string; priority: boolean; active: boolean; vision: string | null; areas: string[]; progress: number | null }[];
  habits: { id: string; name: string; supporting: boolean; goal: string | null; active: boolean; frequency: HabitFrequency; target: number }[];
  checkins: { habit: string; date: string; qty: number }[];
  tasks: { id: string; title: string; today: boolean; done: boolean; due: string | null }[];
  reviews: { cadence: Cadence; date: string }[];
}

export interface AreaScore {
  id: string;
  name: string;
  score: number | null;
  date: string | null;
  /** Letzte Bewertung älter als 31 Tage oder keine (monatlicher Rhythmus). */
  due: boolean;
}
export interface Mean {
  /** Mittelwert in Zehnteln (675 = 67,5); null, wenn nichts bewertet. */
  tenths: number | null;
  rated: number;
  total: number;
}
export interface LifeOsOverview {
  pillars: { id: string; label: string; areas: AreaScore[]; mean: Mean }[];
  overall: Mean;
  priorities: { id: string; title: string; progress: number | null; habits: number }[];
  focusWarnings: string[];
  today: {
    tasks: { id: string; title: string; due: string | null; overdue: boolean }[];
    habits: { id: string; name: string; frequency: HabitFrequency; done: number; target: number; complete: boolean; adherence: number | null }[];
  };
  reviews: { cadence: Cadence; label: string; last: string | null; due: boolean }[];
  hints: string[];
}

const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const days = (from: string, to: string) => Math.round((ms(to) - ms(from)) / DAY);
const addDays = (iso: string, n: number) => new Date(ms(iso) + n * DAY).toISOString().slice(0, 10);
/** Montag der Woche (ISO). */
const weekStart = (iso: string) => addDays(iso, -((new Date(ms(iso)).getUTCDay() + 6) % 7));
const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;

export function mean(values: readonly number[], total: number): Mean {
  if (!values.length) return { tenths: null, rated: 0, total };
  const sum = values.reduce((a, b) => a + b, 0);
  return { tenths: Math.round((sum * 10) / values.length), rated: values.length, total };
}

export const CADENCES: { cadence: Cadence; label: string; everyDays: number }[] = [
  { cadence: 'tag', label: 'Täglich', everyDays: 1 },
  { cadence: 'woche', label: 'Wöchentlich', everyDays: 7 },
  { cadence: 'monat', label: 'Monatlich', everyDays: 31 },
  { cadence: 'quartal', label: 'Quartal', everyDays: 92 },
  { cadence: 'jahr', label: 'Jährlich', everyDays: 366 },
];

/** Gewohnheitstreue in Prozent: täglich über 28 Tage, wöchentlich über 4 Wochen, monatlich über 3 Monate (jeweils inkl. laufendem Zeitraum). */
function adherence(h: LifeOsInput['habits'][number], sums: (from: string, to: string) => number, today: string): number | null {
  const periods: [string, string][] = [];
  if (h.frequency === 'tag') for (let i = 27; i >= 0; i--) periods.push([addDays(today, -i), addDays(today, -i)]);
  else if (h.frequency === 'woche') for (let i = 3; i >= 0; i--) { const s = addDays(weekStart(today), -7 * i); periods.push([s, addDays(s, 6)]); }
  else for (let i = 2; i >= 0; i--) { const d = new Date(ms(monthStart(today))); d.setUTCMonth(d.getUTCMonth() - i); const s = d.toISOString().slice(0, 10); const e = new Date(d); e.setUTCMonth(e.getUTCMonth() + 1); periods.push([s, addDays(e.toISOString().slice(0, 10), -1)]); }
  const met = periods.filter(([a, b]) => sums(a, b) >= h.target).length;
  return Math.round((met * 100) / periods.length);
}

export function lifeOsOverview(x: LifeOsInput): LifeOsOverview {
  const latest = new Map<string, { date: string; score: number }>();
  for (const a of x.assessments) {
    const cur = latest.get(a.area);
    if (!cur || a.date > cur.date) latest.set(a.area, { date: a.date, score: a.score });
  }
  const areaScore = (a: LifeOsInput['areas'][number]): AreaScore => {
    const l = latest.get(a.id);
    return { id: a.id, name: a.name, score: l?.score ?? null, date: l?.date ?? null, due: !l || days(l.date, x.today) > 31 };
  };
  const byOrder = (p: LifeOsInput['areas'][number], q: LifeOsInput['areas'][number]) => (p.order ?? 999) - (q.order ?? 999) || p.name.localeCompare(q.name, 'de');
  const pillars = x.pillars.map((p) => {
    const areas = x.areas.filter((a) => a.pillar === p.id).sort(byOrder).map(areaScore);
    return { id: p.id, label: p.label, areas, mean: mean(areas.flatMap((a) => (a.score === null ? [] : [a.score])), areas.length) };
  });
  const all = x.areas.map(areaScore);
  const overall = mean(all.flatMap((a) => (a.score === null ? [] : [a.score])), all.length);

  // Fokus
  const priorities = x.goals.filter((g) => g.priority && g.active);
  const supporting = (goal: string) => x.habits.filter((h) => h.active && h.supporting && h.goal === goal).length;
  const focusWarnings: string[] = [];
  if (priorities.length > 3) focusWarnings.push(`${priorities.length} aktive Jahres-Prioritäten – höchstens drei. Welche kann warten?`);
  for (const g of priorities) {
    const n = supporting(g.id);
    if (n > 3) focusWarnings.push(`„${g.title}“ hat ${n} unterstützende Gewohnheiten – höchstens drei.`);
  }

  // Heute: Aufgaben und Gewohnheiten
  const open = x.tasks.filter((t) => !t.done);
  const overdue = (t: LifeOsInput['tasks'][number]) => !!t.due && t.due < x.today;
  const tasks = open.filter((t) => t.today || overdue(t) || t.due === x.today).sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999')).map((t) => ({ id: t.id, title: t.title, due: t.due, overdue: overdue(t) }));
  const byHabit = new Map<string, { date: string; qty: number }[]>();
  for (const c of x.checkins) byHabit.set(c.habit, [...(byHabit.get(c.habit) ?? []), c]);
  const habits = x.habits.filter((h) => h.active).map((h) => {
    const list = byHabit.get(h.id) ?? [];
    const sums = (from: string, to: string) => list.filter((c) => c.date >= from && c.date <= to).reduce((s, c) => s + c.qty, 0);
    const from = h.frequency === 'tag' ? x.today : h.frequency === 'woche' ? weekStart(x.today) : monthStart(x.today);
    const done = sums(from, x.today);
    return { id: h.id, name: h.name, frequency: h.frequency, done, target: h.target, complete: done >= h.target, adherence: adherence(h, sums, x.today) };
  });

  // Review-Rhythmus
  const reviews = CADENCES.map(({ cadence, label, everyDays }) => {
    const last = x.reviews.filter((r) => r.cadence === cadence).map((r) => r.date).sort().at(-1) ?? null;
    return { cadence, label, last, due: !last || days(last, x.today) >= everyDays };
  });

  // Hinweise: Lücken und Abstimmung (aus vorhandenen Daten, ohne KI)
  const hints: string[] = [];
  const unrated = all.filter((a) => a.score === null);
  if (unrated.length) hints.push(`${unrated.length} von ${all.length} Lebensbereichen sind noch unbewertet.`);
  for (const g of priorities) if (!g.vision) hints.push(`Jahres-Priorität „${g.title}“ ist mit keiner Vision verbunden.`);
  const goalVisions = new Set(x.goals.filter((g) => g.active).map((g) => g.vision));
  for (const v of x.visions) if (v.active && !goalVisions.has(v.id)) hints.push(`Aktive Vision „${v.title}“ hat kein aktives Ziel.`);
  const covered = new Set(priorities.flatMap((g) => g.areas));
  const lowest = all.filter((a) => a.score !== null && a.score < 50 && !covered.has(a.id)).sort((a, b) => a.score! - b.score!);
  for (const a of lowest.slice(0, 3)) hints.push(`„${a.name}“ steht bei ${a.score} – keine Jahres-Priorität kümmert sich darum. Bewusst so?`);
  for (const h of x.habits) if (h.active && h.supporting && !priorities.some((g) => g.id === h.goal)) hints.push(`Gewohnheit „${h.name}“ ist unterstützend, gehört aber zu keiner aktiven Jahres-Priorität.`);

  return {
    pillars,
    overall,
    priorities: priorities.map((g) => ({ id: g.id, title: g.title, progress: g.progress, habits: supporting(g.id) })),
    focusWarnings,
    today: { tasks, habits },
    reviews,
    hints,
  };
}

/** Anzeige eines Mittelwerts in Zehnteln, deutsch (67,5). */
export const formatTenths = (t: number) => `${Math.trunc(t / 10)}${t % 10 ? `,${Math.abs(t % 10)}` : ''}`;
