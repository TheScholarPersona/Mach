import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { embedName, extractEmbeds, extractWikiLinks, markdownPlainText, normalizeTitle, parseInline, parseMarkdown, renameWikiLinks, safeHref, walkBlocks, type Block } from '../src/index.ts';

describe('Markdown-Teilmenge (Stufe G1)', () => {
  it('Blöcke: Überschrift, Absatz mit Umbruch, Liste mit Unterliste und Aufgaben, Zitat, Code, Trennlinie', () => {
    const b = parseMarkdown('# Titel\n\nZeile 1\nZeile 2\n\n- eins\n  - unter\n- [x] fertig\n- [ ] offen\n\n1. a\n2. b\n\n> Zitat\n> weiter\n\n```js\nlet x = 1;\n**kein fett**\n```\n\n---');
    expect(b.map((x) => x.t)).toEqual(['heading', 'para', 'list', 'list', 'quote', 'code', 'hr']);
    expect(b[0]).toEqual({ t: 'heading', level: 1, c: [{ t: 'text', v: 'Titel' }] });
    expect(b[1]).toEqual({ t: 'para', c: [{ t: 'text', v: 'Zeile 1' }, { t: 'br' }, { t: 'text', v: 'Zeile 2' }] });
    const ul = b[2] as Extract<Block, { t: 'list' }>;
    expect(ul.items.map((i) => i.task)).toEqual([null, true, false]);
    expect(ul.items[0]!.children[0]).toMatchObject({ t: 'list', items: [{ content: [{ t: 'text', v: 'unter' }] }] });
    expect(b[3]).toMatchObject({ t: 'list', ordered: true, start: 1 });
    expect(b[5]).toEqual({ t: 'code', lang: 'js', v: 'let x = 1;\n**kein fett**' });
  });

  it('Inline: fett, kursiv, durchgestrichen, Code, Links, Escapes; snake_case bleibt Text', () => {
    expect(parseInline('**f** *k* ~~d~~ `c`')).toEqual([
      { t: 'strong', c: [{ t: 'text', v: 'f' }] }, { t: 'text', v: ' ' },
      { t: 'em', c: [{ t: 'text', v: 'k' }] }, { t: 'text', v: ' ' },
      { t: 'del', c: [{ t: 'text', v: 'd' }] }, { t: 'text', v: ' ' },
      { t: 'code', v: 'c' },
    ]);
    expect(parseInline('mein_feld_name und 2 * 3 * 4')).toEqual([{ t: 'text', v: 'mein_feld_name und 2 * 3 * 4' }]);
    expect(parseInline('\\*kein\\*')).toEqual([{ t: 'text', v: '*kein*' }]);
    expect(parseInline('[Doku](https://example.org/a?b=1)')).toEqual([{ t: 'link', href: 'https://example.org/a?b=1', c: [{ t: 'text', v: 'Doku' }] }]);
    expect(parseInline('siehe https://example.org/x.')).toEqual([{ t: 'text', v: 'siehe ' }, { t: 'link', href: 'https://example.org/x', c: [{ t: 'text', v: 'https://example.org/x' }] }, { t: 'text', v: '.' }]);
  });

  it('unsichere Links werden zu Text; HTML bleibt Text', () => {
    expect(parseInline('[klick](javascript:alert(1))').some((n) => n.t === 'link')).toBe(false);
    expect(parseInline('[x](data:text/html,hi)')).toEqual([{ t: 'text', v: 'x' }]);
    expect(parseInline('<img src=x onerror=alert(1)>')).toEqual([{ t: 'text', v: '<img src=x onerror=alert(1)>' }]);
    expect(safeHref('JavaScript:alert(1)')).toBeNull();
    expect(safeHref('mailto:a@b.de')).toBe('mailto:a@b.de');
  });

  it('Wiki-Verweise: [[Seite]] und [[Seite|Text]], nicht in Code; Vergleich ohne Groß/klein', () => {
    expect(parseInline('[[Projekt Alpha]] und [[projekt alpha|das Projekt]]')).toEqual([
      { t: 'wiki', target: 'Projekt Alpha', label: 'Projekt Alpha' }, { t: 'text', v: ' und ' }, { t: 'wiki', target: 'projekt alpha', label: 'das Projekt' },
    ]);
    expect(extractWikiLinks('[[A]] [[a]] `[[B]]`\n```\n[[C]]\n```\n- [[D]]\n> [[E]]')).toEqual(['A', 'D', 'E']);
    expect(normalizeTitle('  Straße   Süd ')).toBe('straße süd');
    expect(parseInline('[[]] [[a|b|c]]').some((n) => n.t === 'wiki')).toBe(false);
  });

  it('Umbenennen ändert nur passende Verweise außerhalb von Code und behält Anzeigetexte', () => {
    const src = 'Siehe [[Alt]], [[alt|hier]] und [[Altbau]].\n`[[Alt]]`\n```\n[[Alt]]\n```';
    const r = renameWikiLinks(src, 'Alt', 'Neu');
    expect(r.count).toBe(2);
    expect(r.text).toBe('Siehe [[Neu]], [[Neu|hier]] und [[Altbau]].\n`[[Alt]]`\n```\n[[Alt]]\n```');
    expect(renameWikiLinks('[[A]]', 'A', 'B|C]]').text).toBe('[[B C]]'); // keine Syntax einschleusen
  });

  it('Klartext für Vorschauen', () => {
    expect(markdownPlainText('# Titel\n**fett** und [[Seite|Link]]\n- Punkt')).toBe('Titel fett und Link Punkt');
  });

  it('Eigenschaft: Parser wirft nie, Ergebnis enthält nur sichere Links; Umbenennen ohne Treffer ändert nichts', () => {
    const chars = fc.constantFrom(...'ab #*_~`[]()|>-+1.\n \\:/hxtps'.split(''));
    fc.assert(
      fc.property(fc.array(chars, { maxLength: 200 }).map((a) => a.join('')), (s) => {
        const blocks = parseMarkdown(s);
        walkBlocks(blocks, (n) => {
          if (n.t === 'link') expect(safeHref(n.href)).toBe(n.href);
        });
        expect(renameWikiLinks(s, 'q-nicht-vorhanden', 'x')).toEqual({ text: s, count: 0 });
        for (const t of extractWikiLinks(s)) expect(renameWikiLinks(s, t, 'Neu').count).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 400 },
    );
  });

  it('tiefe Verschachtelung und sehr lange Eingaben bleiben begrenzt', () => {
    expect(() => parseMarkdown('>'.repeat(5000) + ' x')).not.toThrow();
    expect(() => parseMarkdown('*'.repeat(20000))).not.toThrow();
    expect(() => parseMarkdown('- a\n'.repeat(5000))).not.toThrow();
    expect(() => parseInline('**'.repeat(3000))).not.toThrow();
  });
});

describe('Eingebettete Dateien (ADR-0070)', () => {
  it('![[bild.png]], Breite, Text und ![Text](relativer/pfad.png) werden eingebettet; Adressen mit Schema nie', () => {
    expect(parseInline('![[bild.png]]')).toEqual([{ t: 'embed', target: 'bild.png', label: 'bild.png' }]);
    expect(parseInline('![[ordner/Foto 1.jpg|300]]')).toEqual([{ t: 'embed', target: 'ordner/Foto 1.jpg', label: 'ordner/Foto 1.jpg', width: 300 }]);
    expect(parseInline('![[bild.png|Mein Bild]]')).toEqual([{ t: 'embed', target: 'bild.png', label: 'Mein Bild' }]);
    expect(parseInline('![Plan](attachments/Plan%20A.png)')).toEqual([{ t: 'embed', target: 'attachments/Plan A.png', label: 'Plan' }]);
    expect(parseInline('![x](https://example.org/a.png)').some((n) => n.t === 'embed')).toBe(false);
    expect(parseInline('![x](data:image/png;base64,AAAA)').some((n) => n.t === 'embed')).toBe(false);
    expect(parseInline('![x](/etc/passwd)').some((n) => n.t === 'embed')).toBe(false);
    expect(parseInline('Ausruf! [[Seite]]')).toEqual([{ t: 'text', v: 'Ausruf! ' }, { t: 'wiki', target: 'Seite', label: 'Seite' }]);
  });

  it('Einbettungen sind keine Wiki-Verweise; Umbenennen lässt sie stehen; Vergleichsname ohne Ordner und Groß/klein', () => {
    expect(extractWikiLinks('![[bild.png]] und [[Seite]]')).toEqual(['Seite']);
    expect(extractEmbeds('![[bild.png]]\n\n```\n![[nicht.png]]\n```\n- ![a](b/c.jpg)')).toEqual(['bild.png', 'b/c.jpg']);
    expect(renameWikiLinks('![[Alt]] [[Alt]]', 'Alt', 'Neu')).toEqual({ text: '![[Alt]] [[Neu]]', count: 1 });
    expect(embedName('attachments/Bild.PNG')).toBe('bild.png');
    expect(markdownPlainText('Text ![[bild.png]] weiter')).toBe('Text weiter');
  });
});
