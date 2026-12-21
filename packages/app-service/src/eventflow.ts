/**
 * EVENTFLOW-Experiment (ADR-0101): Zuordnung zwischen der Vorlage „Eventflow“ (Kennzeichen `x-cuong-eventflow`) und dem
 * Planungs-Kern `@forge/event-engine`. Rein, ohne Datenbank: Tabellen und Felder über ihre Schlüssel, Zustände über die
 * Bezeichnungen der Auswahl. Zeiten: UTC (datetime) ↔ Minuten ab Mitternacht des Veranstaltungstags in dessen Zeitzone.
 */
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';
import { isoAt, isReady, minuteOf, parseClock, validatePlan, type Activity, type Conflict, type Instruction, type OrderState, type PlanComparison, type Problem, type Resource, type Slot, type Violation } from '@forge/event-engine';

export type EventflowTableKey = 'veranstaltung' | 'ressourcen' | 'programm' | 'revisionen' | 'anweisungen';
const TABLE_KEYS: EventflowTableKey[] = ['veranstaltung', 'ressourcen', 'programm', 'revisionen', 'anweisungen'];

/** Felder, ohne die der Leitstand nicht arbeitet (Tabelle → Schlüssel). */
const REQUIRED: Record<EventflowTableKey, string[]> = {
  veranstaltung: ['name', 'datum', 'zeitzone', 'ende', 'revision', 'fakten'],
  ressourcen: ['name', 'kapazitaet'],
  programm: ['titel', 'beginn', 'dauer', 'fix', 'status', 'ressourcen', 'vorgaenger'],
  revisionen: ['titel', 'nummer'],
  anweisungen: ['titel', 'ressource', 'programmpunkt', 'revision', 'status'],
};

export interface EventflowLayout {
  t: Record<EventflowTableKey, TableDef>;
  /** Tabelle „Wege“ (optional; ältere Installationen haben sie nicht). */
  wege: { table: TableDef; von: FieldDef; nach: FieldDef; minuten: FieldDef } | null;
  /** Tabelle „Vorschläge“ (optional): gespeicherte Vorschläge zur Freigabe auf einem anderen Gerät. */
  vorschlaege: { table: TableDef; f: (key: string) => FieldDef | null; choice: (label: string) => string | null; label: (id: unknown) => string | null } | null;
  /** Feld einer Tabelle über den Schlüssel (nur vorhandene, nicht archivierte). */
  f: (table: EventflowTableKey, key: string) => FieldDef | null;
  /** Auswahl-ID zu einer Bezeichnung. */
  choice: (table: EventflowTableKey, key: string, label: string) => string | null;
  /** Bezeichnung zu einer Auswahl-ID. */
  label: (table: EventflowTableKey, key: string, id: unknown) => string | null;
}

export const isEventflowApp = (def: AppDefinition): boolean => def['x-cuong-eventflow'] === 1;

export function eventflowLayout(def: AppDefinition): EventflowLayout | null {
  if (!isEventflowApp(def)) return null;
  const t = {} as Record<EventflowTableKey, TableDef>;
  for (const k of TABLE_KEYS) {
    const x = def.tables.find((tb) => tb.key === k && !tb.archived);
    if (!x) return null;
    t[k] = x;
  }
  const f = (table: EventflowTableKey, key: string) => t[table].fields.find((x) => x.key === key && !x.archived) ?? null;
  for (const k of TABLE_KEYS) if (REQUIRED[k].some((key) => !f(k, key))) return null;
  const wt = def.tables.find((tb) => tb.key === 'wege' && !tb.archived);
  const wf = (key: string) => wt?.fields.find((x) => x.key === key && !x.archived) ?? null;
  const [von, nach, minuten] = [wf('von'), wf('nach'), wf('minuten')];
  const wege = wt && von && nach && minuten ? { table: wt, von, nach, minuten } : null;
  const vt = def.tables.find((tb) => tb.key === 'vorschlaege' && !tb.archived);
  const vf = (key: string) => vt?.fields.find((x) => x.key === key && !x.archived) ?? null;
  const vchoices = () => ((vf('status')?.options?.choices ?? []) as { id: string; label: string }[]);
  const vorschlaege =
    vt && ['titel', 'status', 'revision', 'fakten', 'plan'].every((k) => vf(k))
      ? { table: vt, f: vf, choice: (label: string) => vchoices().find((c) => c.label === label)?.id ?? null, label: (id: unknown) => vchoices().find((c) => c.id === id)?.label ?? null }
      : null;
  const choices = (table: EventflowTableKey, key: string) => ((f(table, key)?.options?.choices ?? []) as { id: string; label: string }[]);
  return {
    t,
    wege,
    vorschlaege,
    f,
    choice: (table, key, label) => choices(table, key).find((c) => c.label === label)?.id ?? null,
    label: (table, key, id) => choices(table, key).find((c) => c.id === id)?.label ?? null,
  };
}

/** Auftragszustand ↔ Bezeichnung der Auswahl „Status“. */
export const STATE_LABEL: Record<OrderState, string> = { planned: 'Geplant', active: 'Aktiv', done: 'Erledigt', hold: 'Angehalten', cancelled: 'Abgesagt', requested: 'Angefragt' };
export const stateOf = (label: string | null): OrderState => (Object.entries(STATE_LABEL).find(([, l]) => l === label)?.[0] as OrderState | undefined) ?? 'planned';

export interface EventInfo {
  recordId: string;
  version: number;
  name: string;
  date: string;
  zone: string;
  /** Veranstaltungsende (Minuten). */
  end: number;
  /** Jetzt in Minuten (simulierte oder echte Uhr). */
  now: number;
  simulated: boolean;
  revision: number;
  facts: number;
  live: boolean;
}

export interface ItemRow {
  id: string;
  version: number;
  title: string;
  state: OrderState;
  published: string | null;
  minutes: number;
  minMinutes: number | null;
  fixed: boolean;
  optional: boolean;
  resources: string[];
  after: string[];
  before: string[];
  lag: number;
  zone: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  forecastEnd: string | null;
  baseline: string | null;
}

export interface ResourceRow {
  id: string;
  name: string;
  kind: string | null;
  capacity: number;
  contact: string | null;
}

/** Minuten eines Zeitpunkts im Veranstaltungstag; null bleibt null. */
export const minuteIn = (ev: Pick<EventInfo, 'date' | 'zone'>, iso: string | null): number | null => (iso ? minuteOf(iso, ev.date, ev.zone) : null);

/** Zeitpunkt einer Minute im Veranstaltungstag; Fehler bei Zeitumstellung (nicht existierend oder doppelt). */
export function isoIn(ev: Pick<EventInfo, 'date' | 'zone'>, minute: number): { ok: true; iso: string } | { ok: false; message: string } {
  const r = isoAt(ev.date, minute, ev.zone);
  if (r.ok) return r;
  return { ok: false, message: r.code === 'gap' ? 'Diese Ortszeit gibt es an dem Tag nicht (Zeitumstellung)' : 'Diese Ortszeit ist an dem Tag doppelt (Zeitumstellung) – bitte eindeutige Zeit wählen' };
}

/** „jetzt“: simulierte Uhr (Probelauf) oder echte Uhr in der Zone der Veranstaltung. */
export function nowMinute(ev: { date: string; zone: string; simulated: string | null }, nowIso: string): { minute: number; simulated: boolean } {
  const sim = ev.simulated ? parseClock(ev.simulated.slice(0, 5)) : null;
  if (sim !== null) return { minute: sim, simulated: true };
  return { minute: minuteOf(nowIso, ev.date, ev.zone), simulated: false };
}

/** Programmpunkte → Aktivitäten des Planers. „Vor“ wird zur Vorgängerbeziehung des anderen Punkts. */
export function toActivities(ev: EventInfo, items: readonly ItemRow[]): Activity[] {
  const extraAfter = new Map<string, string[]>();
  for (const it of items) for (const b of it.before) (extraAfter.get(b) ?? extraAfter.set(b, []).get(b)!).push(it.id);
  return items.map((it) => ({
    id: it.id,
    title: it.title,
    minutes: Math.max(1, it.minutes),
    minMinutes: it.minMinutes,
    resources: it.resources,
    after: [...new Set([...it.after, ...(extraAfter.get(it.id) ?? [])])],
    lag: it.lag,
    fixed: it.fixed,
    optional: it.optional,
    published: minuteIn(ev, it.published),
    state: it.state,
    actualStart: minuteIn(ev, it.actualStart),
    actualEnd: minuteIn(ev, it.actualEnd),
    forecastEnd: minuteIn(ev, it.forecastEnd),
    zone: placeKey(it.zone),
  }));
}

/** Ort als Schlüssel: Groß-/Kleinschreibung und Leerraum am Rand zählen nicht („Saal“ = „ saal “). */
export const placeKey = (s: string | null | undefined): string | null => {
  const k = (s ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE');
  return k ? k : null;
};

export interface WayRow {
  from: string;
  to: string;
  minutes: number;
}

export function toProblem(ev: EventInfo, items: readonly ItemRow[], resources: readonly ResourceRow[], include: readonly string[] = [], ways: readonly WayRow[] = []): Problem {
  const res: Resource[] = resources.map((r) => ({ id: r.id, name: r.name, capacity: Math.max(1, r.capacity) }));
  const transfers = ways.flatMap((w) => {
    const from = placeKey(w.from);
    const to = placeKey(w.to);
    return from && to && from !== to && Number.isInteger(w.minutes) && w.minutes >= 0 ? [{ from, to, minutes: w.minutes }] : [];
  });
  return { now: ev.now, horizon: ev.end, activities: toActivities(ev, items), resources: res, include: [...include], transfers };
}

/** Veröffentlichter Plan mit Ist-Zeiten und Prognosen – Grundlage der Warnungen im Leitstand. */
export function publishedSlots(problem: Problem): Record<string, Slot> {
  const out: Record<string, Slot> = {};
  for (const a of problem.activities) {
    if (a.state === 'cancelled' || a.state === 'requested') continue;
    if (a.state === 'done' && a.actualStart != null && a.actualEnd != null) out[a.id] = { id: a.id, present: true, start: a.actualStart, end: a.actualEnd, shortenedBy: 0, reason: { kind: 'frozen' } };
    else if (a.state === 'active' && a.actualStart != null) out[a.id] = { id: a.id, present: true, start: a.actualStart, end: Math.max(a.forecastEnd ?? a.actualStart + a.minutes, problem.now), shortenedBy: 0, reason: { kind: 'frozen' } };
    else if (a.published != null) out[a.id] = { id: a.id, present: true, start: a.published, end: a.published + a.minutes, shortenedBy: 0, reason: { kind: 'published' } };
  }
  return out;
}

export type AlertKind = 'conflict' | 'missed_fixed' | 'late_start' | 'unacknowledged' | 'pending_request' | 'unscheduled';

export interface EventflowAlert {
  kind: AlertKind;
  ids: string[];
  message: string;
}

/** Warnungen zum veröffentlichten Stand (ohne Vorschlag): Konflikte durch Verzug, verpasste feste Zeiten, überfällige Starts. */
export function alertsFor(problem: Problem): EventflowAlert[] {
  const out: EventflowAlert[] = [];
  const slots = publishedSlots(problem);
  const relevant = problem.activities.filter((a) => slots[a.id]);
  const check: Problem = { ...problem, activities: relevant.map((a) => (a.state === 'planned' || a.state === 'hold' ? { ...a, state: 'planned' as const } : a)), include: [] };
  // „beginnt vor jetzt“ ist für überfällige Starts eigens gemeldet; Prüfung des Plans ohne diese Regel
  const violations: Violation[] = validatePlan({ ...check, now: -Infinity }, slots).filter((v) => v.code !== 'backdated');
  const seen = new Set<string>();
  for (const v of violations) {
    const key = `${v.code}:${v.ids.join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind: 'conflict', ids: v.ids, message: v.message });
  }
  for (const a of relevant) {
    if (a.state !== 'planned' || a.published == null || a.published >= problem.now) continue;
    out.push({ kind: a.fixed ? 'missed_fixed' : 'late_start', ids: [a.id], message: a.id });
  }
  for (const a of problem.activities) {
    if (a.state === 'requested') out.push({ kind: 'pending_request', ids: [a.id], message: a.id });
    else if (a.state === 'planned' && a.published == null) out.push({ kind: 'unscheduled', ids: [a.id], message: a.id });
  }
  return out;
}

export interface EventflowItemView {
  id: string;
  version: number;
  title: string;
  state: OrderState;
  ready: boolean;
  start: number | null;
  end: number | null;
  minutes: number;
  fixed: boolean;
  optional: boolean;
  resources: string[];
  after: string[];
  actualStart: number | null;
  actualEnd: number | null;
  forecastEnd: number | null;
  baseline: number | null;
  zone: string | null;
}

export function itemViews(ev: EventInfo, items: readonly ItemRow[]): EventflowItemView[] {
  const acts = toActivities(ev, items);
  return acts
    .map((a, i) => ({
      id: a.id,
      version: items[i]!.version,
      title: a.title,
      state: a.state,
      ready: isReady(a, acts),
      start: a.published ?? null,
      end: a.published != null ? a.published + a.minutes : null,
      minutes: a.minutes,
      fixed: a.fixed,
      optional: a.optional,
      resources: [...a.resources],
      after: [...a.after],
      actualStart: a.actualStart ?? null,
      actualEnd: a.actualEnd ?? null,
      forecastEnd: a.forecastEnd ?? null,
      baseline: minuteIn(ev, items[i]!.baseline),
      zone: items[i]!.zone,
    }))
    .sort((x, y) => (x.actualStart ?? x.start ?? 1e9) - (y.actualStart ?? y.start ?? 1e9) || (x.title < y.title ? -1 : 1));
}

export interface EventflowInstruction {
  id: string;
  version: number;
  title: string;
  resource: string | null;
  item: string | null;
  revision: number;
  from: number | null;
  to: number | null;
  status: 'open' | 'acknowledged' | 'superseded';
  acknowledgedAt: number | null;
}

export interface EventflowRevision {
  id: string;
  number: number;
  releasedAt: string | null;
  summary: string | null;
}

/** Ganzer Stand einer Eventflow-App, in einer Transaktion gelesen. */
export interface EventflowData {
  ev: EventInfo;
  items: ItemRow[];
  resources: ResourceRow[];
  revisions: EventflowRevision[];
  instructions: EventflowInstruction[];
  ways: WayRow[];
  /** Offene gespeicherte Vorschläge (ohne Prüfung auf Aktualität). */
  stored: StoredRow[];
}

/** Inhalt des Felds „Plan“ eines gespeicherten Vorschlags (Version 1). */
export interface StoredPlan {
  v: 1;
  include: string[];
  pins: Record<string, number>;
  slots: Record<string, { present: boolean; start: number; end: number }>;
  changes: { id: string; title: string; kind: string; from: number | null; to: number | null; shortenedBy: number; needsConsent: boolean }[];
}

export interface StoredRow {
  id: string;
  version: number;
  title: string;
  baseRevision: number;
  factsVersion: number;
  created: string | null;
  expires: string | null;
  summary: string | null;
  plan: StoredPlan | null;
}

/** Plan-JSON prüfen (nie ausführen): nur bekannte Felder mit passenden Typen, sonst null. */
export function parseStoredPlan(text: unknown): StoredPlan | null {
  if (typeof text !== 'string' || text.length > 200_000) return null;
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    return null;
  }
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  if (o.v !== 1 || !Array.isArray(o.include) || !o.slots || typeof o.slots !== 'object' || !Array.isArray(o.changes)) return null;
  const isInt = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n);
  const slots: StoredPlan['slots'] = {};
  for (const [id, v] of Object.entries(o.slots as Record<string, unknown>)) {
    const sl = v as Record<string, unknown> | null;
    if (!sl || !isInt(sl.start) || !isInt(sl.end) || typeof sl.present !== 'boolean') return null;
    slots[id] = { present: sl.present, start: sl.start, end: sl.end };
  }
  const pins: Record<string, number> = {};
  for (const [id, m] of Object.entries((o.pins ?? {}) as Record<string, unknown>)) if (isInt(m)) pins[id] = m;
  const changes: StoredPlan['changes'] = [];
  for (const c of o.changes as Record<string, unknown>[]) {
    if (!c || typeof c.id !== 'string' || typeof c.title !== 'string' || typeof c.kind !== 'string') return null;
    changes.push({ id: c.id, title: c.title, kind: c.kind, from: isInt(c.from) ? c.from : null, to: isInt(c.to) ? c.to : null, shortenedBy: isInt(c.shortenedBy) ? c.shortenedBy : 0, needsConsent: c.needsConsent === true });
  }
  return { v: 1, include: (o.include as unknown[]).filter((i): i is string => typeof i === 'string'), pins, slots, changes };
}

/** Gespeicherter Vorschlag im Lagebild, mit Aktualität gegen den jetzigen Stand. */
export interface EventflowStoredProposal {
  id: string;
  title: string;
  created: number | null;
  expires: number | null;
  baseRevision: number;
  factsVersion: number;
  /** null = gültig; sonst warum nicht mehr freigebbar. */
  stale: 'revision' | 'facts' | 'expired' | 'broken' | null;
  changes: StoredPlan['changes'];
}

/** Lagebild für den Leitstand. */
export interface EventflowSnapshot {
  event: Omit<EventInfo, 'recordId' | 'version'>;
  items: EventflowItemView[];
  resources: ResourceRow[];
  alerts: EventflowAlert[];
  instructions: EventflowInstruction[];
  revisions: { number: number; releasedAt: number | null; summary: string | null }[];
  stored: EventflowStoredProposal[];
}

export interface EventflowActInput {
  kind: 'forecast' | 'extend' | 'start' | 'complete' | 'hold' | 'resume' | 'cancel';
  itemId: string;
  minutes?: number;
  consent?: boolean;
  reason?: string;
  clientOpId?: string;
}

export interface EventflowRequestInput {
  title: string;
  minutes: number;
  resourceIds?: string[];
  afterIds?: string[];
  beforeIds?: string[];
  optional?: boolean;
  /** Ort (Feld „Ort“); Wegzeiten aus der Tabelle „Wege“. */
  place?: string;
  clientOpId?: string;
}

export interface EventflowPlan {
  slots: Record<string, { present: boolean; start: number; end: number }>;
  score: number[];
  comparison: PlanComparison;
  instructions: Instruction[];
  /** Unabhängige Prüfung (soll leer sein). */
  violations: string[];
}

export interface EventflowProposal {
  status: 'optimal' | 'feasible' | 'infeasible' | 'unknown';
  optimal: boolean;
  baseRevision: number;
  factsVersion: number;
  include: string[];
  /** Angewandte Wünsche „nicht vor“ (Minute je Programmpunkt). */
  pins: Record<string, number>;
  now: number;
  /** Ablauf (Uhr des Geräts, ms) – 120 Sekunden nach der Berechnung. */
  expiresAtMs: number;
  /** Ablauf spätestens zum nächsten betroffenen Beginn (Minute). */
  expiresAtMinute: number | null;
  plans: EventflowPlan[];
  conflicts: Conflict[];
}

export interface EventflowApproveInput {
  baseRevision: number;
  factsVersion: number;
  include?: string[];
  slots: Record<string, { present?: boolean; start: number; end: number }>;
  consents?: string[];
  expiresAtMs?: number;
  expiresAtMinute?: number | null;
  clientOpId?: string;
}

export interface EventflowSaveInput {
  baseRevision: number;
  factsVersion: number;
  include?: string[];
  pins?: Record<string, number>;
  slots: Record<string, { present?: boolean; start: number; end: number }>;
  clientOpId?: string;
}
