import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { chainOf, clock, comparePlan, completeOrder, extendOrder, forecastOrder, instructionsFor, isoAt, minuteOf, parseClock, solve, startOrder, validatePlan, cancelOrder, type Activity, type Problem } from '../src/index.ts';

/** Referenzfall aus dem EVENTFLOW-Kit (unverändert übernommen). Erwartete Zeiten werden dem Planer nie übergeben. */
const DEMO = JSON.parse(readFileSync(new URL('./demo-wedding.json', import.meta.url), 'utf8')) as {
  now: string;
  end: string;
  active: string;
  items: { id: string; baseline: string | null; minutes: number; resources: string[]; after: string[]; fixed: boolean }[];
  changes: { remainingMinutes: number; insert: string; before: string };
  expectedStarts: Record<string, string>;
  blockedVariant: { edge: [string, string]; lagMinutes: number };
};
const m = (t: string) => parseClock(t)!;

function wedding(opts: { remaining?: number; lag?: number; withChanges?: boolean } = {}): Problem {
  const now = m(DEMO.now);
  const withChanges = opts.withChanges ?? true;
  const activities: Activity[] = DEMO.items.map((it) => {
    const active = it.id === DEMO.active;
    const after = [...it.after];
    if (withChanges && it.id === DEMO.changes.before) after.push(DEMO.changes.insert);
    const lag = opts.lag && it.id === DEMO.blockedVariant.edge[1] ? opts.lag : 0;
    return {
      id: it.id,
      title: it.id,
      minutes: it.minutes,
      resources: it.resources,
      after,
      lag,
      fixed: it.fixed,
      optional: false,
      published: it.baseline ? m(it.baseline) : null,
      state: it.baseline === null ? 'requested' : active ? 'active' : 'planned',
      actualStart: active ? m(it.baseline!) : null,
      forecastEnd: active && withChanges ? now + (opts.remaining ?? DEMO.changes.remainingMinutes) : null,
    };
  });
  const resources = [...new Set(DEMO.items.flatMap((i) => i.resources))].map((id) => ({ id, capacity: 1 }));
  return { now, horizon: m(DEMO.end), activities, resources, include: withChanges ? [DEMO.changes.insert] : [] };
}

describe('T01 Referenzfall Hochzeit', () => {
  it('Ausgangsplan ist gültig', () => {
    const p = wedding({ withChanges: false });
    const slots = Object.fromEntries(p.activities.filter((a) => a.published != null).map((a) => [a.id, { id: a.id, present: true, start: a.published!, end: a.published! + a.minutes, shortenedBy: 0, reason: { kind: 'published' as const } }]));
    expect(validatePlan({ ...p, now: m('16:00') , activities: p.activities.map((a) => ({ ...a, state: a.state === 'active' ? 'planned' : a.state })) }, slots)).toEqual([]);
  });

  it('nach Verzug und zusätzlicher Rede: frühestes Optimum wie erwartet, unabhängig geprüft', () => {
    const p = wedding();
    const r = solve(p);
    expect(r.status).toBe('optimal');
    if (r.status !== 'optimal') return;
    const best = r.schedules[0]!;
    const starts = Object.fromEntries(Object.entries(best.slots).map(([k, s]) => [k, clock(s.start)]));
    expect(starts).toEqual(DEMO.expectedStarts);
    expect(validatePlan(p, best.slots)).toEqual([]);
    for (const s of r.schedules) expect(validatePlan(p, s.slots)).toEqual([]);
    const cmp = comparePlan(p, best);
    expect(cmp.fixed.map((f) => [f.id, f.slack])).toEqual([['dinner', 0], ['dance', 5]]);
    expect(cmp.changes.find((c) => c.id === 'group')).toMatchObject({ kind: 'moved', delta: 30, reason: { kind: 'pred', id: 'shoot' } });
    expect(cmp.changes.find((c) => c.id === 'speech')).toMatchObject({ kind: 'moved', delta: 120, reason: { kind: 'resource', id: 'dinner' } });
    expect(cmp.changes.find((c) => c.id === 'extra')).toMatchObject({ kind: 'added', to: m('19:45') });
    // Anweisungen: Fotograf bekommt Gruppenfotos, Küche bekommt die Torte, Abendessen bleibt ohne Anweisung
    const ins = instructionsFor(cmp, p.activities);
    expect(ins.some((i) => i.recipient === 'photo' && i.activityId === 'group')).toBe(true);
    expect(ins.some((i) => i.recipient === 'kitchen' && i.activityId === 'cake')).toBe(true);
    expect(ins.some((i) => i.activityId === 'dinner' || i.activityId === 'dance')).toBe(false);
  });

  it('erwartete Zeiten sind nicht Teil der Eingabe', () => {
    expect(JSON.stringify(wedding())).not.toContain('expectedStarts');
  });

  it('zweite Meldung 17:35: Gruppenfotos passen nicht mehr vor das Abendessen – Blocker mit Kette', () => {
    const r = solve(wedding({ remaining: 50 }));
    expect(r.status).toBe('infeasible');
    if (r.status !== 'infeasible') return;
    expect(r.conflicts[0]).toMatchObject({ code: 'fixed_late', id: 'dinner', required: m('18:00'), earliest: m('18:05') });
    expect(r.conflicts[0]!.chain).toEqual(['shoot', 'group', 'dinner']);
  });
});

describe('T02 Kapazität und Übergang', () => {
  it('5 Minuten Übergang nach den Gruppenfotos: unlösbar, Abendessen frühestens 18:05', () => {
    const r = solve(wedding({ lag: DEMO.blockedVariant.lagMinutes }));
    expect(r.status).toBe('infeasible');
    if (r.status !== 'infeasible') return;
    expect(r.conflicts[0]).toMatchObject({ code: 'fixed_late', id: 'dinner', earliest: m('18:05') });
  });

  it('ohne Übergang sind direkt anschließende Intervalle erlaubt', () => {
    const p = wedding();
    const r = solve(p);
    if (r.status !== 'optimal') throw new Error(r.status);
    const s = r.schedules[0]!.slots;
    expect(s.group!.end).toBe(s.dinner!.start);
    expect(validatePlan(p, s)).toEqual([]);
  });

  it('zwei Starts auf eine Person mit Kapazität 1: nur einer gelingt', () => {
    const a: Activity = { id: 'a', title: 'a', minutes: 10, resources: ['p'], after: [], fixed: false, optional: false, published: 600, state: 'planned' };
    const b: Activity = { ...a, id: 'b' };
    const capacity = new Map([['p', 1]]);
    const first = startOrder(a, { now: 600, all: [a, b], capacity });
    expect(first.ok).toBe(true);
    const aActive = { ...a, state: 'active' as const, actualStart: 600 };
    expect(startOrder(b, { now: 600, all: [aActive, b], capacity })).toMatchObject({ ok: false, error: 'resource_busy' });
  });

  it('Wegzeiten zwischen Orten; fehlender Weg ist ein Konflikt, kein stilles Ignorieren', () => {
    const base: Activity = { id: 'x', title: 'x', minutes: 30, resources: ['dj'], after: [], fixed: false, optional: false, published: 600, state: 'planned', zone: 'saal' };
    const y: Activity = { ...base, id: 'y', published: 630, zone: 'garten', after: ['x'] };
    const p: Problem = { now: 540, horizon: 1440, activities: [base, y], resources: [{ id: 'dj', capacity: 1 }], transfers: [{ from: 'saal', to: 'garten', minutes: 10 }] };
    const r = solve(p);
    if (r.status !== 'optimal') throw new Error(r.status);
    expect(r.schedules[0]!.slots.y!.start).toBe(640);
    expect(r.schedules[0]!.slots.y!.reason).toMatchObject({ kind: 'travel', minutes: 10 });
    const noPath = solve({ ...p, transfers: [] });
    expect(noPath.status).toBe('infeasible');
    expect(validatePlan({ ...p, transfers: [] }, { x: { id: 'x', present: true, start: 600, end: 630, shortenedBy: 0, reason: { kind: 'published' } }, y: { id: 'y', present: true, start: 640, end: 670, shortenedBy: 0, reason: { kind: 'published' } } }).map((v) => v.code)).toContain('missing_path');
  });
});

describe('T06 Grenzen', () => {
  const act = (id: string, over: Partial<Activity> = {}): Activity => ({ id, title: id, minutes: 30, resources: ['p'], after: [], fixed: false, optional: false, published: 600, state: 'planned', ...over });

  it('Zyklen werden vor dem Lösen abgelehnt', () => {
    const r = solve({ now: 0, horizon: 1440, activities: [act('a', { after: ['b'] }), act('b', { after: ['a'] })], resources: [{ id: 'p', capacity: 1 }] });
    expect(r).toMatchObject({ status: 'infeasible', conflicts: [{ code: 'cycle', chain: ['a', 'b'] }] });
  });

  it('verpasster fester Beginn wird gemeldet statt verschoben', () => {
    const r = solve({ now: 610, horizon: 1440, activities: [act('a', { fixed: true })], resources: [{ id: 'p', capacity: 1 }] });
    expect(r).toMatchObject({ status: 'infeasible', conflicts: [{ code: 'missed_fixed', id: 'a' }] });
  });

  it('über Mitternacht: Minuten > 1440 und Fensterende', () => {
    const r = solve({ now: 1400, horizon: 1500, activities: [act('a', { published: 1430 }), act('b', { published: 1450, after: ['a'] })], resources: [{ id: 'p', capacity: 1 }] });
    if (r.status !== 'optimal') throw new Error(r.status);
    expect(clock(r.schedules[0]!.slots.b!.start)).toBe('00:20 (+1)');
    const late = solve({ now: 1400, horizon: 1470, activities: [act('a', { published: 1430 }), act('b', { published: 1450, after: ['a'] })], resources: [{ id: 'p', capacity: 1 }] });
    expect(late).toMatchObject({ status: 'infeasible', conflicts: [{ code: 'deadline', id: 'b' }] });
  });

  it('optionale Punkte entfallen nur, wenn es nicht anders geht – mit Zustimmungspflicht', () => {
    const p: Problem = { now: 600, horizon: 660, activities: [act('a', { published: 600 }), act('b', { published: 630, optional: true }), act('c', { published: 630, fixed: true })], resources: [{ id: 'p', capacity: 1 }] };
    const r = solve(p);
    if (r.status !== 'optimal') throw new Error(r.status);
    const best = r.schedules[0]!;
    expect(best.slots.b!.present).toBe(false);
    expect(best.score[0]).toBe(1);
    expect(comparePlan(p, best).changes.find((c) => c.id === 'b')).toMatchObject({ kind: 'dropped', needsConsent: true });
    expect(validatePlan(p, best.slots)).toEqual([]);
  });

  it('Kürzen vor Entfallen, nie unter die Mindestdauer', () => {
    const p: Problem = { now: 600, horizon: 650, activities: [act('a', { published: 600, minMinutes: 20 }), act('c', { published: 620, fixed: true })], resources: [{ id: 'p', capacity: 1 }] };
    const r = solve(p);
    if (r.status !== 'optimal') throw new Error(r.status);
    expect(r.schedules[0]!.slots.a).toMatchObject({ start: 600, end: 620, shortenedBy: 10 });
  });

  it('Zeitbudget: Ergebnis „unbekannt“ statt Raten, wenn nichts gefunden wurde', () => {
    let t = 0;
    const many = Array.from({ length: 12 }, (_, i) => act(`a${String(i).padStart(2, '0')}`, { published: 600 }));
    const r = solve({ now: 600, horizon: 600 + 12 * 30 - 1, activities: many, resources: [{ id: 'p', capacity: 1 }] }, { budgetMs: 5, clock: () => (t += 10) });
    expect(r.status).toBe('unknown');
  });

  it('Zeitzone: Sommerzeitumstellung – nicht existierende und doppelte Ortszeit werden abgelehnt', () => {
    expect(isoAt('2027-03-28', 150, 'Europe/Berlin')).toEqual({ ok: false, code: 'gap' });
    expect(isoAt('2027-10-31', 150, 'Europe/Berlin')).toEqual({ ok: false, code: 'ambiguous' });
    const t = isoAt('2027-06-12', m('18:00'), 'Europe/Berlin');
    expect(t).toEqual({ ok: true, iso: '2027-06-12T16:00:00.000Z' });
    expect(minuteOf('2027-06-12T22:30:00.000Z', '2027-06-12', 'Europe/Berlin')).toBe(m('00:30') + 1440);
  });
});

describe('Aufträge', () => {
  const a: Activity = { id: 'a', title: 'a', minutes: 60, resources: ['p'], after: [], fixed: false, optional: false, published: 960, state: 'planned' };
  it('Prognose beendet nie, Ende nur nach Start, +5 auf die letzte Prognose', () => {
    expect(completeOrder(a, 1000)).toMatchObject({ ok: false, error: 'not_active' });
    const act = { ...a, state: 'active' as const, actualStart: 960 };
    const f = forecastOrder(act, 45, m('16:45'));
    expect(f).toEqual({ ok: true, value: { forecastEnd: m('17:30') } });
    expect(extendOrder({ ...act, forecastEnd: m('17:30') }, 5, m('16:50'))).toEqual({ ok: true, value: { forecastEnd: m('17:35') } });
    expect(forecastOrder(act, -1, 1000)).toMatchObject({ ok: false, error: 'invalid_minutes' });
    expect(completeOrder({ ...act, forecastEnd: 1100 }, 1010)).toEqual({ ok: true, value: { state: 'done', actualEnd: 1010 } });
  });
  it('Absagen nur offener Arbeit, mit Zustimmung und Liste der Nachfolger', () => {
    const b = { ...a, id: 'b', after: ['a'] };
    expect(cancelOrder(a, [a, b], false)).toMatchObject({ ok: false, error: 'consent_required' });
    expect(cancelOrder(a, [a, b], true)).toEqual({ ok: true, value: { state: 'cancelled', dependents: ['b'] } });
    expect(cancelOrder({ ...a, state: 'active', actualStart: 960 }, [a], true)).toMatchObject({ ok: false });
  });
  it('Start zu früh oder vor erledigten Vorgängern wird abgelehnt', () => {
    const b = { ...a, id: 'b', after: ['a'] };
    expect(startOrder(b, { now: 960, all: [a, b], capacity: new Map() })).toMatchObject({ ok: false, error: 'not_ready' });
    expect(startOrder(a, { now: 900, all: [a], capacity: new Map() })).toMatchObject({ ok: false, error: 'too_early' });
  });
  it('Kette der Gründe', () => {
    expect(chainOf({ x: { id: 'x', present: true, start: 0, end: 1, shortenedBy: 0, reason: { kind: 'frozen' } }, y: { id: 'y', present: true, start: 1, end: 2, shortenedBy: 0, reason: { kind: 'pred', id: 'x', lag: 0 } } }, 'y')).toEqual(['x', 'y']);
  });
});
