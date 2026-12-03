import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createHash } from 'node:crypto';
import {
  HybridLogicalClock,
  UuidV7Generator,
  canonicalHash,
  canonicalJson,
  compareHlc,
  decimalFromNumber,
  divRound,
  formatDecimal,
  formatLocalizedDecimal,
  isId,
  isUuidV7,
  keyFromLabel,
  newId,
  parseDecimal,
  parseHlc,
  parseLocalizedDecimal,
  rescale,
  unitsFromSql,
  unitsToSql,
  uuidV7Timestamp,
  type Clock,
  type RandomSource,
} from '../src/index.ts';

const fixedClock = (ms: number): Clock & { set(v: number): void } => {
  let t = ms;
  return { nowMs: () => t, set: (v) => (t = v) };
};
const seqRandom = (): RandomSource => {
  let i = 0;
  return { bytes: (n) => Uint8Array.from({ length: n }, () => i++ % 256) };
};

describe('IDs', () => {
  it('erzeugt gültige Präfix-IDs', () => {
    const id = newId('fld');
    expect(id).toMatch(/^fld_[0-9a-z]{14}$/);
    expect(isId(id, 'fld')).toBe(true);
    expect(isId(id, 'tbl')).toBe(false);
    expect(isId('manufacturer')).toBe(false);
    expect(isId('xyz_abcdefghij')).toBe(false);
  });

  it('ist praktisch kollisionsfrei', () => {
    const ids = new Set(Array.from({ length: 20_000 }, () => newId('fld')));
    expect(ids.size).toBe(20_000);
  });

  it('leitet Keys aus Labels ab', () => {
    expect(keyFromLabel('Kaufpreis (€)')).toBe('kaufpreis');
    expect(keyFromLabel('Größe in m²')).toBe('groesse_in_m2');
    expect(keyFromLabel('2. Halter')).toBe('f_2_halter');
    expect(keyFromLabel('Name', new Set(['name', 'name_2']))).toBe('name_3');
    expect(keyFromLabel('!!!')).toBe('f');
  });

  it('erzeugt immer gültige Keys', () => {
    fc.assert(fc.property(fc.string(), (s) => /^[a-z][a-z0-9_]{0,47}$/.test(keyFromLabel(s))));
  });
});

describe('UUIDv7', () => {
  it('ist gültig, enthält den Zeitstempel und ist streng monoton', () => {
    const clock = fixedClock(1_764_331_200_000);
    const g = new UuidV7Generator(clock);
    const ids = Array.from({ length: 10_000 }, () => g.next());
    for (const id of ids) expect(isUuidV7(id)).toBe(true);
    expect(uuidV7Timestamp(ids[0]!)).toBe(1_764_331_200_000);
    for (let i = 1; i < ids.length; i++) expect(ids[i]! > ids[i - 1]!).toBe(true);
  });

  it('bleibt monoton, wenn die Uhr zurückspringt', () => {
    const clock = fixedClock(2_000_000_000_000);
    const g = new UuidV7Generator(clock);
    const a = g.next();
    clock.set(1_000_000_000_000);
    const b = g.next();
    expect(b > a).toBe(true);
  });
});

describe('HLC', () => {
  const node = 'dev_aaaaaaaaaaaaaa';

  it('formatiert und parst', () => {
    const hlc = new HybridLogicalClock(node, fixedClock(1_764_331_200_000));
    const t = hlc.now();
    expect(t).toBe(`1764331200000-0000-${node}`);
    const p = parseHlc(t);
    expect(p.ok && p.value).toEqual({ ms: 1_764_331_200_000, counter: 0, node });
  });

  it('ist monoton bei stehender und rückwärts laufender Uhr', () => {
    const clock = fixedClock(5_000);
    const hlc = new HybridLogicalClock(node, clock);
    const a = hlc.now();
    const b = hlc.now();
    clock.set(1_000);
    const c = hlc.now();
    expect(compareHlc(a, b)).toBe(-1);
    expect(compareHlc(b, c)).toBe(-1);
  });

  it('übernimmt fremde Zeitstempel und bleibt danach größer', () => {
    const hlc = new HybridLogicalClock(node, fixedClock(1_000));
    const remote = `0000000009000-0005-dev_bbbbbbbbbbbbbb`;
    const r = hlc.receive(remote);
    expect(r.ok).toBe(true);
    if (r.ok) expect(compareHlc(r.value, remote)).toBe(1);
    expect(compareHlc(hlc.now(), remote)).toBe(1);
  });

  it('lehnt Zeitstempel weit in der Zukunft ab', () => {
    const hlc = new HybridLogicalClock(node, fixedClock(1_000));
    const r = hlc.receive(`${String(1_000 + 48 * 3600_000).padStart(13, '0')}-0000-dev_bbbbbbbbbbbbbb`);
    expect(r.ok).toBe(false);
  });

  it('Eigenschaft: jede Folge aus now/receive ist streng monoton', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.boolean(), fc.integer({ min: 0, max: 100_000 }), fc.integer({ min: 0, max: 100_000 }), fc.integer({ min: 0, max: 0xffff })), { maxLength: 200 }),
        (steps) => {
          const clock = fixedClock(50_000);
          const hlc = new HybridLogicalClock(node, clock);
          let prev = '';
          for (const [isReceive, phys, remoteMs, remoteCounter] of steps) {
            clock.set(phys);
            const t = isReceive
              ? hlc.receive(`${String(remoteMs).padStart(13, '0')}-${remoteCounter.toString(16).padStart(4, '0')}-dev_bbbbbbbbbbbbbb`)
              : { ok: true as const, value: hlc.now() };
            if (!t.ok) return false;
            if (prev && compareHlc(prev, t.value) !== -1) return false;
            prev = t.value;
          }
          return true;
        },
      ),
    );
  });
});

describe('kanonisches JSON', () => {
  it('sortiert Schlüssel, behält Array-Reihenfolge, lässt undefined weg', () => {
    expect(canonicalJson({ b: 1, a: [3, 1, { d: undefined, c: 'x' }], z: null })).toBe('{"a":[3,1,{"c":"x"}],"b":1,"z":null}');
    expect(canonicalJson(-0)).toBe('0');
  });

  it('normalisiert Unicode nach NFC', () => {
    expect(canonicalJson('é')).toBe(canonicalJson('é'));
  });

  it('lehnt nicht serialisierbare Werte ab', () => {
    expect(() => canonicalJson(Number.NaN)).toThrow();
    expect(() => canonicalJson(1n)).toThrow();
  });

  it('Hash entspricht SHA-256 von node:crypto und ist unabhängig von der Schlüsselreihenfolge', () => {
    const a = { x: 1, y: { b: 2, a: 'ü' } };
    const b = { y: { a: 'ü', b: 2 }, x: 1 };
    expect(canonicalHash(a)).toBe(canonicalHash(b));
    expect(canonicalHash(a)).toBe(createHash('sha256').update(canonicalJson(a), 'utf8').digest('hex'));
  });

  it('Eigenschaft: parse(canonical(x)) hat dieselbe kanonische Form', () => {
    fc.assert(fc.property(fc.jsonValue(), (v) => canonicalJson(JSON.parse(canonicalJson(v))) === canonicalJson(v)));
  });
});

describe('Dezimalzahlen', () => {
  it('liest exakt ein', () => {
    expect(parseDecimal('1234.56', 2)).toEqual({ ok: true, value: 123456n });
    expect(parseDecimal('-0.1', 2)).toEqual({ ok: true, value: -10n });
    expect(parseDecimal('1e3', 2)).toEqual({ ok: true, value: 100000n });
    expect(parseDecimal('.5', 1)).toEqual({ ok: true, value: 5n });
    expect(parseDecimal('1.005', 2).ok).toBe(false);
    expect(parseDecimal('1.005', 2, 'half_up')).toEqual({ ok: true, value: 101n });
    expect(parseDecimal('1.025', 2, 'half_even')).toEqual({ ok: true, value: 102n });
    expect(parseDecimal('abc', 2).ok).toBe(false);
    expect(parseDecimal('99999999999999999999', 0).ok).toBe(false);
  });

  it('vermeidet Gleitkommafehler', () => {
    const a = parseDecimal('0.1', 2);
    const b = parseDecimal('0.2', 2);
    expect(a.ok && b.ok && formatDecimal(a.value + b.value, 2)).toBe('0.30');
  });

  it('rundet negativ symmetrisch', () => {
    expect(divRound(-15n, 10n, 'half_up')).toEqual({ ok: true, value: -2n });
    expect(divRound(-25n, 10n, 'half_even')).toEqual({ ok: true, value: -2n });
    expect(divRound(-19n, 10n, 'down')).toEqual({ ok: true, value: -1n });
  });

  it('formatiert lokalisiert und liest lokalisiert zurück', () => {
    expect(formatLocalizedDecimal(123456789n, 2, 'de-DE')).toBe('1.234.567,89');
    expect(formatLocalizedDecimal(-5n, 2, 'en-US')).toBe('-0.05');
    expect(formatLocalizedDecimal(1500n, 3, 'de-DE', 0)).toBe('1,5');
    expect(parseLocalizedDecimal('1.234.567,89', 2, 'de-DE')).toEqual({ ok: true, value: 123456789n });
    expect(parseLocalizedDecimal('1,234,567.89', 2, 'en-US')).toEqual({ ok: true, value: 123456789n });
  });

  it('Skalenwechsel und Zahlenumwandlung', () => {
    expect(rescale(12345n, 2, 4)).toEqual({ ok: true, value: 1234500n });
    expect(rescale(12345n, 2, 0, 'half_up')).toEqual({ ok: true, value: 123n });
    expect(rescale(12345n, 2, 0, 'reject').ok).toBe(false);
    expect(decimalFromNumber(0.1 + 0.2, 2)).toEqual({ ok: true, value: 30n });
  });

  it('SQL-Rundreise für große Werte', () => {
    expect(unitsToSql(5n)).toBe(5);
    expect(unitsToSql(2n ** 60n)).toBe(2n ** 60n);
    expect(unitsFromSql(2n ** 60n)).toEqual({ ok: true, value: 2n ** 60n });
    expect(unitsFromSql(1.5).ok).toBe(false);
  });

  it('Eigenschaft: format → parse ist Identität', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(2n ** 62n), max: 2n ** 62n }), fc.integer({ min: 0, max: 12 }), (u, s) => {
        const r = parseDecimal(formatDecimal(u, s), s);
        return r.ok && r.value === u;
      }),
    );
  });

  it('Eigenschaft: lokalisiert formatieren → lesen ist Identität (de-DE, en-US)', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }), fc.integer({ min: 0, max: 6 }), fc.constantFrom('de-DE', 'en-US'), (u, s, loc) => {
        const r = parseLocalizedDecimal(formatLocalizedDecimal(u, s, loc), s, loc);
        return r.ok && r.value === u;
      }),
    );
  });
});

describe('Zufall', () => {
  it('nutzt die übergebene Zufallsquelle (deterministisch testbar)', () => {
    expect(newId('tbl', seqRandom())).toBe(newId('tbl', seqRandom()));
  });
});
