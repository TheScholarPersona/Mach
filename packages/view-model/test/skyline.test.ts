import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { BEACON, buildingForm, busySpans, constellation, DAY_END, DAY_START, farBodies, floors, freeMinutes, freeSpans, layoutHouses, nextGap, outline, park, placeLabels, roof, shade, steady, type Body, type House, type Plot, type SkylineItem } from '../src/index.ts';

const at = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const span = (from: string, to: string) => ({ start: at(from), end: at(to) });
const item = (id: string, from: string, to: string, more: Partial<SkylineItem> = {}): SkylineItem => ({ id, ...span(from, to), group: 'Arbeit', event: true, focus: null, ...more });
/** Eine Stunde = 60 Pixel ab 6 Uhr, Himmel 500 Pixel hoch. */
const GROUND = 560;
const plot: Plot = { x: (m) => 40 + (m - 360), perMinute: 1, ceiling: () => 500 };
const byId = (houses: readonly House[]) => Object.fromEntries(houses.map((h) => [h.id, h]));
/** Zufällige Tage: bis zu 14 Einträge auf Fünf-Minuten-Schritten. */
const anyDay = fc.array(fc.record({ start: fc.integer({ min: 72, max: 284 }), long: fc.integer({ min: 1, max: 60 }), group: fc.constantFrom('Arbeit', 'Sport', 'Familie', 'Reisen', 'X'), event: fc.boolean(), focus: fc.boolean() }), { maxLength: 14 }).map((list) => {
  let rank = 0;
  return list.map((x, i): SkylineItem => ({ id: `r${i}`, start: x.start * 5, end: Math.min(1440, (x.start + x.long) * 5), group: x.group, event: x.event, focus: x.focus && rank < 3 ? rank++ : null }));
});

describe('Skyline: Zeit (ADR-0116)', () => {
  it('belegte und freie Abschnitte: Überschneidungen zählen einmal, freie Zeit nur von 7 bis 23 Uhr', () => {
    const day = [span('09:00', '10:00'), span('09:30', '11:00'), span('14:00', '15:00'), span('05:00', '06:30')];
    expect(busySpans(day)).toEqual([[at('05:00'), at('06:30')], [at('09:00'), at('11:00')], [at('14:00'), at('15:00')]]);
    expect(freeSpans(day, at('08:00'), at('16:00'))).toEqual([[at('08:00'), at('09:00')], [at('11:00'), at('14:00')], [at('15:00'), at('16:00')]]);
    expect(freeMinutes(day, 0)).toBe(DAY_END - DAY_START - 120 - 60);
    expect(freeMinutes(day, at('14:30'))).toBe(DAY_END - at('15:00'));
    expect(freeMinutes([], at('23:30'))).toBe(0);
  });

  it('nächste Lücke: ab jetzt auf Viertelstunden, an anderen Tagen ab 9 Uhr, notfalls kürzer oder früher, sonst keine', () => {
    expect(nextGap([], 30, null)).toEqual({ start: at('09:00'), minutes: 30 });
    expect(nextGap([], 30, at('13:02'))).toEqual({ start: at('13:15'), minutes: 30 });
    expect(nextGap([span('09:00', '12:20')], 30, null)).toEqual({ start: at('12:30'), minutes: 30 });
    expect(nextGap([span('09:00', '12:00'), span('12:15', '23:00')], 30, null)).toEqual({ start: at('07:00'), minutes: 30 }); // vor 9 Uhr statt gekürzt
    expect(nextGap([span('07:00', '12:00'), span('12:15', '23:00')], 30, null)).toEqual({ start: at('12:00'), minutes: 15 });
    expect(nextGap([span('07:00', '23:00')], 30, null)).toBeNull();
    expect(nextGap([], 30, at('22:50'))).toBeNull();
    expect(nextGap([], 30, at('05:10'))).toEqual({ start: at('09:00'), minutes: 30 });
  });
});

describe('Skyline: Häuser (ADR-0116)', () => {
  it('Bauform: die vier Lebenssäulen an bekannten Wörtern, jede andere Gruppe fest aus ihrem Namen', () => {
    expect(['Karriere & Business', 'Vermögen & Finanzen'].map(buildingForm)).toEqual(['tower', 'tower']);
    expect(['Körperliche Gesundheit', 'Sport'].map(buildingForm)).toEqual(['round', 'round']);
    expect(['Familie', 'Liebe & Partnerschaft'].map(buildingForm)).toEqual(['gabled', 'gabled']);
    expect(['Hobbys & Kreativität', 'Lebensstil & Zuhause'].map(buildingForm)).toEqual(['stepped', 'stepped']);
    expect(buildingForm('Termine')).toBe(buildingForm('Termine'));
    expect(new Set(Array.from({ length: 40 }, (_, i) => buildingForm(`Gruppe ${i}`))).size).toBe(4);
  });

  it('Maße: Breite ist die Dauer; der Fokus ragt mit Leuchtfeuer heraus, Termine über Aufgaben; jedes Laden ergibt dasselbe Bild', () => {
    const day = [item('lang', '09:00', '11:00'), item('kurz', '12:00', '12:30'), item('aufgabe', '13:00', '13:30', { event: false }), item('fokus', '15:00', '16:00', { focus: 0, event: false }), item('fokus2', '17:00', '18:00', { focus: 1, event: false })];
    const h = byId(layoutHouses(day, plot));
    expect([h.lang!.x, h.lang!.w, h.kurz!.w]).toEqual([plot.x(at('09:00')) + 2, 116, 26]);
    expect(h.fokus).toMatchObject({ beacon: true, h: 500 - BEACON });
    for (const other of ['lang', 'kurz', 'aufgabe', 'fokus2']) expect(h[other]!.h).toBeLessThan(h.fokus!.h);
    expect(h.kurz!.h).toBeGreaterThan(h.aufgabe!.h);
    expect(layoutHouses([...day].reverse(), plot)).toEqual(layoutHouses(day, plot));
  });

  it('Überschneidungen stehen dahinter und höher; was gleichzeitig und gleich lang ist, teilt sich die Breite', () => {
    const list = layoutHouses([item('workshop', '13:30', '16:30'), item('anruf', '14:00', '15:00'), item('danach', '17:00', '18:00')], plot);
    const h = byId(list);
    expect([h.anruf!.row, h.workshop!.row, h.danach!.row]).toEqual([0, 1, 0]);
    expect(h.workshop!.h).toBeGreaterThan(h.anruf!.h);
    expect(list[0]!.id).toBe('workshop'); // hinten zuerst gezeichnet
    const twins = byId(layoutHouses([item('a', '09:00', '10:00'), item('b', '09:00', '10:00')], plot));
    const [front, back] = twins.a!.row ? [twins.b!, twins.a!] : [twins.a!, twins.b!];
    expect(front.w).toBeLessThan(back.w * 0.8);
    expect(front.x).toBe(back.x);
  });

  it('Eigenschaft: kein Haus sprengt den Himmel, hintere Reihen stehen hinter allem, was sie überlappen, jedes ist breit genug zum Treffen', () => {
    fc.assert(
      fc.property(anyDay, fc.integer({ min: 120, max: 700 }), (day, ceiling) => {
        const houses = layoutHouses(day, { ...plot, ceiling: () => ceiling });
        expect(houses.map((h) => h.id).sort()).toEqual(day.map((d) => d.id).sort());
        const h = byId(houses);
        for (const a of day) {
          const own = h[a.id]!;
          expect(own.h + (own.beacon ? BEACON : 0)).toBeLessThanOrEqual(ceiling + 0.01);
          expect(own.w).toBeGreaterThanOrEqual(9);
          for (const b of day) if (a.id !== b.id && a.start < b.end && a.end > b.start) expect(own.row).not.toBe(h[b.id]!.row);
        }
      }),
    );
  });

  it('Formen: Umriss, Schatten und Fenster bleiben im Baukörper; lange Termine werden ein Ensemble', () => {
    const numbers = (d: string) => d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    for (const form of ['tower', 'round', 'stepped', 'gabled'] as const)
      for (const [w, h] of [[9, 40], [26, 160], [80, 420]] as const) {
        const b: Body = { form, x: 5, w, h };
        expect(outline(b)).toMatch(/^M5 0V.*Z$/);
        expect(Math.min(...numbers(outline(b)))).toBeCloseTo(form === 'round' ? -h + Math.min(w / 2, h * 0.5) : -h, 0);
        for (const left of [true, false]) expect(shade(b, left) === '').toBe(form === 'round');
        for (const row of floors(b)) {
          const first = numbers(row);
          expect(first[0]!).toBeGreaterThanOrEqual(b.x);
          expect(first[0]!).toBeLessThanOrEqual(b.x + w);
          expect(-first[1]!).toBeLessThan(h);
        }
      }
    expect(floors({ form: 'tower', x: 0, w: 60, h: 200 }).length).toBeGreaterThan(12);
    const long = byId(layoutHouses([item('tag', '09:00', '15:00'), item('fest', '16:00', '20:00', { group: 'Familie' }), item('ziel', '20:00', '22:30', { focus: 0 })], plot));
    expect(long.tag!.bodies.length).toBeGreaterThan(1);
    expect(long.fest!.bodies.length).toBeGreaterThan(3);
    expect(Math.max(...long.tag!.bodies.map((b) => b.h))).toBe(long.tag!.h);
    expect(roof(long.ziel!)).toContain('v-9h'); // Dach mit Mast
    for (const b of farBodies(long.tag!)) expect(b.h).toBeLessThanOrEqual(long.tag!.h);
  });
});

describe('Skyline: Park, Beschriftung, Sternbild (ADR-0116)', () => {
  it('Park: Bäume stehen nur in freier Zeit, jeden Tag an derselben Stelle', () => {
    const day = [span('09:00', '12:00'), span('13:00', '18:00')];
    const trees = park(day, 400, 1400, plot);
    expect(trees.length).toBeGreaterThan(15);
    for (const t of trees) for (const d of day) expect(t.x < plot.x(d.start) || t.x > plot.x(d.end)).toBe(true);
    expect(park(day, 400, 1400, plot)).toEqual(trees);
  });

  it('Beschriftung: jedes freistehende Haus bekommt eine, nichts überdeckt sich, belegte Flächen bleiben frei', () => {
    // Wie in der Oberfläche bleiben über dem höchsten Haus 68 Pixel für seine Beschriftung
    const houses = layoutHouses([item('a', '08:00', '09:00'), item('b', '11:00', '12:00'), item('c', '12:15', '13:00'), item('d', '18:00', '19:00', { focus: 0 })], { ...plot, ceiling: () => GROUND - 68 });
    const head = { l: 0, r: 300, t: 0, b: 150 };
    const spots = placeLabels(houses, GROUND, 1160, () => 110, [head]);
    expect(spots.map((s) => s.id).sort()).toEqual(['a', 'b', 'c', 'd']);
    const boxes = [...spots.map((s) => ({ l: s.end ? s.x - 110 : s.x, r: s.end ? s.x : s.x + 110, t: s.y - 31, b: s.y + 7 })), head];
    boxes.forEach((p, i) => boxes.slice(i + 1).forEach((q) => expect(p.l < q.r && p.r > q.l && p.t < q.b && p.b > q.t).toBe(false)));
    for (const s of spots) expect(s.y + 7).toBeLessThan(GROUND - byId(houses)[s.id]!.h); // über dem eigenen Dach
  });

  it('Eigenschaft: Beschriftungen überdecken weder einander noch fremde Häuser und bleiben im Bild', () => {
    fc.assert(
      fc.property(anyDay, fc.integer({ min: 40, max: 220 }), (day, width) => {
        const houses = layoutHouses(day, plot);
        const spots = placeLabels(houses, GROUND, 1160, () => width, []);
        const boxes = spots.map((s) => ({ id: s.id, l: s.end ? s.x - width : s.x, r: s.end ? s.x : s.x + width, t: s.y - 31, b: s.y + 7 }));
        boxes.forEach((p, i) => {
          expect(p.l >= 0 && p.r <= 1160 && p.t >= 0).toBe(true);
          for (const q of boxes.slice(i + 1)) expect(p.l < q.r && p.r > q.l && p.t < q.b && p.b > q.t).toBe(false);
          for (const h of houses) if (h.id !== p.id) expect(p.l < h.x + h.w - 1 && p.r > h.x + 1 && p.b > GROUND - h.h).toBe(false);
        });
      }),
      { numRuns: 60 },
    );
  });

  it('Sternbild: je erledigtem Haus ein Stern über seiner Uhrzeit, zwischen Kopfzeile und Dach, nach der Zeit geordnet', () => {
    const done = [{ id: 'b', x: 400, weight: 0.5, roof: 400 }, { id: 'a', x: 100, weight: 1, roof: 300 }];
    const stars = constellation(done, GROUND, (x) => (x < 300 ? 160 : 60));
    expect(stars.map((s) => s.x)).toEqual([100, 400]);
    expect(stars[0]!.y).toBeGreaterThanOrEqual(160);
    expect(stars[0]!.y).toBeLessThanOrEqual(278);
    expect(stars[1]!.y).toBeGreaterThanOrEqual(60);
    expect(stars[1]!.y).toBeLessThanOrEqual(GROUND * 0.58);
    expect(stars[0]!.r).toBeGreaterThan(stars[1]!.r);
    expect(constellation([], GROUND, () => 0)).toEqual([]);
    // Handy: Unter Titel und Tagen bleiben nur 130 Pixel Himmel; trotzdem keine gerade Reihe und nichts im Boden
    const tight = constellation(['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, x: i * 60, weight: 0.5, roof: Infinity })), 380, () => 250).map((p) => p.y);
    expect(Math.max(...tight) - Math.min(...tight)).toBeGreaterThan(20);
    expect(Math.min(...tight)).toBeGreaterThanOrEqual(250);
    expect(Math.max(...tight)).toBeLessThanOrEqual(320);
    expect(steady('a')).toBe(steady('a'));
  });
});
