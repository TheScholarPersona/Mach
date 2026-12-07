import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { formatTenths, lifeOsOverview, mean, type LifeOsInput } from '../src/lifeos.ts';

const pillars = [{ id: 'p1', label: 'Gesundheit' }, { id: 'p2', label: 'Arbeit' }, { id: 'p3', label: 'Spiel' }, { id: 'p4', label: 'Liebe' }];
const areas = Array.from({ length: 12 }, (_, i) => ({ id: `a${i + 1}`, name: `Bereich ${i + 1}`, pillar: pillars[Math.floor(i / 3)]!.id, order: i + 1 }));
const base = (over: Partial<LifeOsInput> = {}): LifeOsInput => ({ today: '2026-12-07', pillars, areas, assessments: [], visions: [], goals: [], habits: [], checkins: [], tasks: [], reviews: [], ...over });

describe('Life OS – Cockpit (ADR-0059)', () => {
  it('Zufriedenheit: letzte Bewertung je Bereich; Säule = Mittel der Bereiche; unvollständige Mittelwerte gekennzeichnet', () => {
    const o = lifeOsOverview(base({ assessments: [
      { area: 'a1', date: '2026-10-01', score: 20 },
      { area: 'a1', date: '2026-12-01', score: 70 },
      { area: 'a2', date: '2026-11-20', score: 65 },
      { area: 'a3', date: '2026-12-05', score: 80 },
      { area: 'a4', date: '2026-09-01', score: 40 },
    ] }));
    const g = o.pillars[0]!;
    expect(g.areas.map((a) => [a.name, a.score])).toEqual([['Bereich 1', 70], ['Bereich 2', 65], ['Bereich 3', 80]]);
    expect(g.mean).toEqual({ tenths: 717, rated: 3, total: 3 }); // (70+65+80)/3 = 71,67
    expect(o.pillars[1]!.mean).toEqual({ tenths: 400, rated: 1, total: 3 }); // unvollständig
    expect(o.pillars[2]!.mean).toEqual({ tenths: null, rated: 0, total: 3 }); // unbewertet
    expect(o.overall).toEqual({ tenths: 638, rated: 4, total: 12 }); // (70+65+80+40)/4
    expect(o.pillars[1]!.areas[0]!.due).toBe(true); // älter als 31 Tage
    expect(o.pillars[0]!.areas[0]!.due).toBe(false);
    expect(o.hints).toContain('8 von 12 Lebensbereichen sind noch unbewertet.');
  });

  it('Eigenschaft: Mittelwert in Zehnteln liegt zwischen Minimum und Maximum; ohne Werte unbewertet', () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 100 }), { maxLength: 12 }), (xs) => {
      const m = mean(xs, 12);
      if (!xs.length) return m.tenths === null && m.rated === 0;
      return m.tenths! >= Math.min(...xs) * 10 && m.tenths! <= Math.max(...xs) * 10 && m.rated === xs.length;
    }));
    expect([formatTenths(675), formatTenths(700), formatTenths(5)]).toEqual(['67,5', '70', '0,5']);
  });

  it('Fokus: mehr als drei Jahres-Prioritäten und mehr als drei unterstützende Gewohnheiten warnen; erhaltende zählen nicht', () => {
    const goals: LifeOsInput['goals'] = ['A', 'B', 'C', 'D'].map((t, i) => ({ id: `g${i}`, title: t, priority: true, active: true, vision: null, areas: [], progress: 10 * i }));
    goals.push({ id: 'g9', title: 'Pausiert', priority: true, active: false, vision: null, areas: [], progress: null });
    const habits = [1, 2, 3, 4].map((n) => ({ id: `h${n}`, name: `H${n}`, supporting: true, goal: 'g0', active: true, frequency: 'tag' as const, target: 1 }));
    habits.push({ id: 'h5', name: 'Erhaltend', supporting: false, goal: 'g1', active: true, frequency: 'tag', target: 1 });
    const o = lifeOsOverview(base({ goals, habits }));
    expect(o.priorities.map((p) => [p.title, p.habits])).toEqual([['A', 4], ['B', 0], ['C', 0], ['D', 0]]);
    expect(o.focusWarnings).toEqual(['4 aktive Jahres-Prioritäten – höchstens drei. Welche kann warten?', '„A“ hat 4 unterstützende Gewohnheiten – höchstens drei.']);
  });

  it('Heute: wichtige, heute fällige und überfällige offene Aufgaben; Gewohnheiten je Zeitraum mit Treue', () => {
    const o = lifeOsOverview(base({
      tasks: [
        { id: 't1', title: 'Wichtig', today: true, done: false, due: null },
        { id: 't2', title: 'Überfällig', today: false, done: false, due: '2026-12-01' },
        { id: 't3', title: 'Heute fällig', today: false, done: false, due: '2026-12-07' },
        { id: 't4', title: 'Später', today: false, done: false, due: '2026-12-20' },
        { id: 't5', title: 'Erledigt', today: true, done: true, due: null },
      ],
      habits: [
        { id: 'd', name: 'Täglich laufen', supporting: false, goal: null, active: true, frequency: 'tag', target: 1 },
        { id: 'w', name: 'Wöchentlich 3× Sport', supporting: false, goal: null, active: true, frequency: 'woche', target: 3 },
        { id: 'x', name: 'Inaktiv', supporting: false, goal: null, active: false, frequency: 'tag', target: 1 },
      ],
      // 2026-12-07 ist ein Montag: Woche beginnt heute
      checkins: [
        { habit: 'd', date: '2026-12-07', qty: 1 },
        ...Array.from({ length: 13 }, (_, i) => ({ habit: 'd', date: new Date(Date.UTC(2026, 11, 6 - i)).toISOString().slice(0, 10), qty: 1 })),
        { habit: 'w', date: '2026-12-07', qty: 2 },
        { habit: 'w', date: '2026-12-02', qty: 3 },
      ],
    }));
    expect(o.today.tasks.map((t) => [t.title, t.overdue])).toEqual([['Überfällig', true], ['Heute fällig', false], ['Wichtig', false]]);
    expect(o.today.habits.map((h) => [h.name, h.done, h.target, h.complete, h.adherence])).toEqual([
      ['Täglich laufen', 1, 1, true, 50], // 14 von 28 Tagen
      ['Wöchentlich 3× Sport', 2, 3, false, 25], // Vorwoche erreicht, laufende noch nicht
    ]);
  });

  it('Review-Rhythmus und Abstimmungshinweise', () => {
    const o = lifeOsOverview(base({
      reviews: [{ cadence: 'tag', date: '2026-12-07' }, { cadence: 'woche', date: '2026-11-28' }, { cadence: 'monat', date: '2026-11-20' }],
      visions: [{ id: 'v1', title: 'Fit mit 50', active: true }, { id: 'v2', title: 'Alt', active: false }],
      goals: [{ id: 'g1', title: 'Marathon', priority: true, active: true, vision: null, areas: ['a1'], progress: 0 }],
      habits: [{ id: 'h1', name: 'Meditieren', supporting: true, goal: null, active: true, frequency: 'tag', target: 1 }],
      assessments: [{ area: 'a1', date: '2026-12-01', score: 30 }, { area: 'a10', date: '2026-12-01', score: 25 }],
    }));
    expect(o.reviews.map((r) => [r.label, r.due])).toEqual([['Täglich', false], ['Wöchentlich', true], ['Monatlich', false], ['Quartal', true], ['Jährlich', true]]);
    expect(o.hints).toEqual([
      '10 von 12 Lebensbereichen sind noch unbewertet.',
      'Jahres-Priorität „Marathon“ ist mit keiner Vision verbunden.',
      'Aktive Vision „Fit mit 50“ hat kein aktives Ziel.',
      '„Bereich 10“ steht bei 25 – keine Jahres-Priorität kümmert sich darum. Bewusst so?',
      'Gewohnheit „Meditieren“ ist unterstützend, gehört aber zu keiner aktiven Jahres-Priorität.',
    ]);
  });
});
