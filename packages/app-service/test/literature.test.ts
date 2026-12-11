import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppTemplate } from '@forge/definition';
import { extractCitations, parseMarkdown } from '@forge/view-model';
import { ForgeService, formatApa, latexToText, normalizePersonName, parseBibliography, parseBibtex, parseRis, runsMarkdown, runsText, shortCite, suggestCiteKey, toBibtex, toRis } from '../src/index.ts';

const BIB = String.raw`
% Export aus Zotero
@string{nat = "Nature"}
@article{smith2020,
  author    = {Smith, John and M{\"u}ller, Anna-Lena and {World Health Organization}},
  title     = {{Deep} learning for {CRISPR}},
  journal   = nat,
  year      = 2020,
  volume    = {581},
  number    = {7},
  pages     = {100--110},
  doi       = {https://doi.org/10.1038/S41586-020-0001-1},
  keywords  = {ML; Biologie}
}
@book{ahrens,
  author = {S\"{o}nke Ahrens},
  title = "How to take smart notes",
  publisher = {CreateSpace},
  year = {2017},
  edition = {2},
  isbn = {1542866502}
}
@incollection{doe2019,
  author = {Jane Doe},
  editor = {Peter van der Berg and Maria Garc\'{\i}a},
  title = {Ein Kapitel},
  booktitle = {Großes Handbuch},
  publisher = {Springer},
  pages = {12--34},
  year = {2019}
}
@misc{kaputt, title = {ohne Ende
`;

const RIS = [
  'TY  - JOUR',
  'AU  - Nguyen, Anh Thi',
  'AU  - Tran, Binh',
  'TI  - Lernen mit Karteikarten',
  'T2  - Zeitschrift für Didaktik',
  'PY  - 2023/05/01/',
  'VL  - 12',
  'IS  - 3',
  'SP  - 45',
  'EP  - 67',
  'DO  - 10.1000/xyz123',
  'KW  - Lernen',
  'KW  - Gedächtnis',
  'ER  - ',
  '',
  'TY  - ELEC',
  'TI  - Zettelkasten-Methode',
  'T2  - zettelkasten.de',
  'UR  - https://zettelkasten.de/introduction/',
  'ER  - ',
].join('\r\n');

describe('Literatur: BibTeX, RIS, APA (ADR-0073)', () => {
  it('BibTeX: Felder, Makros, LaTeX-Akzente, Namen und Organisation; unvollständiger Eintrag wird gemeldet', () => {
    const r = parseBibtex(BIB);
    expect(r.entries.map((e) => e.key)).toEqual(['smith2020', 'ahrens', 'doe2019']);
    const [a, b, c] = r.entries;
    expect(a!.kind).toBe('article');
    expect(a!.title).toBe('Deep learning for CRISPR');
    expect(a!.authors).toEqual(['Smith, John', 'Müller, Anna-Lena', 'World Health Organization']);
    expect(a!.container).toBe('Nature');
    expect(a!.pages).toBe('100–110');
    expect(a!.doi).toBe('10.1038/S41586-020-0001-1');
    expect(a!.keywords).toEqual(['ML', 'Biologie']);
    expect(b!.authors).toEqual(['Ahrens, Sönke']);
    expect(b!.edition).toBe('2');
    expect(c!.kind).toBe('chapter');
    expect(c!.editors).toEqual(['van der Berg, Peter', 'García, Maria']);
    expect(c!.container).toBe('Großes Handbuch');
    expect(r.problems.length).toBe(1);
    expect(latexToText(String.raw`{\ss} \o{} \c{c} 1--2 \& \%`)).toBe('ß ø ç 1–2 & %');
    expect(normalizePersonName('Ludwig van Beethoven')).toBe('van Beethoven, Ludwig');
  });

  it('RIS: Typ, Autoren, Seiten, DOI, Schlagworte und Webseite; Format wird erkannt', () => {
    const r = parseBibliography(RIS);
    expect(r.format).toBe('ris');
    expect(r.entries).toHaveLength(2);
    const [a, w] = r.entries;
    expect(a).toMatchObject({ kind: 'article', authors: ['Nguyen, Anh Thi', 'Tran, Binh'], year: 2023, container: 'Zeitschrift für Didaktik', volume: '12', issue: '3', pages: '45–67', doi: '10.1000/xyz123', keywords: ['Lernen', 'Gedächtnis'] });
    expect(w).toMatchObject({ kind: 'web', title: 'Zettelkasten-Methode', url: 'https://zettelkasten.de/introduction/' });
    expect(parseBibliography('irgendein Text').format).toBeNull();
  });

  it('Rundweg: BibTeX und RIS schreiben und wieder lesen ergibt dieselben Angaben', () => {
    const src = [...parseBibtex(BIB).entries, ...parseRis(RIS).entries];
    for (const e of src) if (!e.key) e.key = suggestCiteKey(e, new Set());
    const back1 = parseBibtex(toBibtex(src)).entries;
    const back2 = parseRis(toRis(src)).entries;
    for (const back of [back1, back2]) {
      expect(back.map((e) => [e.title, e.authors, e.year, e.kind, e.pages, e.doi])).toEqual(src.map((e) => [e.title, e.authors, e.year, e.kind, e.pages, e.doi]));
    }
  });

  it('APA: Artikel, Buch mit Auflage, Kapitel mit Herausgebern, Webseite ohne Jahr; Kurzbeleg und Schlüssel', () => {
    const [art, book, chap] = parseBibtex(BIB).entries;
    expect(runsText(formatApa(art!))).toBe('Smith, J., Müller, A.-L., & World Health Organization. (2020). Deep learning for CRISPR. Nature, 581(7), 100–110. https://doi.org/10.1038/S41586-020-0001-1');
    expect(runsMarkdown(formatApa(art!))).toContain('*Nature*, *581*(7)');
    expect(runsText(formatApa(book!))).toBe('Ahrens, S. (2017). How to take smart notes (2. Aufl.). CreateSpace.');
    expect(formatApa(book!)[1]).toEqual({ text: 'How to take smart notes', italic: true });
    expect(runsText(formatApa(chap!))).toBe('Doe, J. (2019). Ein Kapitel. In P. van der Berg & M. García (Hrsg.), Großes Handbuch (S. 12–34). Springer.');
    const web = parseRis(RIS).entries[1]!;
    expect(runsText(formatApa(web))).toBe('Zettelkasten-Methode. (o. J.). zettelkasten.de. https://zettelkasten.de/introduction/');
    expect(shortCite(art!, 'S. 3')).toBe('Smith et al., 2020, S. 3');
    expect(shortCite(parseRis(RIS).entries[0]!)).toBe('Nguyen & Tran, 2023');
    expect(suggestCiteKey(art!, new Set(['smith2020']))).toBe('smith2020a');
    expect(suggestCiteKey(book!, new Set())).toBe('ahrens2017');
  });

  it('Markdown: [@schlüssel], Fundstelle und mehrere Quellen; kein Zitat in Code oder bei E-Mail-Adressen', () => {
    const text = 'Wie [@ahrens2017, S. 12] und [@smith2020; @Doe2019] zeigen. Mail an a@b.de, `[@code]`, [Link](https://x.de).';
    expect(extractCitations(text)).toEqual(['ahrens2017', 'smith2020', 'Doe2019']);
    const para = parseMarkdown('[@a1, S. 3]')[0]!;
    expect(para).toEqual({ t: 'para', c: [{ t: 'cite', items: [{ key: 'a1', locator: 'S. 3' }], raw: '[@a1, S. 3]' }] });
  });
});

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs: new MemoryBlobStore(), openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const t = JSON.parse(readFileSync(new URL('../../../schema/templates/literatur.forgetemplate.json', import.meta.url), 'utf8')) as AppTemplate;
  const appId = unwrap(await designer.installTemplate(t, { withData: true })).appId;
  const def = await user.getDefinition(appId);
  const table = (key: string) => def.tables.find((x) => x.key === key)!;
  const fld = (tkey: string, key: string) => table(tkey).fields.find((f) => f.key === key)!.id;
  return { svc, designer, user, appId, def, table, fld };
}

describe('Literatur-App (ADR-0073)', () => {
  it('Import: Vorschau zeigt Dubletten, Einlesen legt Quellen und Personen an, Rückgängig nimmt alles zurück', async () => {
    const { user, appId, table, fld } = await setup();
    const q = table('quellen').id;
    const count = async (key: string) => (await user.query(appId, { tableId: table(key).id, limit: 500 })).records.length;
    const before = await count('quellen');
    const persons = await count('personen');
    // ahrens ist schon da (gleiche ISBN in anderer Schreibweise), smith zweimal in der Datei
    const text = `${BIB}\n@article{smith2020b, title={Deep learning for CRISPR}, year={2020}, author={Smith, John}}\n@book{a2, title={Noch eins}, isbn={978-1-5428-6650-7}}`;
    const preview = unwrap(await user.importBibliography(appId, { text, apply: false }));
    expect(preview).toMatchObject({ format: 'bibtex', executed: false, total: 5, duplicates: 3, created: 0 });
    expect(preview.items.filter((i) => i.duplicateOf).map((i) => i.title)).toEqual(['How to take smart notes', 'Deep learning for CRISPR', 'Noch eins']);
    expect(await count('quellen')).toBe(before);
    const projectId = (await user.query(appId, { tableId: table('projekte').id, limit: 10 })).records[0]!.id;
    const r = unwrap(await user.importBibliography(appId, { text, apply: true, projectId }));
    expect(r).toMatchObject({ executed: true, created: 2, newPersons: 4 });
    expect(await count('quellen')).toBe(before + 2);
    expect(await count('personen')).toBe(persons + 4);
    const smith = (await user.query(appId, { tableId: q, limit: 500 })).records.find((x) => x.values[fld('quellen', 'zitierschluessel')] === 'smith2020')!;
    expect(smith.values[fld('quellen', 'autoren')]).toBe('Smith, John; Müller, Anna-Lena; World Health Organization');
    expect((smith.values[fld('quellen', 'personen')] as string[]).length).toBe(3);
    expect(smith.values[fld('quellen', 'projekte')]).toEqual([projectId]);
    // Gleicher Import noch einmal: alles Dubletten
    expect(unwrap(await user.importBibliography(appId, { text, apply: false })).duplicates).toBe(5);
    unwrap(await user.undo(r.txId!));
    expect(await count('quellen')).toBe(before);
    expect(await count('personen')).toBe(persons);
  });

  it('Verzeichnis: APA sortiert, Auswahl nach Projekt; BibTeX schlägt fehlende Schlüssel vor', async () => {
    const { user, appId, table, fld } = await setup();
    const apa = unwrap(await user.exportBibliography(appId, { format: 'apa' }));
    expect(apa.count).toBe(3);
    expect(apa.text.split('\n')).toEqual([
      'Ahrens, S. (2017). How to take smart notes. CreateSpace. ',
      'Bush, V. (1945). As we may think. The Atlantic Monthly, 176(1), 101–108.',
      'Kahneman, D. (2011). Thinking, fast and slow. Farrar, Straus and Giroux.',
    ].map((s) => s.trimEnd()));
    expect(apa.markdown).toContain('*How to take smart notes.*');
    const projectId = (await user.query(appId, { tableId: table('projekte').id, limit: 10 })).records[0]!.id;
    expect(unwrap(await user.exportBibliography(appId, { format: 'apa', projectId })).count).toBe(2);
    const kahneman = (await user.query(appId, { tableId: table('quellen').id, limit: 10 })).records.find((x) => x.values[fld('quellen', 'jahr')] === 2011)!;
    expect((await user.execute({ type: 'record.update', appId, tableId: table('quellen').id, recordId: kahneman.id, patch: { [fld('quellen', 'zitierschluessel')]: null } as never, expectedVersion: kahneman.version })).ok).toBe(true);
    const bib = unwrap(await user.exportBibliography(appId, { format: 'bibtex' }));
    expect(bib.missingKeys).toBe(1);
    expect(bib.text).toContain('@book{kahneman2011,');
    expect(parseBibtex(bib.text).entries).toHaveLength(3);
    expect(parseRis(unwrap(await user.exportBibliography(appId, { format: 'ris' })).text).entries).toHaveLength(3);
  });

  it('Zitate: [@schlüssel] aus dem Wiki wird über alle Literatur-Apps aufgelöst; die Quelle kennt ihre Verwendungen', async () => {
    const { designer, user, appId, table } = await setup();
    const wikiT = JSON.parse(readFileSync(new URL('../../../schema/templates/wiki.forgetemplate.json', import.meta.url), 'utf8')) as AppTemplate;
    const wikiId = unwrap(await designer.installTemplate(wikiT, { withData: false })).appId;
    const wdef = await user.getDefinition(wikiId);
    const wt = wdef.tables[0]!;
    const fid = (k: string) => wt.fields.find((f) => f.key === k)!.id;
    expect((await user.execute({ type: 'record.create', appId: wikiId, tableId: wt.id, values: { [fid('titel')]: 'Schreiben', [fid('inhalt')]: 'Notizen helfen [@Ahrens2017, S. 12]; siehe auch [@fehlt2000].' } as never })).ok).toBe(true);
    const hits = await user.citeResolve(['ahrens2017', 'fehlt2000', 'BUSH1945']);
    expect(Object.keys(hits).sort()).toEqual(['ahrens2017', 'bush1945']);
    expect(hits.ahrens2017).toMatchObject({ appId, tableId: table('quellen').id, short: 'Ahrens, 2017', title: 'How to take smart notes' });
    const usages = await user.citeUsages(appId, hits.ahrens2017!.recordId);
    expect(usages.map((u) => [u.appId, u.label])).toEqual([[wikiId, 'Schreiben']]);
    expect(await user.citeUsages(appId, hits.bush1945!.recordId)).toEqual([]);
    expect(await user.literatureInfo(wikiId)).toBeNull();
    expect((await user.literatureInfo(appId))?.projects.map((p) => p.label)).toEqual(['Artikel Wissensmanagement']);
  });
});
