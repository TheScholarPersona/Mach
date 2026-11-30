import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { forceLayout } from '../src/index.ts';

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('Graph-Layout (Stufe G3)', () => {
  it('deterministisch, im Zielbereich; verbundene Knoten liegen näher als unverbundene', () => {
    const edges = [[0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3]] as const;
    const a = forceLayout(6, edges);
    expect(forceLayout(6, edges)).toEqual(a);
    const inCluster = (dist(a[0]!, a[1]!) + dist(a[3]!, a[4]!)) / 2;
    const across = (dist(a[0]!, a[3]!) + dist(a[1]!, a[4]!) + dist(a[2]!, a[5]!)) / 3;
    expect(inCluster).toBeLessThan(across);
    expect(forceLayout(0, [])).toEqual([]);
    expect(forceLayout(1, [])).toEqual([{ x: 500, y: 500 }]);
  });

  it('Eigenschaft: endliche Koordinaten im Bereich, ungültige Kanten werden ignoriert', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 40 }), fc.array(fc.tuple(fc.integer({ min: -2, max: 45 }), fc.integer({ min: -2, max: 45 })), { maxLength: 80 }), (n, edges) => {
        const p = forceLayout(n, edges, { iterations: 40 });
        expect(p).toHaveLength(n);
        for (const q of p) {
          expect(Number.isFinite(q.x) && Number.isFinite(q.y)).toBe(true);
          expect(q.x).toBeGreaterThanOrEqual(0);
          expect(q.x).toBeLessThanOrEqual(1000);
          expect(q.y).toBeGreaterThanOrEqual(0);
          expect(q.y).toBeLessThanOrEqual(1000);
        }
      }),
      { numRuns: 60 },
    );
  });

  it('300 Knoten bleiben schnell genug für den Worker', () => {
    const edges = Array.from({ length: 400 }, (_, i) => [i % 300, (i * 7 + 3) % 300] as const);
    const t = performance.now();
    forceLayout(300, edges);
    expect(performance.now() - t).toBeLessThan(3000);
  });
});
