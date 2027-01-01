import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeMessage, encodeMessage } from '../src/index.ts';

const round = (v: unknown) => decodeMessage(encodeMessage(v));

describe('Übertragung über HTTP', () => {
  it('erhält BigInt, undefined, nicht endliche Zahlen, Binärdaten und Objekte mit „$“', () => {
    const v = { betrag: 2n ** 70n, args: [1, undefined, null, 'ä€😀'], n: [Number.NaN, Number.POSITIVE_INFINITY, -0], a: new Uint8Array([1, 2, 3]), b: [new Uint8Array(), new Uint8Array([255])], eigen: { $: 'b', v: [0, 9] } };
    const r = round(v) as typeof v;
    expect(r).toEqual(v);
    expect(1 in r.args).toBe(true);
    expect(r.a).toBeInstanceOf(Uint8Array);
  });

  it('beliebige Werte kommen gleich an', () => {
    fc.assert(
      fc.property(fc.anything({ withBigInt: true, withNullPrototype: false, withTypedArray: false, withObjectString: true }), (v) => {
        expect(round({ v })).toEqual({ v });
      }),
      { numRuns: 2000 },
    );
  });

  it('ein Schlüssel „__proto__“ verändert keine Prototypen', () => {
    const r = round(JSON.parse('{"__proto__":{"admin":true}}')) as Record<string, unknown>;
    expect(Object.getPrototypeOf(r)).toBe(Object.prototype);
    expect(r.admin).toBeUndefined();
  });

  it('lehnt beschädigte Nachrichten ab', () => {
    const bytes = encodeMessage({ a: new Uint8Array(10) });
    expect(() => decodeMessage(bytes.slice(0, 3))).toThrow('unvollständig');
    expect(() => decodeMessage(bytes.slice(0, -1))).toThrow('unbekannten Wert');
    expect(() => encodeMessage(new Date())).toThrow('nicht übertragbar');
    expect(() => encodeMessage(() => 1)).toThrow('nicht übertragbar');
  });
});
