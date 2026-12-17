import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FIELD_TYPES, MVP_FIELD_TYPES, conversionClass, convertValue, fieldType, type CanonicalValue, type FieldSpec } from '../src/index.ts';

const de = { locale: 'de-DE' };
const parse = (spec: FieldSpec, input: unknown, ctx = de) => fieldType(spec.type).parse(input, spec, ctx);
const val = (spec: FieldSpec, input: unknown, ctx = de) => {
  const r = parse(spec, input, ctx);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.value;
};
const fails = (spec: FieldSpec, input: unknown) => expect(parse(spec, input).ok).toBe(false);

const choices = [
  { id: 'opt_benzin0001', label: 'Benzin' },
  { id: 'opt_diesel0001', label: 'Diesel' },
  { id: 'opt_elektro001', label: 'Elektro', archived: true },
];
const S = {
  text: { type: 'text' } as FieldSpec,
  long: { type: 'long_text' } as FieldSpec,
  int: { type: 'integer' } as FieldSpec,
  dec2: { type: 'decimal', options: { scale: 2 } } as FieldSpec,
  eur: { type: 'currency', options: { currency: 'EUR', scale: 2 } } as FieldSpec,
  jpy: { type: 'currency', options: { currency: 'JPY' } } as FieldSpec,
  pct: { type: 'percent', options: { scale: 4 } } as FieldSpec,
  date: { type: 'date' } as FieldSpec,
  time: { type: 'time' } as FieldSpec,
  dt: { type: 'datetime' } as FieldSpec,
  bool: { type: 'boolean' } as FieldSpec,
  single: { type: 'single_select', options: { choices } } as FieldSpec,
  multi: { type: 'multi_select', options: { choices } } as FieldSpec,
  email: { type: 'email' } as FieldSpec,
  phone: { type: 'phone' } as FieldSpec,
  url: { type: 'url' } as FieldSpec,
};

describe('Registry', () => {
  it('kennt alle Typen; MVP-Umfang wie in docs/architecture/11 §2.1', () => {
    for (const t of FIELD_TYPES) expect(fieldType(t).type).toBe(t);
    expect([...MVP_FIELD_TYPES].sort()).toEqual(
      ['boolean', 'created_at', 'currency', 'date', 'datetime', 'decimal', 'email', 'file', 'formula', 'image', 'integer', 'long_text', 'multi_select', 'percent', 'phone', 'reference', 'rollup', 'single_select', 'text', 'time', 'updated_at', 'url'].sort(),
    );
    expect(parse({ type: 'formula' }, 'x').ok).toBe(false);
    expect(fieldType('formula').sqlColumn({ type: 'formula' })).toBeNull();
  });
});

describe('Text', () => {
  it('normalisiert und behandelt Leer als null', () => {
    expect(val(S.text, '  Hallo\r\nWelt ')).toBe('Hallo Welt');
    expect(val(S.text, '')).toBeNull();
    expect(val(S.text, 'é')).toBe('é');
    expect(val(S.text, 'a\u0000b')).toBe('ab');
    expect(val(S.long, 'Zeile 1\r\nZeile 2\n')).toBe('Zeile 1\nZeile 2');
  });
  it('prüft Länge und Muster', () => {
    const spec: FieldSpec = { type: 'text', validation: { maxLength: 3, pattern: '^[A-Z]+$', message: 'Nur Großbuchstaben' } };
    expect(fieldType('text').validate('ABCD', spec).map((i) => i.code)).toEqual(['value.max_length']);
    expect(fieldType('text').validate('ab', spec)).toEqual([{ code: 'value.pattern', message: 'Nur Großbuchstaben' }]);
  });
});

describe('Zahlen', () => {
  it('Ganzzahl', () => {
    expect(val(S.int, '1.234')).toBe(1234);
    expect(val(S.int, 42)).toBe(42);
    fails(S.int, '1,5');
    fails(S.int, '9007199254740993');
    fails(S.int, 'zwölf');
  });
  it('Dezimal mit deutscher und neutraler Eingabe', () => {
    expect(val(S.dec2, '1.234,5')).toBe(123450n);
    expect(val(S.dec2, '12.5')).toBe(1250n);
    expect(val(S.dec2, '1.234')).toBe(123400n);
    expect(val(S.dec2, 0.1)).toBe(10n);
    expect(val(S.dec2, '1234.56', { locale: 'en-US' })).toBe(123456n);
    expect(val(S.dec2, '1,234.56', { locale: 'en-US' })).toBe(123456n);
    fails(S.dec2, '1,234');
  });
  it('Währung inkl. Symbol und Währungsskala', () => {
    expect(val(S.eur, '1.234,56 €')).toBe(123456n);
    expect(val(S.jpy, '1500')).toBe(1500n);
    fails(S.jpy, '1500,5');
    expect(fieldType('currency').format(123456n, S.eur, de)).toBe('1.234,56\u00a0€');
    expect(fieldType('currency').format(-123456n, S.eur, { locale: 'en-US' })).toBe('-€1,234.56');
    expect(fieldType('currency').validateOptions({ type: 'currency', options: { currency: 'XXQ' } }).length).toBeGreaterThan(0);
  });
  it('Prozent: Eingabe in Prozentpunkten, gespeichert als Anteil', () => {
    expect(val(S.pct, '15,5 %')).toBe(1550n);
    expect(fieldType('percent').format(1550n, S.pct, de)).toBe('15,5\u00a0%');
    expect(fieldType('percent').validate(1550n, { ...S.pct, validation: { max: 10 } }).map((i) => i.code)).toEqual(['value.max']);
    fails({ type: 'percent', options: { scale: 2 } }, '15,5');
  });
  it('min/max in Anzeigeeinheiten', () => {
    const spec = { ...S.eur, validation: { min: 0, max: 100.5 } };
    expect(fieldType('currency').validate(-1n, spec).map((i) => i.code)).toEqual(['value.min']);
    expect(fieldType('currency').validate(10050n, spec)).toEqual([]);
    expect(fieldType('currency').validate(10051n, spec).map((i) => i.code)).toEqual(['value.max']);
  });
});

describe('Datum und Zeit', () => {
  it('Datum', () => {
    expect(val(S.date, '2026-11-28')).toBe('2026-11-28');
    expect(val(S.date, '1.2.2024')).toBe('2024-02-01');
    fails(S.date, '2026-02-30');
    fails(S.date, '29.02.2025');
    expect(val(S.date, '29.02.2024')).toBe('2024-02-29');
    expect(fieldType('date').format('2026-11-28', S.date, de)).toBe('28.11.2026');
  });
  it('Uhrzeit', () => {
    expect(val(S.time, '8:05')).toBe('08:05');
    expect(val(S.time, '23:59:59')).toBe('23:59:59');
    fails(S.time, '24:00');
  });
  it('Zeitpunkt nur mit Zeitzone, gespeichert in UTC', () => {
    expect(val(S.dt, '2026-11-28T13:00:00+01:00')).toBe('2026-11-28T12:00:00.000Z');
    expect(val(S.dt, new Date(Date.UTC(2026, 0, 1)))).toBe('2026-01-01T00:00:00.000Z');
    fails(S.dt, '2026-11-28T13:00:00');
    expect(fieldType('datetime').format('2026-11-28T12:00:00.000Z', S.dt, { locale: 'de-DE', timeZone: 'Europe/Berlin' })).toBe('28.11.2026, 13:00');
  });
});

describe('Auswahl', () => {
  it('Einfachauswahl nach Label oder ID, archivierte nur ausdrücklich', () => {
    expect(val(S.single, 'diesel')).toBe('opt_diesel0001');
    expect(val(S.single, 'opt_benzin0001')).toBe('opt_benzin0001');
    fails(S.single, 'Elektro');
    expect(val(S.single, 'Elektro', { locale: 'de-DE', allowArchivedChoices: true } as never)).toBe('opt_elektro001');
    fails(S.single, 'Wasserstoff');
  });
  it('Mehrfachauswahl kanonisch sortiert und eindeutig, Anzeige in Optionsreihenfolge', () => {
    const v = val(S.multi, 'Diesel; Benzin, diesel');
    expect(v).toEqual(['opt_benzin0001', 'opt_diesel0001']);
    expect(fieldType('multi_select').toSql(v, S.multi)).toBe('["opt_benzin0001","opt_diesel0001"]');
    expect(fieldType('multi_select').format(['opt_diesel0001', 'opt_benzin0001'], S.multi, de)).toBe('Benzin, Diesel');
    expect(fieldType('multi_select').fromSql('["opt_unbekannt01"]', S.multi).ok).toBe(false);
  });
  it('erkennt doppelte Optionen', () => {
    const spec: FieldSpec = { type: 'single_select', options: { choices: [{ id: 'opt_aaaaaaaaaa', label: 'A' }, { id: 'opt_aaaaaaaaaa', label: 'a' }] } };
    expect(fieldType('single_select').validateOptions(spec).map((i) => i.code)).toEqual(['options.choice_duplicate_id', 'options.choice_duplicate_label']);
  });
});

describe('Sonstige', () => {
  it('Ja/Nein', () => {
    expect(val(S.bool, 'ja')).toBe(true);
    expect(val(S.bool, 0)).toBe(false);
    expect(fieldType('boolean').toSql(true, S.bool)).toBe(1);
    fails(S.bool, 'vielleicht');
  });
  it('E-Mail, Telefon, URL', () => {
    expect(val(S.email, ' Max.Muster@Example.DE ')).toBe('Max.Muster@example.de');
    fails(S.email, 'kein-at.de');
    expect(val(S.phone, '0049 (89) 123-456')).toBe('+4989123456');
    expect(val(S.url, 'example.com/pfad')).toBe('https://example.com/pfad');
    fails(S.url, 'javascript:alert(1)');
    fails(S.url, 'data:text/html,x');
  });
  it('Systemfelder sind nicht schreibbar', () => {
    expect(parse({ type: 'created_at' }, '2026-01-01T00:00:00.000Z').ok).toBe(false);
    expect(fieldType('created_at').system).toBe(true);
  });
});

describe('Codec-Rundreisen (Eigenschaften)', () => {
  const arbitraries: [FieldSpec, fc.Arbitrary<CanonicalValue>][] = [
    // eslint-disable-next-line no-control-regex
    [S.text, fc.string({ minLength: 1 }).map((s) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim().normalize('NFC') || 'x').filter((s) => !/\s{2,}/.test(s))],
    [S.int, fc.integer({ min: -(2 ** 53) + 1, max: 2 ** 53 - 1 })],
    [S.dec2, fc.bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n })],
    [S.eur, fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n })],
    [S.pct, fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n })],
    [S.date, fc.date({ min: new Date(Date.UTC(1, 0, 1)), max: new Date(Date.UTC(9999, 11, 31)), noInvalidDate: true }).map((d) => d.toISOString().slice(0, 10))],
    [S.dt, fc.date({ min: new Date(Date.UTC(1, 0, 1)), max: new Date(Date.UTC(9999, 11, 31)), noInvalidDate: true }).map((d) => d.toISOString())],
    [S.bool, fc.boolean()],
    [S.single, fc.constantFrom('opt_benzin0001', 'opt_diesel0001')],
    [S.multi, fc.subarray(['opt_benzin0001', 'opt_diesel0001', 'opt_elektro001'], { minLength: 1 }).map((a) => [...a].sort())],
  ];

  it.each(arbitraries.map(([s, a]) => [s.type + JSON.stringify(s.options ?? {}), s, a] as const))('%s: fromSql(toSql(v)) = v und fromJson(toJson(v)) = v', (_n, spec, arb) => {
    const m = fieldType(spec.type);
    fc.assert(
      fc.property(arb, (v) => {
        const a = m.fromSql(m.toSql(v, spec), spec);
        const b = m.fromJson(JSON.parse(JSON.stringify(m.toJson(v, spec))), spec);
        return a.ok && b.ok && JSON.stringify(a.value, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x)) === JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x)) && JSON.stringify(b.value, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x)) === JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x));
      }),
    );
  });

  it('Zahlen: format → parse ist Identität (de-DE und en-US)', () => {
    for (const spec of [S.int, S.dec2, S.eur, S.pct]) {
      const m = fieldType(spec.type);
      const arb = spec.type === 'integer' ? fc.integer({ min: -(10 ** 12), max: 10 ** 12 }) : fc.bigInt({ min: -(10n ** 12n), max: 10n ** 12n });
      for (const locale of ['de-DE', 'en-US']) {
        fc.assert(
          fc.property(arb as fc.Arbitrary<CanonicalValue>, (v) => {
            const r = m.parse(m.format(v, spec, { locale }), spec, { locale });
            return r.ok && r.value === v;
          }),
        );
      }
    }
  });

  it('compare ist eine totale Ordnung, konsistent mit Gleichheit', () => {
    fc.assert(
      fc.property(fc.array(fc.bigInt({ min: -1000n, max: 1000n }), { minLength: 3, maxLength: 3 }), ([a, b, c]) => {
        const cmp = (x: bigint, y: bigint) => Math.sign(fieldType('decimal').compare(x, y, S.dec2));
        if (cmp(a!, b!) <= 0 && cmp(b!, c!) <= 0 && cmp(a!, c!) > 0) return false;
        return cmp(a!, b!) === -cmp(b!, a!) && (cmp(a!, b!) === 0) === (a === b);
      }),
    );
  });
});

describe('Konvertierung', () => {
  const ctx = { locale: 'de-DE' };
  it('Matrix verbietet Unsinniges', () => {
    expect(conversionClass('boolean', 'date')).toBeNull();
    expect(conversionClass('integer', 'decimal')).toBe('lossless');
    expect(convertValue(true, S.bool, S.date, ctx).kind).toBe('failed');
  });
  it('Zahlen untereinander mit Rundungserkennung', () => {
    expect(convertValue(15, S.int, S.dec2, ctx)).toEqual({ kind: 'same', value: 1500n });
    expect(convertValue(1550n, S.dec2, S.int, ctx)).toEqual({ kind: 'changed', value: 16, reason: 'gerundet' });
    expect(convertValue(15, S.int, S.pct, ctx)).toEqual({ kind: 'same', value: 1500n });
    expect(convertValue(1555n, S.pct, { type: 'percent', options: { scale: 2 } }, ctx)).toEqual({ kind: 'changed', value: 16n, reason: 'gerundet' });
    expect(convertValue(100n, S.eur, { type: 'currency', options: { currency: 'USD', scale: 2 } }, ctx).kind).toBe('changed');
  });
  it('Text → Zahl mit Anwender-Locale, Fehlschläge werden gemeldet', () => {
    expect(convertValue('1.234,5', S.text, S.dec2, ctx)).toEqual({ kind: 'changed', value: 123450n, reason: 'als „1234.50“ übernommen' });
    expect(convertValue('12', S.text, S.int, ctx)).toEqual({ kind: 'same', value: 12 });
    expect(convertValue('abc', S.text, S.int, ctx).kind).toBe('failed');
  });
  it('Zahl → Text ist neutral und umkehrbar', () => {
    expect(convertValue(123450n, S.dec2, S.text, ctx)).toEqual({ kind: 'same', value: '1234.50' });
    expect(convertValue(1550n, S.pct, S.text, ctx)).toEqual({ kind: 'same', value: '15.5000' });
  });
  it('Auswahl und Datum', () => {
    expect(convertValue('opt_diesel0001', S.single, S.multi, ctx)).toEqual({ kind: 'same', value: ['opt_diesel0001'] });
    expect(convertValue(['opt_benzin0001', 'opt_diesel0001'], S.multi, S.single, ctx)).toEqual({ kind: 'changed', value: 'opt_benzin0001', reason: '1 weitere Auswahl(en) entfallen' });
    expect(convertValue('opt_diesel0001', S.single, S.text, ctx)).toEqual({ kind: 'same', value: 'Diesel' });
    expect(convertValue('Benzin', S.text, S.single, ctx)).toEqual({ kind: 'same', value: 'opt_benzin0001' });
    expect(convertValue('2026-11-28', S.date, S.dt, ctx)).toEqual({ kind: 'same', value: '2026-11-28T00:00:00.000Z' });
    expect(convertValue('2026-11-28T15:00:00.000Z', S.dt, S.date, ctx).kind).toBe('changed');
  });
});

describe('Textvergleich wie SQLite (UTF-8-Bytes)', () => {
  it('ordnet Zeichen außerhalb der BMP nach den BMP-Zeichen ein', async () => {
    const { binaryCompare } = await import('../src/index.ts');
    expect(binaryCompare('￿', '\u{1F600}')).toBe(-1);
    expect('￿' < '\u{1F600}').toBe(false); // JavaScript-Vergleich weicht ab
  });
  it('Eigenschaft: entspricht dem Vergleich der UTF-8-Bytes', async () => {
    const { binaryCompare } = await import('../src/index.ts');
    const enc = new TextEncoder();
    const bytes = (a: string, b: string) => {
      const x = enc.encode(a);
      const y = enc.encode(b);
      for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i]! < y[i]! ? -1 : 1;
      return Math.sign(x.length - y.length);
    };
    fc.assert(fc.property(fc.string({ unit: 'grapheme' }), fc.string({ unit: 'grapheme' }), (a, b) => binaryCompare(a, b) === bytes(a, b)));
  });
});

describe('Datei- und Bildfelder (Stufe F1)', () => {
  const sha = 'a'.repeat(64);
  const ref = (name: string, mime = 'application/pdf', size = 1000) => ({ sha256: sha, size, mime, name });
  it('kodiert Verweise robust (Doppelpunkte im Namen, Pfadteile, Steuerzeichen)', async () => {
    const { encodeFileRef, decodeFileRef, cleanFileName } = await import('../src/index.ts');
    const s = encodeFileRef(ref('Vertrag: 2026.pdf'));
    expect(decodeFileRef(s)).toEqual(ref('Vertrag: 2026.pdf'));
    expect(cleanFileName('C:\\Users\\x\\..\\geheim.txt')).toBe('geheim.txt');
    expect(cleanFileName('a\u0000b\nc.png')).toBe('abc.png');
    expect(decodeFileRef('kein-verweis')).toBeNull();
    expect(decodeFileRef(`${sha}:1:text/html<script>:x`)).toBeNull();
  });
  it('Prüfung: Anzahl, Größe, Bildformat (kein SVG); SQL- und JSON-Rundweg', async () => {
    const { encodeFileRef } = await import('../src/index.ts');
    const img = fieldType('image');
    const spec: FieldSpec = { type: 'image', options: { maxFiles: 2, maxSizeMB: 1 } };
    const v = val(spec, [ref('a.png', 'image/png'), ref('b.svg', 'image/svg+xml'), ref('c.jpg', 'image/jpeg', 2 * 1024 * 1024)]);
    expect(img.validate(v as never, spec).map((i) => i.code).sort()).toEqual(['value.file_size', 'value.image_type', 'value.max_files']);
    const one = val(spec, [ref('a.png', 'image/png')])!;
    expect(img.fromSql(img.toSql(one, spec), spec)).toEqual({ ok: true, value: one });
    expect(img.fromJson(img.toJson(one, spec), spec)).toEqual({ ok: true, value: one });
    expect(img.format(one, spec, de)).toBe('a.png');
    expect(parse({ type: 'file' }, [])).toEqual({ ok: true, value: null });
    expect(parse({ type: 'file' }, [{ evil: 1 }]).ok).toBe(false);
    expect(fieldType('file').fromSql('[1,2]', { type: 'file' }).ok).toBe(false);
    expect(fieldType('file').validateOptions({ type: 'file', options: { maxFiles: 0 } })[0]?.code).toBe('options.max_files');
    void encodeFileRef;
  });
});
