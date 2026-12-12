// Tests der Dokumentationsprüfung (ADR-0074, F-008): ADR-Index, Prüfsummen der Auslieferung, Links und Pfade.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkAdrIndex, checkChecksums, checkReferences, codePaths, markdownLinks } from '../check-docs.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');

describe('Dokumentationsprüfung', () => {
  it('ADR-Index: fehlende Zeile, Verweis ohne Datei und doppelte Nummer werden gemeldet; Vorlage und README zählen nicht', () => {
    const files = ['0000-vorlage.md', '0001-a.md', '0002-b.md', '0002-c.md', 'README.md'];
    const readme = '| [0001](0001-a.md) | A |\n| [0002](0002-b.md) | B |\n| [0003](0003-weg.md) | weg |';
    expect(checkAdrIndex(files, readme)).toEqual([
      'docs/adr/README.md: Zeile für 0002-c.md fehlt',
      'docs/adr/README.md: verweist auf fehlende Datei 0003-weg.md',
      'docs/adr: Nummer 0002 doppelt (0002-b.md, 0002-c.md)',
    ]);
  });

  it('Prüfsummen: falsche Summe, fehlender Eintrag, fehlende Datei und kaputte Zeile werden gemeldet', () => {
    const data = { 'a.html': Buffer.from('A'), 'b.html': Buffer.from('B') };
    const read = (n) => data[n] ?? null;
    const sums = `${sha('A')}  a.html\n${sha('X')}  b.html\n${sha('C')}  c.mjs\nkaputt\n`;
    expect(checkChecksums(sums, read, ['a.html', 'b.html', 'd.mjs'])).toEqual([
      'release/SHA256SUMS:4: Zeile nicht im Format „<sha256>  <datei>“',
      'release/SHA256SUMS: d.mjs fehlt',
      'release/SHA256SUMS: Prüfsumme von b.html stimmt nicht – Stage 05, Schritt 1 erneut ausführen',
      'release/SHA256SUMS: Datei c.mjs fehlt in release/',
    ]);
    expect(checkChecksums(`${sha('A')}  a.html\n${sha('B')} *b.html\n`, read, ['a.html', 'b.html'])).toEqual([]);
  });

  it('Links: relative Ziele mit Anker werden geprüft; Netzadressen, Code und Code-Blöcke nicht', () => {
    const text = [
      '[ADR](../adr/0001-a.md#kontext) und [Web](https://example.org/x.md)',
      'Syntax `![Text](bild.png)` ist kein Link',
      '```markdown',
      '[im Block](nicht/da.md)',
      '```',
      '[weg](fehlt.md "Titel")',
    ].join('\n');
    expect(markdownLinks(text)).toEqual([
      { line: 1, target: '../adr/0001-a.md' },
      { line: 6, target: 'fehlt.md' },
    ]);
    const exists = (p) => p === 'docs/adr/0001-a.md';
    expect(checkReferences('docs/x/CONTEXT.md', text, exists, false)).toEqual(['docs/x/CONTEXT.md:6: Link auf fehlende Datei fehlt.md']);
  });

  it('Pfadangaben: nur Pfade im Repository, Platzhalter werden übersprungen', () => {
    const text = 'Siehe `apps/forge-web/src/ui/help.ts`, `docs/feedback/`, `catalog/features/<bereich>.yaml`, `docs/adr/NNNN-x.md`, `pnpm lint` und `tools/weg.mjs`.';
    expect(codePaths(text).map((p) => p.path)).toEqual(['apps/forge-web/src/ui/help.ts', 'docs/feedback', 'tools/weg.mjs']);
    const exists = (p) => p !== 'tools/weg.mjs';
    expect(checkReferences('docs/CONTEXT.md', text, exists, true)).toEqual(['docs/CONTEXT.md:1: Pfad tools/weg.mjs gibt es nicht']);
  });
});
