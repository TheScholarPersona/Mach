/**
 * Planer (ADR-0101, angelehnt an EVENTFLOW SCHEDULING_ENGINE): exakte Suche mit Verzweigen und Beschränken statt CP-SAT.
 *
 * - Feste Fakten: erledigte Aufträge (Ist-Zeiten) und laufende Aufträge (Beginn, Ende = Prognose, mindestens jetzt).
 * - Offene Punkte: Beginn ≥ jetzt, ≥ frühester Beginn, ≥ veröffentlichter Beginn (außer allowEarlier), feste Punkte genau zum
 *   veröffentlichten Beginn; Ende ≤ Fenster bzw. spätestes Ende; Vorgänger mit Übergangszeit; Kapazität je Ressource;
 *   Wegzeiten zwischen Orten für Ressourcen mit Kapazität 1. Feste Zeiten werden nie gelockert.
 * - Rangfolge lexikografisch: entfallene Punkte, gekürzte Minuten, verschobene veröffentlichte Punkte, Summe der Verschiebung,
 *   Ende des Programms; Gleichstand nach stabiler ID (Reihenfolge der Suche).
 * - Suche: serielle Einplanung in der Reihenfolge der Beginnzeiten (jeder „aktive“ Plan entsteht so genau einmal), je Punkt
 *   frühester zulässiger Beginn, optional gekürzt oder (optionale Punkte) entfallen. Schranke aus dem bisher Besten.
 * - Bis zu drei verschiedene zulässige Pläne; Zeitbudget mit Kennzeichen „optimal“ nur bei vollständiger Suche.
 */
import type { Activity, Conflict, Problem, Reason, Schedule, Score, Slot, SolveResult } from './types.ts';

export interface SolveOptions {
  /** Höchstzahl an Alternativen (Standard 3). */
  alternatives?: number;
  /** Zeitbudget in Millisekunden (Standard 2000). */
  budgetMs?: number;
  /** Höchstzahl an Suchknoten (Schutz für Tests, Standard 2 000 000). */
  maxNodes?: number;
  /** Uhr für das Zeitbudget (Tests). */
  clock?: () => number;
  /** Erklärung: zuerst den Beginn dieses Punkts minimieren (frühest möglicher Beginn). */
  focus?: string;
}

interface Interval {
  id: string;
  start: number;
  end: number;
  zone: string | null;
}

export interface Prepared {
  problem: Problem;
  /** Im Plan enthaltene Punkte (ohne abgesagte und nicht aufgenommene Anfragen). */
  acts: Activity[];
  byId: Map<string, Activity>;
  /** Vorgänger, die im Plan enthalten sind. */
  preds: Map<string, string[]>;
  succs: Map<string, string[]>;
  frozen: Map<string, { start: number; end: number }>;
  pending: Activity[];
  capacity: Map<string, number>;
  travel: (a: string | null, b: string | null) => number | null;
  lowerBound: Map<string, { value: number; reason: Reason }>;
  mandatory: Set<string>;
}

const TERMINAL = new Set(['cancelled']);

/** Bereitet ein Problem auf; meldet Strukturfehler (Zyklen, unbekannte Bezüge, verpasste feste Zeiten) als Konflikte. */
export function prepare(problem: Problem): { ok: true; p: Prepared } | { ok: false; conflicts: Conflict[] } {
  const include = new Set(problem.include ?? []);
  const acts = problem.activities.filter((a) => !TERMINAL.has(a.state) && (a.state !== 'requested' || include.has(a.id)));
  const byId = new Map(acts.map((a) => [a.id, a]));
  const conflicts: Conflict[] = [];
  const capacity = new Map(problem.resources.map((r) => [r.id, Math.max(1, Math.floor(r.capacity))]));
  for (const a of acts) {
    for (const r of a.resources) if (!capacity.has(r)) conflicts.push({ code: 'unknown_ref', id: a.id, chain: [a.id], required: null, earliest: null, detail: r });
  }
  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>(acts.map((a) => [a.id, []]));
  for (const a of acts) {
    const ps = [...new Set(a.after)].filter((p) => byId.has(p) && p !== a.id).sort();
    preds.set(a.id, ps);
    for (const p of ps) succs.get(p)!.push(a.id);
  }
  // Zyklen vor dem Lösen ablehnen (Kahn)
  const indeg = new Map(acts.map((a) => [a.id, preds.get(a.id)!.length]));
  const queue = acts.filter((a) => indeg.get(a.id) === 0).map((a) => a.id);
  let seen = 0;
  while (queue.length) {
    const x = queue.shift()!;
    seen++;
    for (const s of succs.get(x)!) {
      indeg.set(s, indeg.get(s)! - 1);
      if (indeg.get(s) === 0) queue.push(s);
    }
  }
  if (seen < acts.length) {
    const inCycle = acts.filter((a) => indeg.get(a.id)! > 0).map((a) => a.id).sort();
    conflicts.push({ code: 'cycle', id: inCycle[0] ?? null, chain: inCycle, required: null, earliest: null });
  }
  const frozen = new Map<string, { start: number; end: number }>();
  for (const a of acts) {
    if (a.state === 'done' && a.actualStart != null && a.actualEnd != null) frozen.set(a.id, { start: a.actualStart, end: a.actualEnd });
    else if (a.state === 'active' && a.actualStart != null) {
      const planned = a.actualStart + a.minutes;
      frozen.set(a.id, { start: a.actualStart, end: Math.max(a.forecastEnd ?? planned, problem.now) });
    }
  }
  const pending = acts.filter((a) => !frozen.has(a.id)).sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const lowerBound = new Map<string, { value: number; reason: Reason }>();
  for (const a of pending) {
    let lb: { value: number; reason: Reason } = { value: problem.now, reason: { kind: 'now' } };
    if (a.earliest != null && a.earliest > lb.value) lb = { value: a.earliest, reason: { kind: 'earliest' } };
    if (!problem.allowEarlier && a.published != null && a.published > lb.value) lb = { value: a.published, reason: { kind: 'published' } };
    if (a.fixed && a.published != null) {
      if (a.published < problem.now) conflicts.push({ code: 'missed_fixed', id: a.id, chain: [a.id], required: a.published, earliest: problem.now });
      lb = { value: a.published, reason: { kind: 'fixed' } };
    }
    lowerBound.set(a.id, lb);
  }
  const travelTable = new Map((problem.transfers ?? []).map((t) => [`${t.from}\u0000${t.to}`, t.minutes]));
  const travel = (x: string | null, y: string | null): number | null => {
    if (!x || !y || x === y) return 0;
    return travelTable.get(`${x}\u0000${y}`) ?? travelTable.get(`${y}\u0000${x}`) ?? null;
  };
  const mandatory = new Set(acts.filter((a) => !a.optional || a.state === 'requested').map((a) => a.id));
  if (conflicts.length) return { ok: false, conflicts };
  return { ok: true, p: { problem, acts, byId, preds, succs, frozen, pending, capacity, travel, lowerBound, mandatory } };
}

const cmp = (a: readonly number[], b: readonly number[]): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
};

/** Kann [start, end) mit Ort `zone` auf Ressource `r` liegen? Liefert sonst die frühestmögliche nächste Startzeit. */
function fits(p: Prepared, r: string, busy: Interval[], start: number, end: number, zone: string | null): { ok: true } | { ok: false; next: number; blocker: Interval; travel: number } {
  const cap = p.capacity.get(r) ?? 1;
  if (cap === 1) {
    for (const b of busy) {
      const tBefore = p.travel(b.zone, zone);
      const tAfter = p.travel(zone, b.zone);
      // fehlender Weg zwischen zwei Orten: nicht nacheinander einplanbar
      const before = tBefore === null ? Infinity : tBefore;
      const after = tAfter === null ? Infinity : tAfter;
      if (b.end + before <= start || end + after <= b.start) continue;
      return { ok: false, next: b.end + (before === Infinity ? 0 : before), blocker: b, travel: before === Infinity ? 0 : before };
    }
    return { ok: true };
  }
  // mehrere Einheiten: höchste Belegung im Intervall
  const points = [start, ...busy.filter((b) => b.start > start && b.start < end).map((b) => b.start)];
  for (const t of points) {
    const using = busy.filter((b) => b.start <= t && t < b.end);
    if (using.length >= cap) {
      const first = using.reduce((m, b) => (b.end < m.end ? b : m));
      return { ok: false, next: first.end, blocker: first, travel: 0 };
    }
  }
  return { ok: true };
}

/** Frühester zulässiger Beginn ≥ lb für Dauer `dur`; bei festen Punkten nur genau lb. */
function earliestFit(p: Prepared, a: Activity, lb: number, dur: number, busy: Map<string, Interval[]>, fixedAt: number | null): { start: number; blocked: Reason | null } | null {
  let t = fixedAt ?? lb;
  let blocked: Reason | null = null;
  for (let guard = 0; guard < 10_000; guard++) {
    let moved = false;
    for (const r of a.resources) {
      const f = fits(p, r, busy.get(r) ?? [], t, t + dur, a.zone ?? null);
      if (!f.ok) {
        if (fixedAt !== null) return null;
        if (f.next <= t) return null;
        t = f.next;
        blocked = f.travel > 0 ? { kind: 'travel', resource: r, id: f.blocker.id, minutes: f.travel } : { kind: 'resource', resource: r, id: f.blocker.id };
        moved = true;
        break;
      }
    }
    if (!moved) return { start: t, blocked };
  }
  return null;
}

export function solve(problem: Problem, opts: SolveOptions = {}): SolveResult {
  const prep = prepare(problem);
  if (!prep.ok) return { status: 'infeasible', conflicts: prep.conflicts, nodes: 0 };
  const r = search(prep.p, opts);
  if (r.schedules.length) return { status: r.complete ? 'optimal' : 'feasible', schedules: r.schedules, nodes: r.nodes };
  if (!r.complete) return { status: 'unknown', nodes: r.nodes };
  return { status: 'infeasible', conflicts: explainInfeasible(prep.p, opts), nodes: r.nodes };
}

interface SearchResult {
  schedules: Schedule[];
  complete: boolean;
  nodes: number;
}

export function search(p: Prepared, opts: SolveOptions = {}): SearchResult {
  const K = Math.max(1, opts.alternatives ?? 3);
  const clock = opts.clock ?? (() => Date.now());
  const deadline = clock() + (opts.budgetMs ?? 2000);
  const maxNodes = opts.maxNodes ?? 2_000_000;
  const { problem } = p;
  const best: (Schedule & { key: number[] })[] = [];
  const focus = opts.focus ?? null;
  const seen = new Set<string>();
  let nodes = 0;
  let complete = true;

  const busy = new Map<string, Interval[]>();
  const slots: Record<string, Slot> = {};
  for (const [id, f] of p.frozen) {
    const a = p.byId.get(id)!;
    slots[id] = { id, present: true, start: f.start, end: f.end, shortenedBy: 0, reason: { kind: 'frozen' } };
    for (const r of a.resources) (busy.get(r) ?? busy.set(r, []).get(r)!).push({ id, start: f.start, end: f.end, zone: a.zone ?? null });
  }
  const resolved = new Set(p.frozen.keys());
  const remaining = new Set(p.pending.map((a) => a.id));
  const frozenEnd = Math.max(0, ...[...p.frozen.values()].map((f) => f.end));

  /** Statischer frühester Beginn ohne Ressourcen (für die Schranke). */
  const staticLb = new Map<string, number>();
  {
    const order = topo(p);
    for (const id of order) {
      if (p.frozen.has(id)) continue;
      const a = p.byId.get(id)!;
      let v = p.lowerBound.get(id)!.value;
      for (const q of p.preds.get(id)!) {
        const qa = p.byId.get(q)!;
        const end = p.frozen.get(q)?.end ?? (staticLb.get(q)! + (qa.minMinutes ?? qa.minutes));
        v = Math.max(v, end + (a.lag ?? 0));
      }
      staticLb.set(id, v);
    }
  }

  const worst = (): number[] | null => (best.length < K ? null : best[best.length - 1]!.key);
  const withFocus = (score: Score, focusStart: number): number[] => (focus ? [focusStart, ...score] : [...score]);

  const record = (score: Score) => {
    const copy: Record<string, Slot> = {};
    for (const [k, v] of Object.entries(slots)) copy[k] = { ...v };
    const key = Object.keys(copy).sort().map((k) => `${k}:${copy[k]!.present ? copy[k]!.start + '-' + copy[k]!.end : 'x'}`).join('|');
    if (seen.has(key)) return;
    seen.add(key);
    best.push({ slots: copy, score, key: withFocus(score, focus ? (copy[focus]?.start ?? 0) : 0) });
    best.sort((x, y) => cmp(x.key, y.key));
    if (best.length > K) best.pop();
  };

  const dfs = (lastStart: number, lastId: string, acc: [number, number, number, number], makespan: number) => {
    if (!complete) return;
    if (++nodes > maxNodes || (nodes % 512 === 0 && clock() > deadline)) {
      complete = false;
      return;
    }
    if (!remaining.size) {
      record([acc[0], acc[1], acc[2], acc[3], makespan]);
      return;
    }
    // Schranke: jeder offene Pflichtpunkt beginnt frühestens bei max(statisch, letzter Beginn)
    const w = worst();
    if (w) {
      let moved = acc[2];
      let disp = acc[3];
      let span = makespan;
      for (const id of remaining) {
        const a = p.byId.get(id)!;
        if (!p.mandatory.has(id)) continue;
        const lb = Math.max(staticLb.get(id)!, lastStart);
        if (a.published != null && lb > a.published) {
          moved++;
          disp += lb - a.published;
        }
        span = Math.max(span, lb + (a.minMinutes ?? a.minutes));
      }
      const focusLb = focus ? (slots[focus] ? slots[focus]!.start : Math.max(staticLb.get(focus) ?? 0, lastStart)) : 0;
      if (cmp(withFocus([acc[0], acc[1], moved, disp, span], focusLb), w) >= 0) return;
    }
    const eligible = [...remaining].filter((id) => p.preds.get(id)!.every((q) => resolved.has(q)));
    const candidates: { id: string; start: number; dur: number; reason: Reason }[] = [];
    for (const id of eligible) {
      const a = p.byId.get(id)!;
      const predsDropped = p.preds.get(id)!.some((q) => !slots[q]!.present);
      if (predsDropped) {
        // ohne anwesende Vorgänger kein anwesender Nachfolger
        if (!p.mandatory.has(id)) candidates.push({ id, start: -1, dur: 0, reason: { kind: 'now' } });
        continue;
      }
      const lb0 = p.lowerBound.get(id)!;
      let lb = lb0.value;
      let reason: Reason = lb0.reason;
      for (const q of p.preds.get(id)!) {
        const v = slots[q]!.end + (a.lag ?? 0);
        if (v > lb) {
          lb = v;
          reason = { kind: 'pred', id: q, lag: a.lag ?? 0 };
        }
      }
      const fixedAt = a.fixed && a.published != null ? a.published : null;
      if (fixedAt !== null && lb > fixedAt) continue; // fester Beginn nicht erreichbar
      const durations = a.minMinutes != null && a.minMinutes < a.minutes ? [a.minutes, Math.max(1, a.minMinutes)] : [a.minutes];
      for (const dur of durations) {
        const fit = earliestFit(p, a, lb, dur, busy, fixedAt);
        if (!fit) continue;
        const end = fit.start + dur;
        if (end > problem.horizon || (a.latestEnd != null && end > a.latestEnd)) continue;
        const why: Reason = fixedAt !== null ? { kind: 'fixed' } : (fit.blocked ?? reason);
        candidates.push({ id, start: fit.start, dur, reason: why });
      }
      if (!p.mandatory.has(id)) candidates.push({ id, start: -1, dur: 0, reason: { kind: 'now' } });
    }
    // Reihenfolge der Beginnzeiten (Gleichstand nach ID) – jeder aktive Plan genau einmal
    const ordered = candidates.filter((c) => c.start < 0 || c.start > lastStart || (c.start === lastStart && c.id > lastId));
    ordered.sort((x, y) => (x.start < 0 ? 1 : 0) - (y.start < 0 ? 1 : 0) || x.start - y.start || (x.id < y.id ? -1 : 1) || y.dur - x.dur);
    for (const c of ordered) {
      if (!complete) return;
      const a = p.byId.get(c.id)!;
      remaining.delete(c.id);
      resolved.add(c.id);
      if (c.start < 0) {
        slots[c.id] = { id: c.id, present: false, start: a.published ?? 0, end: a.published ?? 0, shortenedBy: 0, reason: c.reason };
        dfs(lastStart, lastId, [acc[0] + 1, acc[1], acc[2] + (a.published != null ? 1 : 0), acc[3]], makespan);
      } else {
        const end = c.start + c.dur;
        slots[c.id] = { id: c.id, present: true, start: c.start, end, shortenedBy: a.minutes - c.dur, reason: c.reason };
        for (const r of a.resources) (busy.get(r) ?? busy.set(r, []).get(r)!).push({ id: c.id, start: c.start, end, zone: a.zone ?? null });
        const movedNow = a.published != null && c.start !== a.published;
        dfs(c.start, c.id, [acc[0], acc[1] + (a.minutes - c.dur), acc[2] + (movedNow ? 1 : 0), acc[3] + (a.published != null ? Math.abs(c.start - a.published) : 0)], Math.max(makespan, end));
        for (const r of a.resources) {
          const list = busy.get(r)!;
          list.splice(list.findIndex((x) => x.id === c.id), 1);
        }
      }
      delete slots[c.id];
      resolved.delete(c.id);
      remaining.add(c.id);
    }
  };
  dfs(-Infinity, '', [0, 0, 0, 0], frozenEnd);
  return { schedules: best.map(({ slots: sl, score }) => ({ slots: sl, score })), complete, nodes };
}

/** Topologische Reihenfolge (Zyklen sind in prepare ausgeschlossen). */
export function topo(p: Prepared): string[] {
  const indeg = new Map(p.acts.map((a) => [a.id, p.preds.get(a.id)!.length]));
  const out: string[] = [];
  const queue = p.acts.filter((a) => indeg.get(a.id) === 0).map((a) => a.id).sort();
  while (queue.length) {
    const x = queue.shift()!;
    out.push(x);
    for (const s of [...p.succs.get(x)!].sort()) {
      indeg.set(s, indeg.get(s)! - 1);
      if (indeg.get(s) === 0) queue.push(s);
    }
  }
  return out;
}

/**
 * Erklärt Unlösbarkeit über Annahmegruppen: Je fester Punkt wird nur dessen Festlegung zu „frühestens“ gelockert und gelöst.
 * Gelingt das, ist der Konflikt nachgewiesen: frühester Beginn und die Kette der Gründe. Sonst Fenster- oder Kapazitätskonflikt.
 */
export function explainInfeasible(p: Prepared, opts: SolveOptions = {}): Conflict[] {
  const out: Conflict[] = [];
  // Feste Punkte in zeitlicher Reihenfolge: den Punkt, alle späteren festen Punkte und das Veranstaltungsende lockern und den
  // frühesten Beginn des Punkts bestimmen. Der erste nicht haltbare feste Punkt ist die Ursache; spätere sind meist Folgen.
  const fixed = p.pending.filter((a) => a.fixed && a.published != null).sort((a, b) => a.published! - b.published! || (a.id < b.id ? -1 : 1));
  const budget = Math.max(200, Math.floor((opts.budgetMs ?? 2000) / Math.max(1, fixed.length + 1)));
  for (const f of fixed) {
    const loose = new Set(fixed.filter((x) => x.published! >= f.published!).map((x) => x.id));
    const relaxed: Problem = { ...p.problem, horizon: Math.max(p.problem.horizon, 2 * 1440), activities: p.problem.activities.map((a) => (loose.has(a.id) ? { ...a, fixed: false } : a)) };
    const prep = prepare(relaxed);
    if (!prep.ok) continue;
    const r = search(prep.p, { ...opts, alternatives: 1, budgetMs: budget, focus: f.id });
    const s = r.schedules[0];
    if (!s) continue;
    const slot = s.slots[f.id]!;
    if (!slot.present || slot.start === f.published) continue;
    out.push({ code: 'fixed_late', id: f.id, chain: chainOf(s.slots, f.id), required: f.published, earliest: slot.start });
    break;
  }
  if (out.length) return out;
  // Fenster: statische Kette ohne Ressourcen über das Ende hinaus?
  const order = topo(p);
  const es = new Map<string, number>();
  for (const id of order) {
    const a = p.byId.get(id)!;
    const fz = p.frozen.get(id);
    if (fz) {
      es.set(id, fz.start);
      continue;
    }
    let v = p.lowerBound.get(id)!.value;
    for (const q of p.preds.get(id)!) v = Math.max(v, (p.frozen.get(q)?.end ?? es.get(q)! + (p.byId.get(q)!.minMinutes ?? p.byId.get(q)!.minutes)) + (a.lag ?? 0));
    es.set(id, v);
    const end = v + (a.minMinutes ?? a.minutes);
    const limit = Math.min(p.problem.horizon, a.latestEnd ?? Infinity);
    if (end > limit) out.push({ code: 'deadline', id, chain: [id], required: limit, earliest: end });
  }
  if (out.length) return out;
  return [{ code: 'capacity', id: null, chain: p.pending.map((a) => a.id), required: null, earliest: null }];
}

/** Kette der Gründe rückwärts ab einem Punkt (Vorgänger, belegte Ressource, Wegzeit) bis zu einer festen Tatsache. */
export function chainOf(slots: Record<string, Slot>, id: string): string[] {
  const chain = [id];
  let cur = slots[id];
  for (let i = 0; cur && i < 100; i++) {
    const r = cur.reason;
    const next = r.kind === 'pred' || r.kind === 'resource' || r.kind === 'travel' ? r.id : null;
    if (!next || chain.includes(next)) break;
    chain.unshift(next);
    cur = slots[next];
  }
  return chain;
}
