import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { HttpRequest, HttpResponse } from '@forge/ports';
import { ForgeService } from '../src/index.ts';
import { DEFAULT_NETWORK_ALLOW, ORIGIN_PATTERN, isAllowed, normalizeOrigin, responseRows, valueAt } from '../src/connections.ts';
import { DEFAULT_NETWORK_ALLOW as BUILD_DEFAULT, ORIGIN_PATTERN as BUILD_PATTERN, bootScript } from '../../../tools/build/forge-single-file.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c' };

describe('Netz-Freigaben (Stufe R1)', () => {
  it('Muster und Standard sind im Boot-Skript und im Dienst gleich; das Boot-Skript setzt sie nur außerhalb des Runners', () => {
    expect(BUILD_PATTERN).toBe(ORIGIN_PATTERN);
    expect(BUILD_DEFAULT).toEqual([...DEFAULT_NETWORK_ALLOW]);
    const boot = bootScript("default-src 'none'; connect-src 'none'");
    expect(boot).toContain('if(!r){var a=D;');
    expect(boot).toContain('P.test(a[i])');
  });

  it('Freigaben normalisieren und Adressen prüfen: Schema, Host und Port (auch „*“); alles andere abgelehnt', () => {
    expect(normalizeOrigin('API.Example.org/')).toBe('https://api.example.org');
    expect(normalizeOrigin('http://localhost:1880')).toBe('http://localhost:1880');
    for (const bad of ['ftp://x.org', 'https://x.org/pfad', "https://x.org; script-src 'unsafe-inline'", 'https://*.x.org', 'https://x', 'javascript:alert(1)']) expect(normalizeOrigin(bad)).toBeNull();
    const allow = ['https://api.example.org', 'http://localhost:*', 'http://127.0.0.1:8080'];
    expect(isAllowed('https://api.example.org/v1/items?x=1', allow)).toBe(true);
    expect(isAllowed('https://api.example.org:443/v1', allow)).toBe(true);
    expect(isAllowed('https://api.example.org:8443/v1', allow)).toBe(false);
    expect(isAllowed('http://api.example.org/v1', allow)).toBe(false);
    expect(isAllowed('https://evil.example.org.attacker.com/', allow)).toBe(false);
    expect(isAllowed('http://localhost:1880/flows', allow)).toBe(true);
    expect(isAllowed('http://127.0.0.1:9090/', allow)).toBe(false);
  });

  it('Eigenschaft: was das Muster zulässt, ist eine einzelne CSP-Quelle ohne Leerzeichen, Semikolon oder Anführungszeichen', () => {
    fc.assert(fc.property(fc.string({ maxLength: 60 }), (s) => {
      const n = normalizeOrigin(s);
      return n === null || !/[\s;'",]/.test(n);
    }));
  });
});

describe('Antworten in Zeilen (Stufe R1)', () => {
  it('Pfad zur Liste, einzelnes Objekt, Feldzuordnung mit verschachtelten Pfaden; nicht passende Pfade gemeldet', () => {
    const json = { data: { items: [{ plate: 'B-RA 1', vehicle: { make: 'VW' }, price: '100.50', tags: ['a'] }, 'kein Objekt'] } };
    expect(valueAt(json, 'data.items[0].vehicle.make')).toBe('VW');
    expect(unwrap(responseRows(json, { path: 'data.items', mapping: [{ field: 'kennzeichen', path: 'plate' }, { field: 'hersteller', path: 'vehicle.make' }, { field: 'modell', path: 'gibtsnicht' }] }))).toEqual([{ values: { kennzeichen: 'B-RA 1', hersteller: 'VW', modell: null } }]);
    expect(unwrap(responseRows({ plate: 'X', nested: { a: 1 } }, { path: '', mapping: [] }))).toEqual([{ values: { plate: 'X' } }]);
    const bad = responseRows(json, { path: 'data.nope', mapping: [] });
    expect(!bad.ok && bad.error.code).toBe('connection.path');
  });
});

describe('Verbindungen über den Dienst (Stufe R1)', () => {
  async function setup(responder: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>) {
    const calls: HttpRequest[] = [];
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000'), http: { request: async (r) => (calls.push(r), responder(r)) } });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'))));
    return { designer, user, calls };
  }
  const conn = (over: object = {}) => ({ name: 'Flotte', method: 'GET', url: 'http://localhost:1880/flotte', headers: [{ name: 'Authorization', value: 'Bearer t' }], path: 'items', target: { appId: APP, tableId: FZ }, mapping: [{ field: 'Kennzeichen', path: 'plate' }, { field: 'hersteller', path: 'make' }, { field: 'kaufpreis', path: 'price' }], mode: 'upsert', match: 'kennzeichen', ...over });
  const json = (body: unknown, status = 200): HttpResponse => ({ status, contentType: 'application/json', text: JSON.stringify(body) });

  it('Freigaben: Standard localhost, nur Designer, ungültige abgelehnt; Verbindung nur zu freigegebenen Adressen', async () => {
    const { designer, user } = await setup(() => json([]));
    expect(await designer.networkAllow()).toEqual(['http://localhost:*', 'http://127.0.0.1:*']);
    expect((await user.setNetworkAllow([])).ok).toBe(false);
    const bad = await designer.setNetworkAllow(['https://ok.example.org', "x; script-src 'unsafe-eval'"]);
    expect(!bad.ok && bad.error.code).toBe('network.invalid');
    const notAllowed = await designer.saveConnection(conn({ url: 'https://api.example.org/x' }));
    expect(!notAllowed.ok && notAllowed.error.code).toBe('connection.not_allowed');
    expect(unwrap(await designer.setNetworkAllow(['API.example.org', 'http://localhost:*', 'api.example.org']))).toEqual(['https://api.example.org', 'http://localhost:*']);
    expect((await designer.saveConnection(conn({ url: 'https://api.example.org/x' }))).ok).toBe(true);
    expect((await user.saveConnection(conn())).ok).toBe(false);
  }, 30_000);

  it('Probeabruf, Vorschau und Übernahme über den Importplan; Kopfzeilen werden gesendet; Fehler des Dienstes verständlich', async () => {
    let body: unknown = { items: [{ plate: 'B-RA 1', make: 'VW', price: '24999.90' }, { plate: 'B-RA 2', make: 'Kia', price: '1.234,50' }], meta: { list: [] } };
    let status = 200;
    const { designer, user, calls } = await setup(() => (status === 200 ? json(body) : { status, contentType: 'text/plain', text: 'Nicht erlaubt' }));
    const probe = unwrap(await designer.probeConnection(conn()));
    expect(probe).toMatchObject({ status: 200, count: 2, listPaths: ['items', 'meta.list'] });
    expect(probe.fields).toEqual(['plate', 'make', 'price']);
    const c = unwrap(await designer.saveConnection(conn()));
    expect(c.id).toMatch(/^con_/);
    const pre = unwrap(await user.runConnection(c.id, { dryRun: true }));
    expect([pre.executed, pre.fetched, pre.tables[0]!.create]).toEqual([false, 2, 2]);
    expect((await user.query(APP, { tableId: FZ })).total).toBe(0);
    const done = unwrap(await user.runConnection(c.id));
    expect(done.executed).toBe(true);
    expect((await user.query(APP, { tableId: FZ, orderBy: [{ fieldId: F.kz, dir: 'asc' }] })).records.map((r) => [r.values[F.kz], r.values[F.preis]])).toEqual([['B-RA 1', 2_499_990n], ['B-RA 2', 123_450n]]);
    expect(calls.at(-1)).toMatchObject({ method: 'GET', url: 'http://localhost:1880/flotte', headers: { Authorization: 'Bearer t' } });
    // Zweiter Abruf: geänderter Preis → 1 geändert, 1 unverändert
    body = { items: [{ plate: 'B-RA 1', make: 'VW', price: '20000' }, { plate: 'B-RA 2', make: 'Kia', price: '1234.50' }] };
    expect(unwrap(await user.runConnection(c.id, { dryRun: true })).tables[0]).toMatchObject({ update: 1, unchanged: 1, create: 0 });
    // Fehler: Status, kein JSON, Freigabe entzogen
    status = 403;
    const st = await user.runConnection(c.id);
    expect(!st.ok && st.error.code).toBe('connection.status');
    unwrap(await designer.setNetworkAllow([]));
    const gone = await user.runConnection(c.id);
    expect(!gone.ok && gone.error.code).toBe('connection.not_allowed');
  }, 30_000);
});

describe('Eigene REST-API über das Relay (Stufe R2)', () => {
  it('Einstellungen: Adresse freigegeben, Schlüssel nötig, Freigaben geprüft; ausgeschaltet kein Zugriff; eingeschaltet Lesen und Schreiben als „api:relay“', async () => {
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    unwrap(await designer.installApp(JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'))));
    expect(await designer.restApiSettings()).toEqual({ url: 'http://localhost:8787', token: '', enabled: false, grants: [] });
    const base = { url: 'http://localhost:8787', token: 'x'.repeat(24), enabled: true, grants: [{ appId: APP, tableId: FZ, mode: 'write' as const }] };
    expect((await user.setRestApiSettings(base)).ok).toBe(false);
    const far = await designer.setRestApiSettings({ ...base, url: 'https://relay.example.org' });
    expect(!far.ok && far.error.code).toBe('connection.not_allowed');
    const short = await designer.setRestApiSettings({ ...base, token: 'kurz' });
    expect(!short.ok && short.error.code).toBe('restapi.token');
    const off = await designer.apiBridge({ method: 'tables' });
    expect(!off.ok && off.error.code).toBe('bridge.not_granted');
    unwrap(await designer.setRestApiSettings(base));
    const created = unwrap(await designer.apiBridge({ method: 'create', table: 'fahrzeuge', values: { kennzeichen: 'B-AP 1', hersteller: 'Relay', kaufpreis: '19.99' } })) as { id: string; values: { kaufpreis: string } };
    expect(created.values.kaufpreis).toBe('19.99');
    expect(((await user.recordHistory(APP, FZ, created.id)).entries[0]!.actor)).toBe('api:relay');
    const list = unwrap(await designer.apiBridge({ method: 'list', table: 'fahrzeuge', options: { search: 'relay' } })) as { total: number };
    expect(list.total).toBe(1);
    const halter = await designer.apiBridge({ method: 'list', table: 'halter' });
    expect(!halter.ok && halter.error.code).toBe('bridge.not_granted');
  }, 30_000);
});
