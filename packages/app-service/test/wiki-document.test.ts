import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { unzip, zip } from '@forge/vault';
import { ForgeService } from '../src/index.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const tpl = JSON.parse(readFileSync(new URL('../../../schema/templates/wiki.forgetemplate.json', import.meta.url), 'utf8'));
  const { appId } = unwrap(await designer.installTemplate(tpl, { withData: true }));
  const t = (await designer.getDefinition(appId)).tables[0]!;
  const all = async () => (await user.query(appId, { tableId: t.id, limit: 500 })).records;
  const byTitle = async (s: string) => (await all()).find((r) => r.values[t.primaryFieldId] === s);
  const F = Object.fromEntries(t.fields.map((f) => [f.key, f.id])) as Record<'titel' | 'bereich' | 'inhalt', string>;
  return { user, appId, tableId: t.id, t, F, all, byTitle };
}

describe('Wiki als Markdown (ADR-0063)', () => {
  it('Seite als Dokument lesen und speichern: Titel, Bereich und Inhalt aus einem Text; ein Command mit Rückgängig', async () => {
    const { user, appId, tableId, t, F, byTitle } = await setup();
    const page = (await byTitle('Projekt Gartenhaus'))!;
    const doc = unwrap(await user.getDocument(appId, tableId, page.id));
    expect(doc.text.startsWith('---\nbereich: Projekt\n---\n\n# Projekt Gartenhaus\n\n')).toBe(true);
    expect(doc.version).toBe(page.version);
    const edited = doc.text.replace('bereich: Projekt', 'bereich: Wissen').replace('# Projekt Gartenhaus', '# Gartenhaus 2027') + '\nNeu: [[Rezepte]]\n';
    const r = await user.saveDocument(appId, tableId, { recordId: page.id, expectedVersion: page.version, text: edited });
    expect(r.ok).toBe(true);
    const after = (await byTitle('Gartenhaus 2027'))!;
    expect(t.fields.find((f) => f.key === 'bereich')!.options!.choices!.find((c) => c.id === after.values[F.bereich])!.label).toBe('Wissen');
    expect(String(after.values[F.inhalt]).endsWith('Neu: [[Rezepte]]')).toBe(true);
    expect(r.ok && (await user.undo(r.txId)).ok).toBe(true);
    expect(await byTitle('Projekt Gartenhaus')).toBeTruthy();
    // unverändert → kein neuer Eintrag im Journal
    const same = await user.saveDocument(appId, tableId, { recordId: page.id, text: doc.text });
    expect(same.ok && same.txId).toBe('');
  });

  it('neue Seite aus einem Dokument; Fehler verständlich (Auswahl, Titel, Versionskonflikt)', async () => {
    const { user, appId, tableId, F, byTitle } = await setup();
    const empty = unwrap(await user.getDocument(appId, tableId, undefined, { [F.titel]: 'Ideen für 2027' }));
    expect(empty.text).toBe('---\nbereich:\n---\n\n# Ideen für 2027\n');
    expect((await user.saveDocument(appId, tableId, { text: empty.text.replace('bereich:', 'bereich: Notiz') + '\n- Teich\n' })).ok).toBe(true);
    expect((await byTitle('Ideen für 2027'))!.values[F.inhalt]).toBe('- Teich');
    const bad = await user.saveDocument(appId, tableId, { text: '---\nbereich: Urlaub\n---\n# X' });
    expect(!bad.ok && bad.error.message).toMatch(/„Urlaub“ ist keine Auswahl/);
    const noTitle = await user.saveDocument(appId, tableId, { text: 'nur Text' });
    expect(!noTitle.ok && noTitle.error.code).toBe('document.title');
    const p = (await byTitle('Rezepte'))!;
    const stale = await user.saveDocument(appId, tableId, { recordId: p.id, expectedVersion: p.version - 1, text: '# Rezepte\n\nanders' });
    expect(!stale.ok && stale.error.code).toBe('record.version_conflict');
  });

  it('[regel] Ordner mit .md-Dateien: Export als .zip und wieder einlesen – Zuordnung über ID oder Titel, Vorschau, eine Transaktion', async () => {
    const { user, appId, tableId, F, all } = await setup();
    const before = await all();
    const out = await user.exportDocuments(appId, tableId);
    expect(out.fileName).toBe('wiki-seiten-markdown.zip');
    const files = unzip(out.bytes, 10_000_000);
    expect(Object.keys(files).length).toBe(before.length);
    expect(dec(files['Startseite.md']!)).toMatch(/^---\nforge_id: [0-9a-f-]{36}\nbereich: Notiz\n---\n\n# Startseite\n/);
    // In Obsidian bearbeitet: eine Seite umbenannt (ID bleibt), eine neue ohne ID, eine mit Titel aber ohne ID
    const edited: Record<string, Uint8Array> = { ...files };
    edited['Startseite.md'] = enc(dec(files['Startseite.md']!).replace('# Startseite', '# Start'));
    edited['Neu/Teich.md'] = enc('---\ntags: [x]\n---\nEin Teich hinter dem Haus.');
    edited['Rezepte.md'] = enc('# Rezepte\n\nNur noch Suppe.');
    edited['.obsidian/app.json'] = enc('{}');
    const bytes = zip(edited);
    const dry = unwrap(await user.importDocuments(appId, tableId, [{ name: 'vault.zip', bytes }], { mode: 'upsert', dryRun: true }));
    expect(dry.executed).toBe(false);
    expect(dry.ignored).toEqual(['tags']);
    expect(dry.tables[0]).toMatchObject({ create: 1, update: 2, unchanged: before.length - 2, errors: [] });
    const done = unwrap(await user.importDocuments(appId, tableId, [{ name: 'vault.zip', bytes }], { mode: 'upsert' }));
    expect(done.executed).toBe(true);
    const titles = (await all()).map((r) => r.values[F.titel]);
    expect(titles).toContain('Start');
    expect(titles).not.toContain('Startseite');
    expect(titles).toContain('Teich');
    expect(done.txId && (await user.undo(done.txId)).ok).toBe(true);
    expect((await all()).length).toBe(before.length);
    // Einzelne Dateien und Fehler mit Dateinamen
    const err1 = unwrap(await user.importDocuments(appId, tableId, [{ name: 'a.md', bytes: enc('---\nbereich: Urlaub\n---\n# A') }, { name: 'b.md', bytes: enc('---\nkaputt\n') }], { mode: 'upsert', dryRun: true }));
    expect(err1.fileErrors).toEqual([{ file: 'b.md', message: 'Der YAML-Kopf ist nicht abgeschlossen – es fehlt die Zeile „---“' }]);
    const err2 = unwrap(await user.importDocuments(appId, tableId, [{ name: 'a.md', bytes: enc('---\nbereich: Urlaub\n---\n# A') }], { mode: 'upsert', dryRun: true }));
    expect(err2.tables[0]!.errors[0]).toMatchObject({ file: 'a.md' });
    expect((await user.importDocuments(appId, tableId, [{ name: 'x.json', bytes: enc('{}') }], { mode: 'upsert' })).ok).toBe(false);
  });
});
