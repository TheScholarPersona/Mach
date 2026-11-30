import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { fillBuckets, labelIndexes, nextBucketKey, niceScale, plotNumber, shares } from '../src/index.ts';

describe('Diagramm-Geometrie (Stufe D3)', () => {
  it('runde Achsen mit Grundlinie 0', () => {
    expect(niceScale([3, 87])).toEqual({ min: 0, max: 100, ticks: [0, 25, 50, 75, 100] });
    expect(niceScale([-40, 10])).toMatchObject({ min: -40, max: 20 });
    expect(niceScale([0])).toEqual({ min: 0, max: 1, ticks: [0, 1] });
    expect(niceScale([5e-324])).toEqual({ min: 0, max: 1, ticks: [0, 1] }); // vom Property-Test gefunden
    expect(niceScale([-5e-324])).toEqual({ min: -1, max: 0, ticks: [-1, 0] });
    expect(plotNumber(12345n, { type: 'currency', options: { scale: 2 } })).toBe(123.45);
    expect(plotNumber(7, { type: 'integer' })).toBe(7);
  });

  it('Eigenschaft: Achse umfasst alle Werte', () => {
    fc.assert(fc.property(fc.array(fc.double({ min: -1e9, max: 1e9, noNaN: true }), { minLength: 1, maxLength: 20 }), (vs) => {
      const s = niceScale(vs);
      return vs.every((v) => v >= s.min - 1e-6 && v <= s.max + 1e-6) && s.ticks[0] === s.min;
    }));
  });

  it('Eigenschaft: Anteile ergeben genau 100 %', () => {
    fc.assert(fc.property(fc.array(fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 1e6 })), { minLength: 1, maxLength: 8 }), (vs) => {
      const s = shares(vs);
      const total = s.reduce((a, b) => a + b, 0);
      return vs.some((v) => v) ? total === 100 : total === 0;
    }));
    expect(shares([1, 1, 1])).toEqual([34, 33, 33]);
  });

  it('Zeitraster und lückenlose Achse', () => {
    expect(nextBucketKey('2026-12', 'month')).toBe('2027-01');
    expect(nextBucketKey('2026-Q4', 'quarter')).toBe('2027-Q1');
    expect(nextBucketKey('2026-12-28', 'week')).toBe('2027-01-04');
    expect(nextBucketKey('2028-02-28', 'day')).toBe('2028-02-29');
    const g = (key: string, value: number) => ({ key, label: key, value, count: 1 });
    const filled = fillBuckets([g('2026-01', 5), g('2026-04', 7)], 'month', 0, (k) => `L${k}`);
    expect(filled.map((x) => `${x.key}=${String(x.value)}`)).toEqual(['2026-01=5', '2026-02=0', '2026-03=0', '2026-04=7']);
    expect(fillBuckets([g('2026-01', 5), g('2026-03', 7)], 'month', null, (k) => k)[1]!.value).toBeNull();
    expect(labelIndexes(12, 4)).toEqual([0, 4, 8, 11]);
    expect(labelIndexes(10, 8)).toEqual([0, 2, 4, 6, 9]); // vorher 0,1,…,8,9 – Beschriftungen überlappten
    fc.assert(fc.property(fc.integer({ min: 1, max: 400 }), fc.integer({ min: 2, max: 20 }), (count, n) => {
      const ix = labelIndexes(count, n);
      const gaps = ix.slice(1).map((v, i) => v - ix[i]!);
      const k = Math.ceil((count - 1) / (n - 1));
      return ix[0] === 0 && ix[ix.length - 1] === count - 1 && (count <= n || gaps.every((g) => g >= Math.min(k, 0.75 * k)));
    }));
    expect(labelIndexes(3, 6)).toEqual([0, 1, 2]);
  });
});

describe('Beschriftung im Zeitraster', () => {
  it('gleiches Format wie die Data Engine', async () => {
    const { bucketLabel } = await import('../src/index.ts');
    expect(bucketLabel('2025-05', 'month')).toBe('Mai 2025');
    expect(bucketLabel('2026-11-23', 'week')).toBe('KW 48 2026');
    expect(bucketLabel('2026-Q4', 'quarter')).toBe('2026 Q4');
  });
});
