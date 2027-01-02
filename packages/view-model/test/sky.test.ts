import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { blend, contrast, headInk, INK_LIGHT, inkOn, mixColor, moonPath, moonPhase, nightAt, sceneLight, skyAt, sunTimes, VEIL } from '../src/index.ts';

const at = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
const near = (is: number, hm: string, minutes: number) => expect(Math.abs(is - at(hm)), `${is} statt ${hm}`).toBeLessThanOrEqual(minutes);
/** Tage mit Abstand zu Greenwich: Winter, Frühling, Sommer, Herbst. */
const DAYS = [['2027-01-02', 60], ['2027-03-21', 60], ['2027-06-21', 120], ['2027-09-23', 120], ['2027-12-21', 60]] as const;
const everyMinute = (run: (light: ReturnType<typeof sceneLight>, where: string) => void) => {
  for (const [day, offset] of DAYS) {
    const sun = sunTimes(day, offset, 60);
    for (let m = 0; m < 1440; m++) run(sceneLight(m, sun, Number(day.slice(5, 7))), `${day} Minute ${m}`);
  }
};

describe('Himmel der Skyline (ADR-0116)', () => {
  it('Sonne: Auf- und Untergang in Mitteleuropa auf wenige Minuten, Sommerzeit und andere Zeitzonen eingerechnet', () => {
    const winter = sunTimes('2027-01-02', 60, 60);
    near(winter.rise, '08:22', 5);
    near(winter.set, '16:25', 5);
    const summer = sunTimes('2027-06-21', 120, 60);
    near(summer.rise, '05:05', 5);
    near(summer.set, '21:38', 5);
    const london = sunTimes('2027-06-21', 60, 0);
    near(london.rise, '04:43', 6);
    near(london.set, '21:21', 6);
    const equal = sunTimes('2027-03-21', 60, 60);
    expect(equal.set - equal.rise).toBeGreaterThan(715);
    expect(equal.set - equal.rise).toBeLessThan(740);
  });

  it('Mond: Neumond bei Sonnenfinsternis, Vollmond bei Mondfinsternis; zunehmend rechts hell, abnehmend links', () => {
    for (const day of ['2026-08-12', '2027-02-06', '2027-08-02']) expect(Math.min(moonPhase(day), 1 - moonPhase(day)), day).toBeLessThan(0.03);
    for (const day of ['2026-03-03', '2026-08-28', '2027-02-20']) expect(Math.abs(moonPhase(day) - 0.5), day).toBeLessThan(0.03);
    expect(moonPath(0, 20)).toBe('');
    expect(moonPath(0.99, 20)).toBe('');
    expect(moonPath(0.2, 20)).toMatch(/^M0 -20A20 20 0 0 1 0 20A[\d.]+ 20 0 0 0 0 -20Z$/); // schmale Sichel, innen ausgeschnitten
    expect(moonPath(0.3, 20)).toMatch(/^M0 -20A20 20 0 0 1 0 20A[\d.]+ 20 0 0 1 0 -20Z$/); // über halb voll, innen ergänzt
    expect(moonPath(0.7, 20)).toMatch(/^M0 -20A20 20 0 0 0 0 20A[\d.]+ 20 0 0 0 0 -20Z$/);
    expect(moonPath(0.8, 20)).toMatch(/^M0 -20A20 20 0 0 0 0 20A[\d.]+ 20 0 0 1 0 -20Z$/);
  });

  it('Licht: mittags Tag, um Mitternacht Nacht, dazwischen ohne Sprung', () => {
    for (const [day, offset] of DAYS) {
      const sun = sunTimes(day, offset, 60);
      expect(nightAt(sun.noon, sun)).toBe(0);
      expect(nightAt(0, sun)).toBe(1);
      expect(nightAt(1439, sun)).toBe(1);
      let last: string[] | null = null;
      for (let m = 0; m < 1440; m++) {
        const l = sceneLight(m, sun);
        const now = [l.zenith, l.middle, l.horizon, l.wall, l.water, ...l.far];
        now.forEach((c, i) => {
          const step = Math.max(...[1, 3, 5].map((k) => Math.abs(parseInt(c.slice(k, k + 2), 16) - parseInt((last ?? now)[i]!.slice(k, k + 2), 16))));
          expect(step, `${day} Minute ${m}`).toBeLessThanOrEqual(8);
        });
        last = now;
      }
    }
  });

  it('Schrift bleibt zu jeder Uhrzeit lesbar: am Himmel 4,5 : 1, auf dem Wasser auch ganz klein, in der Kopfzeile höchstens ein leichter Schleier', () => {
    const rows = [{ at: 0.1, need: 3 }, { at: 0.2, need: 4.5 }, { at: 0.32, need: 4.5 }];
    let veil = 0;
    everyMinute((l, where) => {
      for (let h = 0; h <= 1; h += 0.1) {
        const sky = skyAt(l, h);
        expect(contrast(sky, inkOn(sky)), where).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(l.deep, INK_LIGHT), where).toBeGreaterThanOrEqual(4.5);
      expect(contrast(l.water, INK_LIGHT), where).toBeGreaterThanOrEqual(3);
      const head = headInk(l, rows);
      for (const r of rows) expect(contrast(blend(skyAt(l, r.at), VEIL, head.veil), head.ink), where).toBeGreaterThanOrEqual(r.need);
      veil = Math.max(veil, head.veil);
    });
    expect(veil).toBeLessThanOrEqual(0.3);
  });

  it('Eigenschaft: Mischen hält beide Enden und liefert immer eine gültige Farbe', () => {
    const color = fc.integer({ min: 0, max: 0xffffff }).map((n) => `#${n.toString(16).padStart(6, '0')}`);
    fc.assert(
      fc.property(color, color, fc.double({ min: 0, max: 1, noNaN: true }), (a, b, p) => {
        for (const mix of [mixColor, blend]) {
          expect(mix(a, b, 0)).toBe(a);
          expect(mix(a, b, 1)).toBe(b);
          expect(mix(a, b, p)).toMatch(/^#[0-9a-f]{6}$/);
        }
        expect(contrast(a, b)).toBeCloseTo(contrast(b, a), 10);
        expect(contrast(a, inkOn(a))).toBeGreaterThanOrEqual(4.5);
      }),
    );
  });
});
