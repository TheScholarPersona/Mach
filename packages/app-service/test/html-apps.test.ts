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

describe('Datenbrücke für HTML-Apps (Stufe K2b)', () => {
  const APP = 'app_4f8k2m9q1x';
  const FZ = 'tbl_8k2m4q7x1p';
  const HA = 'tbl_1z3x5c7v9b';
  async function withApp() {
    const s = await setup();
    const def = JSON.parse((await import('node:fs')).readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    unwrap(await s.designer.installApp(def));
    const { id } = unwrap(await s.designer.importHtmlApp({ bytes: enc('<!doctype html><title>Flotte</title><p>x</p>') }));
    return { ...s, id };
  }

  it('Freigaben: nur Designer, nur vorhandene Tabellen, ohne Doppel; im Journal; ohne Freigabe kein Zugriff', async () => {
    const { designer, user, id } = await withApp();
    expect((await designer.htmlBridge(id, { method: 'list', table: 'fahrzeuge' })).ok).toBe(false);
    const none = await designer.htmlBridge(id, { method: 'list', table: 'fahrzeuge' });
    expect(!none.ok && none.error.code).toBe('bridge.not_granted');
    expect((await user.setHtmlGrants(id, [{ appId: APP, tableId: FZ, mode: 'read' }])).ok).toBe(false);
    const missing = await designer.setHtmlGrants(id, [{ appId: APP, tableId: 'tbl_gibtsnicht', mode: 'read' }]);
    expect(!missing.ok && missing.error.code).toBe('bridge.table_missing');
    expect((await designer.setHtmlGrants(id, [{ appId: APP, tableId: FZ, mode: 'read' }, { appId: APP, tableId: FZ, mode: 'write' }])).ok).toBe(false);
    unwrap(await designer.setHtmlGrants(id, [{ appId: APP, tableId: FZ, mode: 'write' }, { appId: APP, tableId: HA, mode: 'read' }]));
    expect((await user.listHtmlApps())[0]!.grants).toEqual([{ appId: APP, tableId: FZ, mode: 'write' }, { appId: APP, tableId: HA, mode: 'read' }]);
    const tables = unwrap(await designer.htmlBridge(id, { method: 'tables' })) as { key: string; mode: string; fields: { key: string; choices?: string[]; readOnly: boolean }[] }[];
    expect(tables.map((t) => [t.key, t.mode])).toEqual([['fahrzeuge', 'write'], ['halter', 'read']]);
    expect(tables[0]!.fields.find((f) => f.key === 'kraftstoff')!.choices).toEqual(['Benzin', 'Diesel', 'Elektro', 'Hybrid']);
    expect(tables[0]!.fields.find((f) => f.key === 'preis_pro_km')!.readOnly).toBe(true);
    // Nur Lesen: Schreiben wird abgelehnt
    const ro = await designer.htmlBridge(id, { method: 'create', table: 'Halter', values: { name: 'X' } });
    expect(!ro.ok && ro.error.code).toBe('bridge.read_only');
  }, 30_000);

  it('Lesen und Schreiben über Commands: Auswahl per Bezeichnung, Beträge exakt als Text, Filter, Konflikt, Journal mit Akteur der HTML-App', async () => {
    const { designer, user, id } = await withApp();
    unwrap(await designer.setHtmlGrants(id, [{ appId: APP, tableId: FZ, mode: 'write' }]));
    const call = (c: unknown) => designer.htmlBridge(id, c);
    const a = unwrap(await call({ method: 'create', table: 'fahrzeuge', values: { kennzeichen: 'B-HT 1', Hersteller: 'VW', kaufpreis: '12345.67', kraftstoff: 'diesel', kilometerstand: 1000, kaufdatum: '2026-05-04', aktiv: true } })) as { id: string; version: number; values: Record<string, unknown> };
    expect(a.values).toMatchObject({ kennzeichen: 'B-HT 1', hersteller: 'VW', kaufpreis: '12345.67', kraftstoff: 'Diesel', kilometerstand: 1000, kaufdatum: '2026-05-04', aktiv: true, preis_pro_km: '12.35' });
    // Zahl als Betrag: über den Text, nie Gleitkomma; deutsche Schreibweise geht auch
    const b = unwrap(await call({ method: 'create', table: 'Fahrzeuge', values: { kennzeichen: 'B-HT 2', hersteller: 'Opel', kaufpreis: '9.999,50' } })) as { id: string; values: Record<string, unknown> };
    expect(b.values.kaufpreis).toBe('9999.50');
    expect(unwrap(await call({ method: 'create', table: 'fahrzeuge', values: { kennzeichen: 'B-HT 3', hersteller: 'Kia', kaufpreis: 19.9 } })) as { values: Record<string, unknown> }).toMatchObject({ values: { kaufpreis: '19.90' } });
    // Fehler: unbekanntes Feld, falsche Auswahl, Pflichtfeld, berechnetes Feld
    const bad = async (values: Record<string, unknown>) => {
      const r = await call({ method: 'create', table: 'fahrzeuge', values });
      return r.ok ? 'ok' : r.error.code;
    };
    expect(await bad({ kennzeichen: 'X', hersteller: 'Y', farbe: 'rot' })).toBe('bridge.field');
    expect(await bad({ kennzeichen: 'X', hersteller: 'Y', kraftstoff: 'Wasserstoff' })).toBe('bridge.choice');
    expect(await bad({ kennzeichen: 'X' })).toBe('record.invalid');
    expect(await bad({ kennzeichen: 'X', hersteller: 'Y', preis_pro_km: '1' })).toBe('record.field_readonly');
    // Liste mit Filter und Suche
    const list = unwrap(await call({ method: 'list', table: 'fahrzeuge', options: { filter: { kraftstoff: 'Diesel' } } })) as { total: number; records: { values: { kennzeichen: string } }[] };
    expect([list.total, list.records[0]!.values.kennzeichen]).toEqual([1, 'B-HT 1']);
    expect((unwrap(await call({ method: 'list', table: 'fahrzeuge', options: { search: 'opel' } })) as { total: number }).total).toBe(1);
    // Ändern mit Konfliktprüfung
    const upd = unwrap(await call({ method: 'update', table: 'fahrzeuge', id: a.id, values: { kilometerstand: 2000 }, options: { version: a.version } })) as { version: number; values: { kilometerstand: number } };
    expect([upd.version, upd.values.kilometerstand]).toEqual([2, 2000]);
    const conflict = await call({ method: 'update', table: 'fahrzeuge', id: a.id, values: { kilometerstand: 3000 }, options: { version: 1 } });
    expect(!conflict.ok && conflict.error.code).toBe('record.version_conflict');
    // Löschen → Papierkorb; get liefert null
    expect(unwrap(await call({ method: 'remove', table: 'fahrzeuge', id: b.id }))).toBe(true);
    expect(unwrap(await call({ method: 'get', table: 'fahrzeuge', id: b.id }))).toBeNull();
    // Journal: Akteur ist die HTML-App; Rückgängig wie bei jeder Änderung
    const hist = await user.recordHistory(APP, FZ, a.id);
    expect(hist.entries.map((e) => e.actor)).toEqual([`html:${id}`, `html:${id}`]);
    const last = (await user.recentTransactions(1))[0]!;
    unwrap(await user.undo(last.txId));
    expect(unwrap(await call({ method: 'get', table: 'fahrzeuge', id: b.id })) as { values: { kennzeichen: string } }).toMatchObject({ values: { kennzeichen: 'B-HT 2' } });
    // Ungültige Aufrufe
    for (const c of [null, { method: 'drop', table: 'x' }, { method: 'get', table: 'fahrzeuge' }, { method: 'list', table: 'fahrzeuge', options: { limit: -1 } }, { method: 'create', table: 'fahrzeuge', values: [1] }]) {
      const r = await call(c);
      expect(!r.ok && r.error.code).toBe('bridge.invalid');
    }
  }, 30_000);
});
