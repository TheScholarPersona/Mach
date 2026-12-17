import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MemoryBlobStore, createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { decodeFileRef } from '@forge/field-types';
import type { AppDefinition } from '@forge/definition';
import { ForgeService, planFolderSync, type FolderSyncInput, type FolderSyncState } from '../src/index.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
const S = 'tbl_wikiseiten01';
const T = 'fld_wikititel001';
const I = 'fld_wikiinhalt01';

function definition(): AppDefinition {
  const def = JSON.parse(readFileSync(new URL('../../../schema/templates/wiki.forgetemplate.json', import.meta.url), 'utf8')).definition;
  def.tables[0].fields.push({ id: 'fld_ordnerbild01', key: 'bild', label: 'Bild', type: 'image' });
  return def as AppDefinition;
}

/** Ordner im Speicher – so wie ihn die Oberfläche über die File System Access API liest und schreibt. */
class Folder {
  files = new Map<string, Uint8Array>();
  put(path: string, text: string | Uint8Array) {
    this.files.set(path, typeof text === 'string' ? enc(text) : text);
  }
  text(path: string) {
    const b = this.files.get(path);
    return b ? dec(b) : undefined;
  }
  input(state: FolderSyncState | null, extra: Partial<FolderSyncInput> = {}): FolderSyncInput {
    const md = [...this.files].filter(([p]) => /\.md$/.test(p)).map(([path, bytes]) => ({ path, bytes }));
    const paths = [...this.files.keys()].filter((p) => !/\.md$/.test(p));
    return { files: md, paths, state, apply: true, ...extra };
  }
}

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', blobs: new MemoryBlobStore(), openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const appId = unwrap(await designer.installApp(definition()));
  const folder = new Folder();
  let state: FolderSyncState | null = null;
  /** Abgleich wie in der Oberfläche: planen, Anhänge nachreichen, ausführen, schreiben, löschen, Stand merken. */
  const sync = async (extra: Partial<FolderSyncInput> = {}) => {
    const plan = unwrap(await user.folderSync(appId, S, { ...folder.input(state, extra), apply: false }));
    const assets = plan.needAssets.map((path) => ({ path, bytes: folder.files.get(path)! }));
    const r = unwrap(await user.folderSync(appId, S, { ...folder.input(state, extra), assets }));
    for (const w of r.writes) folder.put(w.path, w.bytes);
    for (const d of r.deletes) folder.files.delete(d);
    if (r.executed) state = r.state;
    return r;
  };
  const pages = async () => (await user.query(appId, { tableId: S, limit: 500 })).records;
  const page = async (title: string) => (await pages()).find((r) => r.values[T] === title);
  const create = async (title: string, inhalt: string) => {
    const r = await user.execute({ type: 'record.create', appId, tableId: S, values: { [T]: title, [I]: inhalt } as never });
    if (!r.ok) throw new Error(r.error.message);
    return r.record!;
  };
  const edit = async (id: string, patch: Record<string, unknown>) => {
    const cur = (await user.getRecord(appId, S, id))!;
    const r = await user.execute({ type: 'record.update', appId, tableId: S, recordId: id, patch: patch as never, expectedVersion: cur.version });
    if (!r.ok) throw new Error(r.error.message);
  };
  return { user, appId, folder, sync, pages, page, create, edit, state: () => state };
}

describe('Ordner verbinden (ADR-0072)', () => {
  it('Planung: eine Seite geändert gilt, beide geändert = Konflikt, Löschen wird übertragen', () => {
    const state: FolderSyncState = {
      tableId: S,
      entries: [
        { path: 'a.md', recordId: 'A', hash: 'h1', version: 1 },
        { path: 'b.md', recordId: 'B', hash: 'h1', version: 1 },
        { path: 'c.md', recordId: 'C', hash: 'h1', version: 1 },
        { path: 'd.md', recordId: 'D', hash: 'h1', version: 1 },
        { path: 'e.md', recordId: 'E', hash: 'h1', version: 1 },
        { path: 'f.md', recordId: 'F', hash: 'h1', version: 1 },
        { path: 'g.md', recordId: 'G', hash: 'h1', version: 1 },
      ],
    };
    const files = [
      { path: 'a.md', hash: 'h2' }, // Datei geändert
      { path: 'b.md', hash: 'h1' }, // Eintrag geändert
      { path: 'c.md', hash: 'h2' }, // beide
      { path: 'd.md', hash: 'h1' }, // Eintrag gelöscht
      { path: 'g.md', hash: 'h1' }, // unverändert
      { path: 'neu.md', hash: 'x' },
      { path: 'paar.md', hash: 'y' },
    ];
    const records = [
      { id: 'A', version: 1 },
      { id: 'B', version: 2 },
      { id: 'C', version: 2 },
      { id: 'E', version: 1 }, // Datei gelöscht
      { id: 'G', version: 1 },
      { id: 'N', version: 1 },
      { id: 'P', version: 3 },
    ];
    const plan = planFolderSync(files, records, state, { matchNew: { 'paar.md': 'P' } });
    expect(plan).toEqual([
      { kind: 'import', path: 'a.md', recordId: 'A' },
      { kind: 'export', recordId: 'B', path: 'b.md' },
      { kind: 'conflict', path: 'c.md', recordId: 'C', reason: 'both_changed' },
      { kind: 'remove_file', path: 'd.md', recordId: 'D' },
      { kind: 'remove_record', recordId: 'E', path: 'e.md' },
      { kind: 'forget', path: 'f.md', recordId: 'F' },
      { kind: 'keep', path: 'g.md', recordId: 'G' },
      { kind: 'import', path: 'neu.md' },
      { kind: 'conflict', path: 'paar.md', recordId: 'P', reason: 'first_link' },
      { kind: 'export', recordId: 'N' },
    ]);
    const decided = planFolderSync(files, records, state, { matchNew: { 'paar.md': 'P' }, prefer: 'folder', resolve: { 'c.md': 'app' } });
    expect(decided).toContainEqual({ kind: 'export', recordId: 'C', path: 'c.md' });
    expect(decided).toContainEqual({ kind: 'import', path: 'paar.md', recordId: 'P' });
  });

  it('erster Abgleich: Einträge werden zu Dateien, Dateien zu Einträgen; danach ist nichts mehr zu tun', async () => {
    const { folder, sync, page, create } = await setup();
    await create('Rezepte', 'Siehe [[Einkauf]]');
    folder.put('Einkauf.md', '---\nbereich: Projekt\n---\n# Einkauf\n\nMilch, Brot');
    folder.put('Notizen/Idee.md', '# Idee\n\n![[skizze.png]]');
    folder.put('attachments/skizze.png', PNG);
    folder.put('.obsidian/app.json', '{}');
    const r = await sync({ prefer: 'folder' });
    expect([r.executed, r.counts.imported, r.counts.exported, r.conflicts]).toEqual([true, 2, 1, []]);
    expect(folder.text('Rezepte.md')).toContain('Siehe [[Einkauf]]');
    expect(folder.text('Rezepte.md')).toContain('forge_id:');
    const idee = (await page('Idee'))!;
    expect(decodeFileRef((idee.values.fld_ordnerbild01 as string[])[0]!)!.name).toBe('skizze.png');
    expect((await page('Einkauf'))!.values[I]).toBe('Milch, Brot');
    const again = await sync();
    expect(again.counts).toEqual({ imported: 0, exported: 0, removedRecords: 0, removedFiles: 0, conflicts: 0 });
    expect(again.writes).toEqual([]);
  });

  it('Änderungen in beide Richtungen, Konflikt erst nach Entscheidung, Löschen auf beiden Seiten', async () => {
    const { folder, sync, page, pages, create, edit, user, appId } = await setup();
    const a = await create('Alpha', 'eins');
    const b = await create('Beta', 'zwei');
    await create('Gamma', 'drei');
    await sync();
    // Ordner geändert → Eintrag; Eintrag geändert → Datei
    folder.put('Alpha.md', folder.text('Alpha.md')!.replace('eins', 'eins (Obsidian)'));
    await edit(b.id, { [I]: 'zwei (CUONG OS)' });
    let r = await sync();
    expect([r.counts.imported, r.counts.exported]).toEqual([1, 1]);
    expect((await page('Alpha'))!.values[I]).toBe('eins (Obsidian)');
    expect(folder.text('Beta.md')).toContain('zwei (CUONG OS)');
    // Beide geändert → Konflikt, nichts überschrieben
    folder.put('Alpha.md', folder.text('Alpha.md')!.replace('eins (Obsidian)', 'Ordner'));
    await edit(a.id, { [I]: 'App' });
    r = await sync();
    expect(r.conflicts).toEqual([{ path: 'Alpha.md', recordId: a.id, title: 'Alpha', reason: 'both_changed' }]);
    expect((await page('Alpha'))!.values[I]).toBe('App');
    expect(folder.text('Alpha.md')).toContain('Ordner');
    r = await sync(); // offener Konflikt bleibt
    expect(r.conflicts).toHaveLength(1);
    r = await sync({ resolve: { 'Alpha.md': 'folder' } });
    expect(r.conflicts).toEqual([]);
    expect((await page('Alpha'))!.values[I]).toBe('Ordner');
    // Datei gelöscht → Eintrag in den Papierkorb (mit Rückgängig); Eintrag gelöscht → Datei weg
    folder.files.delete('Gamma.md');
    const del = await user.execute({ type: 'record.delete', appId, tableId: 'tbl_wikiseiten01', recordId: b.id });
    expect(del.ok).toBe(true);
    r = await sync();
    expect([r.counts.removedRecords, r.counts.removedFiles]).toEqual([1, 1]);
    expect((await pages()).map((p) => p.values[T])).toEqual(['Alpha']);
    expect(folder.files.has('Beta.md')).toBe(false);
    expect(r.txIds).toHaveLength(1);
    expect((await user.undo(r.txIds[0]!)).ok).toBe(true);
    expect(await page('Gamma')).toBeTruthy();
  });

  it('Umbenennen in Obsidian: gleiche forge_id bleibt derselbe Eintrag; Kopie einer vorhandenen Datei wird ein neuer', async () => {
    const { folder, sync, pages, create } = await setup();
    const alt = await create('Alt', 'Text');
    await sync();
    const text = folder.text('Alt.md')!;
    folder.files.delete('Alt.md');
    folder.put('Ordner/Neu.md', text.replace('# Alt', '# Neu'));
    const r = await sync();
    expect([r.problems, r.counts.removedRecords, r.counts.imported]).toEqual([[], 0, 1]);
    expect((await pages()).map((p) => [p.id, p.values[T]])).toEqual([[alt.id, 'Neu']]);
    folder.put('Kopie.md', folder.text('Ordner/Neu.md')!.replace('# Neu', '# Kopie'));
    expect((await sync()).problems).toEqual([]);
    expect((await pages()).map((p) => p.values[T]).sort()).toEqual(['Kopie', 'Neu']);
    expect((await pages()).find((p) => p.values[T] === 'Neu')!.id).toBe(alt.id);
  });

  it('erstes Verbinden mit gleichem Inhalt verbindet nur; fehlerhafte Datei verhindert den Abgleich', async () => {
    const { folder, sync, create } = await setup();
    await create('Gleich', 'x');
    const first = await sync();
    const text = folder.text('Gleich.md')!;
    // neuer Stand weg (z. B. anderes Gerät): gleicher Inhalt → kein Konflikt, keine Schreibvorgänge
    const again = await sync({ state: null });
    expect([again.conflicts, again.writes]).toEqual([[], []]);
    expect(first.executed).toBe(true);
    folder.put('Kaputt.md', '---\nbereich: [\n---\n# Kaputt');
    const bad = await sync();
    expect(bad.executed).toBe(false);
    expect(bad.problems[0]!.path).toBe('Kaputt.md');
    expect(folder.text('Gleich.md')).toBe(text);
  });
});
