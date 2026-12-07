import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { decodeFileRef } from '@forge/field-types';
import type { AppDefinition } from '@forge/definition';
import { unzip, zip } from '@forge/vault';
import { ForgeService, embedsOf, mimeFromName, notePath, unwrapWikilink } from '../src/index.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
const PDF = enc('%PDF-1.4 plan');

/** Wiki mit Bild, Anhang und Verknüpfung auf „Personen“ (Tabelle ohne Markdown-Feld). */
function definition(): AppDefinition {
  const tpl = JSON.parse(readFileSync(new URL('../../../schema/templates/wiki.forgetemplate.json', import.meta.url), 'utf8'));
  const def = tpl.definition;
  def.tables[0].fields.push(
    { id: 'fld_obsbild0001', key: 'bild', label: 'Bild', type: 'image' },
    { id: 'fld_obsanhang01', key: 'anhang', label: 'Anhang', type: 'file' },
    { id: 'fld_obsperson01', key: 'person', label: 'Person', type: 'reference', options: { relationId: 'rel_obsperson01' } },
  );
  def.tables.push({
    id: 'tbl_obspersonen', key: 'personen', name: 'Personen', primaryFieldId: 'fld_obsname0001',
    fields: [
      { id: 'fld_obsname0001', key: 'name', label: 'Name', type: 'text', required: true },
      { id: 'fld_obsseiten01', key: 'seiten', label: 'Seiten', type: 'reference', options: { relationId: 'rel_obsperson01' } },
    ],
  });
  def.relations = [{ id: 'rel_obsperson01', kind: 'many_to_one', from: { tableId: 'tbl_wikiseiten01', fieldId: 'fld_obsperson01' }, to: { tableId: 'tbl_obspersonen', inverseFieldId: 'fld_obsseiten01' }, onDelete: 'set_null' }];
  return def as AppDefinition;
}

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const blobs = new MemoryBlobStore();
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs, openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const appId = unwrap(await designer.installApp(definition()));
  const S = 'tbl_wikiseiten01';
  const P = 'tbl_obspersonen';
  const erika = await user.execute({ type: 'record.create', appId, tableId: P, values: { fld_obsname0001: 'Erika' } as never });
  const erikaId = erika.ok ? erika.record!.id : '';
  const pages = async () => (await user.query(appId, { tableId: S, limit: 500 })).records;
  const page = async (title: string) => (await pages()).find((r) => r.values.fld_wikititel001 === title);
  const blobCount = async () => {
    let n = 0;
    for await (const _ of blobs.list()) n++;
    return n;
  };
  return { user, appId, S, P, erikaId, pages, page, blobs, blobCount };
}

describe('Obsidian-Austausch (ADR-0066)', () => {
  it('Hilfsfunktionen: Wikilinks, eingebettete Dateien, Pfad für „In Obsidian öffnen“, Dateityp', () => {
    expect(unwrapWikilink('[[Erika]]')).toBe('Erika');
    expect(unwrapWikilink('[[Erika|E.]]')).toBe('Erika');
    expect(unwrapWikilink('Erika')).toBe('Erika');
    expect(embedsOf('a ![[bild.png]] b ![x](Bilder/zwei%20.jpg) ![web](https://x.de/a.png) ![[bild.png|200]]')).toEqual(['bild.png', 'Bilder/zwei .jpg']);
    expect(notePath('Projekt: Gartenhaus', 'Projekt')).toBe('Projekt/Projekt- Gartenhaus');
    expect(notePath('Rezepte', null)).toBe('Rezepte');
    expect([mimeFromName('a.PNG'), mimeFromName('b.jpeg'), mimeFromName('c.unbekannt')]).toEqual(['image/png', 'image/jpeg', 'application/octet-stream']);
  });

  it('Export: Unterordner nach Feld, Verknüpfungen als [[Name]], Dateien und Bilder unter attachments/', async () => {
    const { user, appId, S, erikaId } = await setup();
    const bild = unwrap(await user.putFile(PNG, 'image/png', 'skizze.png'));
    const plan = unwrap(await user.putFile(PDF, 'application/pdf', 'plan.pdf'));
    const r = await user.execute({ type: 'record.create', appId, tableId: S, values: { fld_wikititel001: 'Gartenhaus', fld_wikibereich1: 'opt_wikiprojekt1', fld_wikiinhalt01: 'Skizze: ![[skizze.png]]', fld_obsbild0001: [bild], fld_obsanhang01: [plan], fld_obsperson01: erikaId } as never });
    expect(r.ok).toBe(true);
    const out = await user.exportDocuments(appId, S, { folderField: 'fld_wikibereich1' });
    expect([out.attachments, out.missingFiles]).toEqual([2, 0]);
    const files = unzip(out.bytes, 10_000_000);
    expect(Object.keys(files).sort()).toEqual(['Projekt/Gartenhaus.md', 'attachments/plan.pdf', 'attachments/skizze.png']);
    const md = dec(files['Projekt/Gartenhaus.md']!);
    expect(md).toContain('person: "[[Erika]]"');
    expect(md).toContain('bild: ["[[attachments/skizze.png]]"]');
    expect(md).toContain('anhang: ["[[attachments/plan.pdf]]"]');
    expect(files['attachments/skizze.png']).toEqual(PNG);

    // Zurück in eine leere Datenbank: Anhänge, Unterordner (ohne Eigenschaft) und Verknüpfung kommen wieder an
    const other = await setup();
    const again = enc(md.replace(/^forge_id: .*\n/m, '').replace('bereich: Projekt\n', ''));
    const res = unwrap(await other.user.importDocuments(other.appId, other.S, [{ name: 'x.zip', bytes: zip({ 'Projekt/Gartenhaus.md': again, 'attachments/skizze.png': PNG, 'attachments/plan.pdf': PDF }) }], { mode: 'upsert', folderField: 'fld_wikibereich1' }));
    expect(res.executed).toBe(true);
    expect(res.attachments).toBe(2);
    const p = (await other.page('Gartenhaus'))!;
    expect(p.values.fld_wikibereich1).toBe('opt_wikiprojekt1');
    expect(p.values.fld_obsperson01).toBe(other.erikaId);
    const ref = decodeFileRef((p.values.fld_obsbild0001 as string[])[0]!)!;
    expect([ref.name, ref.mime]).toEqual(['skizze.png', 'image/png']);
    expect(await other.blobs.get(ref.sha256)).toEqual(PNG);
    expect(decodeFileRef((p.values.fld_obsanhang01 as string[])[0]!)!.mime).toBe('application/pdf');
  });

  it('Obsidian-Vault einlesen: eingebettete Bilder ins Bildfeld, Ordner als Eigenschaft, Vorschau legt keine Dateien ab', async () => {
    const { user, appId, S, erikaId, page, blobCount } = await setup();
    const vault = zip({
      'MeinVault/Projekt/Teich.md': enc('---\nperson: "[[Erika|E.]]"\naliases: [Gartenteich]\n---\n# Teich\n\nSo soll er aussehen: ![[teich.jpg]]\n'),
      'MeinVault/Bilder/teich.jpg': JPG,
      'MeinVault/Notiz/Lose Idee.md': enc('---\nbild: "[[fehlt.png]]"\n---\nOhne Überschrift'),
      'MeinVault/.obsidian/app.json': enc('{}'),
    });
    const before = await blobCount();
    const preview = unwrap(await user.importDocuments(appId, S, [{ name: 'vault.zip', bytes: vault }], { mode: 'upsert', dryRun: true, folderField: 'fld_wikibereich1' }));
    expect([preview.executed, preview.tables[0]!.create, preview.attachments]).toEqual([false, 2, 1]);
    expect(preview.missingFiles).toEqual(['fehlt.png']);
    expect(preview.ignored).toEqual(['aliases']);
    expect(await blobCount()).toBe(before);
    unwrap(await user.importDocuments(appId, S, [{ name: 'vault.zip', bytes: vault }], { mode: 'upsert', folderField: 'fld_wikibereich1' }));
    const teich = (await page('Teich'))!;
    expect(teich.values.fld_wikibereich1).toBe('opt_wikiprojekt1');
    expect(teich.values.fld_obsperson01).toBe(erikaId);
    expect(String(teich.values.fld_wikiinhalt01)).toContain('![[teich.jpg]]'); // Text bleibt für Obsidian erhalten
    const ref = decodeFileRef((teich.values.fld_obsbild0001 as string[])[0]!)!;
    expect([ref.name, ref.mime]).toEqual(['teich.jpg', 'image/jpeg']);
    expect((await page('Lose Idee'))!.values.fld_wikibereich1).toBe('opt_wikinotiz001');
    expect(await blobCount()).toBe(before + 1);
    // Erneutes Einlesen derselben Datei verdoppelt nichts
    const again = unwrap(await user.importDocuments(appId, S, [{ name: 'vault.zip', bytes: vault }], { mode: 'upsert', dryRun: true, folderField: 'fld_wikibereich1' }));
    expect([again.tables[0]!.create, again.tables[0]!.update]).toEqual([0, 0]);
  });

  it('[regel] auch Tabellen ohne Inhaltsfeld als Notizen; Unterordner nur nach geeignetem Feld', async () => {
    const { user, appId, P, S } = await setup();
    const out = await user.exportDocuments(appId, P);
    const files = unzip(out.bytes, 1_000_000);
    expect(Object.keys(files)).toEqual(['Erika.md']);
    expect(dec(files['Erika.md']!)).toMatch(/^---\nforge_id: [0-9a-f-]{36}\n---\n\n# Erika\n$/);
    const res = unwrap(await user.importDocuments(appId, P, [{ name: 'Max.md', bytes: enc('# Max\n\nText ohne Inhaltsfeld') }], { mode: 'add' }));
    expect(res.ignored).toEqual(['(Inhalt)']);
    expect(res.executed).toBe(true);
    const bad = await user.importDocuments(appId, S, [{ name: 'a.md', bytes: enc('# A') }], { mode: 'add', folderField: 'fld_wikiinhalt01' });
    expect(!bad.ok && bad.error.code).toBe('document.folder_field');
    await expect(user.exportDocuments(appId, S, { folderField: 'fld_obsbild0001' })).rejects.toThrow(/Unterordner nur nach/);
  });
});
