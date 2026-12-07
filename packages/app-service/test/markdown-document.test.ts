import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { unwrap } from '@forge/foundation';
import type { FieldDef, TableDef } from '@forge/definition';
import { documentFileName, documentLayout, parseDocument, parseFrontmatter, titleFromFileName, toDocument, yamlValue } from '../src/markdown-document.ts';

const f = (id: string, key: string, type: string, label: string, options?: object) => ({ id, key, label, type, ...(options ? { options } : {}) }) as unknown as FieldDef;
const T: TableDef = {
  id: 'tbl_s',
  key: 'seiten',
  name: 'Seiten',
  primaryFieldId: 'fld_t',
  fields: [
    f('fld_t', 'titel', 'text', 'Titel'),
    f('fld_b', 'bereich', 'single_select', 'Bereich', { choices: [{ id: 'opt_a', label: 'Projekt' }, { id: 'opt_b', label: 'Notiz' }] }),
    f('fld_g', 'tags', 'multi_select', 'Schlagworte', { choices: [{ id: 'opt_x', label: 'Haus' }, { id: 'opt_y', label: 'Garten, Hof' }] }),
    f('fld_e', 'erledigt', 'boolean', 'Erledigt'),
    f('fld_k', 'kosten', 'currency', 'Kosten'),
    f('fld_i', 'inhalt', 'long_text', 'Inhalt', { format: 'markdown' }),
    f('fld_d', 'anhang', 'file', 'Anhang'),
  ],
} as unknown as TableDef;
const L = documentLayout(T)!;

describe('Seite als Markdown-Dokument (ADR-0063)', () => {
  it('Aufbau: Titel aus dem Hauptfeld, Inhalt aus dem Markdown-Feld, Eigenschaften ohne Dateien und Berechnetes', () => {
    expect([L.title.key, L.body.key, L.props.map((x) => x.key)]).toEqual(['titel', 'inhalt', ['bereich', 'tags', 'erledigt', 'kosten']]);
    expect(documentLayout({ ...T, fields: T.fields.filter((x) => x.key !== 'inhalt') })).toBeNull();
  });

  it('schreiben: YAML-Kopf mit allen Eigenschaften, Überschrift, Inhalt; Sonderzeichen in Anführungszeichen', () => {
    const md = toDocument(L, { titel: 'Gartenhaus', bereich: 'Projekt', tags: ['Haus', 'Garten, Hof'], erledigt: false, kosten: '1234.50', inhalt: 'Siehe [[Baumarkt]].' }, { id: 'abc' });
    expect(md).toBe(['---', 'forge_id: abc', 'bereich: Projekt', 'tags: [Haus, "Garten, Hof"]', 'erledigt: false', 'kosten: "1234.50"', '---', '', '# Gartenhaus', '', 'Siehe [[Baumarkt]].', ''].join('\n'));
    expect(toDocument(L, { titel: 'Leer' })).toBe(['---', 'bereich:', 'tags:', 'erledigt:', 'kosten:', '---', '', '# Leer', ''].join('\n'));
  });

  it('lesen: hin und zurück verlustfrei, fehlende Eigenschaften leer, unbekannte Schlüssel übergangen', () => {
    const values = { titel: 'Gartenhaus', bereich: 'Projekt', tags: ['Haus', 'Garten, Hof'], erledigt: true, kosten: '1234.50', inhalt: '## Plan\n\n- [ ] Holz' };
    const back = unwrap(parseDocument(L, T, toDocument(L, values, { id: 'abc' })));
    expect(back).toEqual({ values: { ...values }, id: 'abc', ignored: [] });
    const obsidian = unwrap(parseDocument(L, T, '---\naliases: [GH]\ntags:\n  - Haus\nbereich: notiz   # Kommentar\n---\nText ohne Überschrift', { fallbackTitle: 'Gartenhaus' }));
    expect(obsidian).toEqual({ values: { titel: 'Gartenhaus', bereich: 'notiz', tags: ['Haus'], erledigt: null, kosten: null, inhalt: 'Text ohne Überschrift' }, ignored: ['aliases'] });
  });

  it('[regel] verständliche Fehler: ohne Titel, offener Kopf, Liste für Einzelwert, unklarer Wahrheitswert', () => {
    const code = (text: string) => { const r = parseDocument(L, T, text); return r.ok ? 'ok' : r.error.code; };
    expect(code('Nur Text')).toBe('document.title');
    expect(code('---\nbereich: Projekt\n# Titel')).toBe('document.frontmatter');
    expect(code('---\nbereich: [Projekt, Notiz]\n---\n# T')).toBe('document.value');
    expect(code('---\nerledigt: vielleicht\n---\n# T')).toBe('document.value');
    expect(code('---\nbereich: a\nBereich: b\n---\n# T')).toBe('document.duplicate');
  });

  it('YAML-Teilmenge: Blocktext, einfache Anführungszeichen, Kommentare', () => {
    expect(unwrap(parseFrontmatter("---\n# Kommentar\na: 'it''s'\nb: |\n  Zeile 1\n  Zeile 2\nc: >\n  eins\n  zwei\n---\nRest")).entries).toEqual([['a', "it's"], ['b', 'Zeile 1\nZeile 2'], ['c', 'eins zwei']]);
  });

  it('Eigenschaft: jeder Text übersteht den YAML-Kopf unverändert', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60, unit: 'binary' }), (s) => {
        const v = s.replace(/\r/g, '');
        const fm = unwrap(parseFrontmatter(`---\nx: ${yamlValue(v)}\n---\n`));
        expect(fm.entries[0]![1]).toEqual(v === '' ? null : v);
      }),
    );
  });

  it('Dateinamen: ohne verbotene Zeichen, eindeutig; Titel aus Dateinamen', () => {
    const used = new Set<string>();
    expect([documentFileName('A/B: C?', used), documentFileName('a/b: c?', used), documentFileName('...', used)]).toEqual(['A-B- C-.md', 'a-b- c- (2).md', 'Seite.md']);
    expect(titleFromFileName('Vault/Projekte/Gartenhaus.md')).toBe('Gartenhaus');
  });
});
