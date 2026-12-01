import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace, PLATFORM_SCHEMA_VERSION } from '@forge/data-engine';
import { ForgeService, analyzeHtml } from '../src/index.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const TOOL = `<!doctype html><html><head><title>Mein Tool</title><script src="https://cdn.example.org/lib.js"></script>
<link rel="stylesheet" href="//fonts.example.com/a.css"></head><body><script>localStorage.setItem('x', '1'); fetch('/api')</script></body></html>`;

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  return { ws, designer: svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' }), user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}

describe('HTML-Apps (Stufe K1)', () => {
  it('Analyse: Titel, externe Adressen, genutzte Funktionen', () => {
    const a = analyzeHtml(TOOL);
    expect(a.title).toBe('Mein Tool');
    expect(a.external).toEqual(['https://cdn.example.org/lib.js', 'https://fonts.example.com/a.css']);
    expect(a.uses).toMatchObject({ localStorage: true, network: true, indexedDB: false });
    expect(PLATFORM_SCHEMA_VERSION).toBeGreaterThanOrEqual(4);
  });

  it('Einlesen nur als Designer; keine HTML-Datei wird abgelehnt; Fassungen mit Wiederherstellen', async () => {
    const { designer, user } = await setup();
    expect((await user.importHtmlApp({ bytes: enc(TOOL) })).ok).toBe(false);
    const bad = await designer.importHtmlApp({ bytes: enc('nur Text') });
    expect(!bad.ok && bad.error.code).toBe('html.invalid');
    const r = unwrap(await designer.importHtmlApp({ bytes: enc(TOOL), fileName: 'tool.html' }));
    expect(r.name).toBe('Mein Tool');
    unwrap(await designer.updateHtmlApp(r.id, { bytes: enc(TOOL.replace('Mein Tool', 'Tool v2')), fileName: 'tool-v2.html' }));
    expect((await designer.htmlVersions(r.id)).map((v) => v.version)).toEqual([2, 1]);
    expect((await designer.openHtmlApp(r.id))!.html).toContain('Tool v2');
    unwrap(await designer.restoreHtmlVersion(r.id, 1));
    const open = (await designer.openHtmlApp(r.id))!;
    expect([open.version, open.html.includes('<title>Mein Tool</title>')]).toEqual([3, true]);
    const list = await user.listHtmlApps();
    expect(list.map((a) => [a.name, a.version, a.fileName])).toEqual([['Mein Tool', 3, 'tool.html']]);
    expect((await designer.htmlFile(r.id))!.fileName).toBe('tool.html');
    unwrap(await designer.renameHtmlApp(r.id, '  Planer  '));
    expect((await user.listHtmlApps())[0]!.name).toBe('Planer');
  });

  it('Zustand (Ersatz-localStorage): speichern, ändern, löschen, Grenze; Journal ohne Werte; im Backup enthalten', async () => {
    const { designer, user } = await setup();
    const { id } = unwrap(await designer.importHtmlApp({ bytes: enc(TOOL) }));
    unwrap(await user.saveHtmlState(id, { set: { a: '1', geheim: 'wert-123' }, remove: [] }));
    unwrap(await user.saveHtmlState(id, { set: { b: '2' }, remove: ['a'] }));
    expect((await user.openHtmlApp(id))!.state).toEqual({ geheim: 'wert-123', b: '2' });
    expect((await user.saveHtmlState(id, { set: { x: 5 } })).ok).toBe(false); // nur Texte
    expect((await user.saveHtmlState('htm_gibtesnicht0', { set: { a: '1' } })).ok).toBe(false);
    const big = 'x'.repeat(21 * 1024 * 1024);
    const q = await user.saveHtmlState(id, { set: { big } });
    expect(!q.ok && q.error.code).toBe('html.quota');
    expect((await user.openHtmlApp(id))!.state).toEqual({ geheim: 'wert-123', b: '2' }); // zurückgerollt
    const tx = await user.recentTransactions(20);
    expect(tx.some((t) => t.kinds.includes('html.state'))).toBe(true);
    // Backup → Wiederherstellen in anderen Arbeitsbereich: App und Zustand sind dabei
    const b = unwrap(await designer.createProtectedBackup());
    const other = await setup();
    const v = await other.designer.verifyBackup(b.bytes);
    unwrap(await other.designer.restoreVerified(v.sqlite!, v.blobs));
    expect((await other.user.openHtmlApp(id))!.state).toEqual({ geheim: 'wert-123', b: '2' });
    unwrap(await user.saveHtmlState(id, { set: {}, remove: [], clear: true }));
    expect((await user.openHtmlApp(id))!.state).toEqual({});
    unwrap(await designer.deleteHtmlApp(id));
    expect(await user.listHtmlApps()).toEqual([]);
  }, 30_000);
});

describe('HTML-Apps robuster laden (Stufe K2a)', () => {
  it('Einlesen mit Begleitdateien, Windows-1252 und Nachreichen fehlender Dateien als neue Fassung; nur als Designer', async () => {
    const { designer, user } = await setup();
    // Datei in Windows-1252 („Grüße“), verweist auf app.js und eine Bibliothek aus dem Netz
    const html = new Uint8Array([...enc('<!doctype html><meta charset="windows-1252"><title>Gr'), 0xfc, 0xdf, ...enc('e</title><script src="https://cdn.example.org/lib.js"></script><script src="js/app.js"></script>')]);
    const r = unwrap(await designer.importHtmlApp({ bytes: html, fileName: 'tool/index.html', files: [{ name: 'tool/js/app.js', bytes: enc('start()') }] }));
    expect(r.name).toBe('Grüße');
    expect(r.inlined).toEqual(['js/app.js']);
    expect(r.analysis.local).toEqual([]);
    expect(r.analysis.external).toEqual(['https://cdn.example.org/lib.js']);
    let open = (await user.openHtmlApp(r.id))!;
    expect(open.html).toContain('<meta charset="utf-8"><title>Grüße</title>');
    expect(open.html).toContain('<script>start()</script>');
    // Fehlende Bibliothek nachreichen: neue Fassung; unpassende Dateien ändern nichts
    expect(unwrap(await designer.addHtmlResources(r.id, [{ name: 'andere.js', bytes: enc('x') }]))).toEqual({ version: null, inlined: [], missing: ['https://cdn.example.org/lib.js'] });
    expect((await user.addHtmlResources(r.id, [{ name: 'lib.js', bytes: enc('window.LIB=1') }])).ok).toBe(false);
    const add = unwrap(await designer.addHtmlResources(r.id, [{ name: 'lib.js', bytes: enc('window.LIB=1') }]));
    expect(add).toEqual({ version: 2, inlined: ['https://cdn.example.org/lib.js'], missing: [] });
    open = (await user.openHtmlApp(r.id))!;
    expect([open.version, open.html.includes('<script>window.LIB=1</script>'), open.html.includes('Grüße')]).toEqual([2, true, true]);
    expect((await user.listHtmlApps())[0]!.analysis).toMatchObject({ external: [], local: [] });
  }, 30_000);
});
