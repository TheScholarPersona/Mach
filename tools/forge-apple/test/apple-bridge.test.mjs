import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkItem, createAppleBridge, demoStore, EventKitStore, explain, JXA_SCRIPT, loadOrCreateToken, MemoryStore, report, TOKEN_FILE } from '../apple-bridge.mjs';

const TOKEN = 'test-schluessel-0123456789';
const open = [];
afterEach(async () => {
  for (const s of open.splice(0)) await new Promise((r) => s.close(r));
});
async function start(store = new MemoryStore()) {
  const server = createAppleBridge({ token: TOKEN, store });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  open.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body, token = TOKEN) => {
    const res = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, headers: res.headers, json: await res.json() };
  };
  return { base, call, store };
}

describe('Apple-Brücke: Zugang', () => {
  it('gibt ohne oder mit falschem Schlüssel keine Daten heraus', async () => {
    const { call } = await start();
    expect((await call('/apple/v1/lists', undefined, '')).status).toBe(401);
    expect((await call('/apple/v1/lists', undefined, 'falsch-aber-lang-genug-00')).status).toBe(401);
    expect((await call('/apple/v1/items', { kind: 'event' }, 'falsch-aber-lang-genug-00')).status).toBe(401);
    const st = await call('/_status', undefined, '');
    expect(st.json).toEqual({ server: 'cuong-os-apple', version: 1, mode: 'demo' });
  });

  it('beantwortet die Vorabfrage des Browsers (CORS, lokales Netz)', async () => {
    const { base } = await start();
    const r = await fetch(`${base}/apple/v1/apply`, { method: 'OPTIONS' });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-headers')).toContain('authorization');
    expect(r.headers.get('access-control-allow-private-network')).toBe('true');
  });

  it('verlangt einen ausreichend langen Schlüssel und legt ihn nur für den Besitzer lesbar ab', async () => {
    expect(() => createAppleBridge({ token: 'kurz', store: new MemoryStore() })).toThrow(/16 Zeichen/);
    const dir = await mkdtemp(join(tmpdir(), 'forge-apple-'));
    const a = await loadOrCreateToken(dir, {});
    expect(a.source).toBe('new');
    expect((await stat(join(dir, TOKEN_FILE))).mode & 0o777).toBe(0o600);
    expect((await readFile(join(dir, TOKEN_FILE), 'utf8')).trim()).toBe(a.token);
    expect(await loadOrCreateToken(dir, {})).toEqual({ token: a.token, source: 'file' });
    expect((await loadOrCreateToken(dir, { FORGE_APPLE_TOKEN: TOKEN })).source).toBe('env');
  });
});

describe('Apple-Brücke: Einträge', () => {
  it('liefert Listen und Einträge im Zeitfenster und schlägt einzelne nach', async () => {
    const store = new MemoryStore();
    store.put('event', 'cal-privat', { title: 'Nah', start: '2026-12-30', end: '2026-12-30' }, 'a');
    store.put('event', 'cal-privat', { title: 'Fern', start: '2029-01-01', end: '2029-01-01' }, 'b');
    const { call } = await start(store);
    expect((await call('/apple/v1/lists')).json.event).toHaveLength(3);
    const items = (await call('/apple/v1/items', { kind: 'event', listId: 'cal-privat', from: '2026-12-01', to: '2027-12-01' })).json;
    expect(items.items.map((i) => i.title)).toEqual(['Nah']);
    expect((await call('/apple/v1/lookup', { kind: 'event', ids: ['b', 'weg'] })).json.items.map((i) => i.id)).toEqual(['b']);
  });

  it('legt an, ändert, löscht und meldet Fehler je Änderung', async () => {
    const { call, store } = await start();
    const ops = [{ op: 'create', item: { title: 'Neu', allDay: false, start: '2026-12-30T09:00:00.000Z', end: '2026-12-30T10:00:00.000Z' } }];
    const c = (await call('/apple/v1/apply', { kind: 'event', listId: 'cal-privat', ops })).json.results[0];
    expect(c).toMatchObject({ ok: true, item: { title: 'Neu', listId: 'cal-privat' } });
    const u = (await call('/apple/v1/apply', { kind: 'event', listId: 'cal-privat', ops: [{ op: 'update', id: c.item.id, item: { title: 'Anders' } }, { op: 'update', id: 'weg', item: { title: 'x' } }, { op: 'delete', id: 'weg' }] })).json.results;
    expect(u.map((r) => r.ok)).toEqual([true, false, true]);
    expect(store.get(c.item.id).title).toBe('Anders');
    const ro = (await call('/apple/v1/apply', { kind: 'event', listId: 'cal-feiertage', ops })).json.results[0];
    expect(ro.ok).toBe(false);
  });

  it('rührt Serien und Termine mit Teilnehmern nicht an', async () => {
    const store = new MemoryStore();
    store.put('event', 'cal-privat', { title: 'Mit Gästen', start: '2026-12-30', end: '2026-12-30', locked: true }, 'g');
    const { call } = await start(store);
    const r = (await call('/apple/v1/apply', { kind: 'event', listId: 'cal-privat', ops: [{ op: 'delete', id: 'g' }, { op: 'update', id: 'g', item: { title: 'x' } }] })).json.results;
    expect(r).toEqual([{ ok: false, error: 'item_locked' }, { ok: false, error: 'item_locked' }]);
    expect(store.get('g').title).toBe('Mit Gästen');
  });

  it('weist ungültige Anfragen ab, ohne etwas zu schreiben', async () => {
    const { call, store } = await start();
    const bad = [
      ['/apple/v1/items', { kind: 'foto', listId: 'x', from: '2026-01-01', to: '2026-02-01' }],
      ['/apple/v1/items', { kind: 'event', listId: 'cal-privat', from: '2026-02-01', to: '2026-01-01' }],
      ['/apple/v1/lookup', { kind: 'event', ids: 'a' }],
      ['/apple/v1/apply', { kind: 'event', listId: 'cal-privat', ops: [] }],
      ['/apple/v1/apply', { kind: 'event', listId: 'cal-privat', ops: [{ op: 'create', item: { title: 'Gut', allDay: true, start: '2026-01-01', end: '2026-01-01' } }, { op: 'create', item: { title: 'Ohne Beginn' } }] }],
    ];
    for (const [path, body] of bad) expect((await call(path, body)).status, JSON.stringify(body)).toBe(400);
    expect(store.all('event', 'cal-privat')).toEqual([]);
    expect((await call('/apple/v1/items', { kind: 'event', listId: 'gibt-es-nicht', from: '2026-01-01', to: '2026-02-01' })).status).toBe(404);
  });

  it('prüft Werte je Art', () => {
    expect(checkItem('event', { title: 'T', allDay: true, start: '2026-01-02', end: '2026-01-01' }, true).error).toBeTruthy();
    expect(checkItem('reminder', { start: null }, false).item).toEqual({ start: null, allDay: false });
    expect(checkItem('reminder', { priority: 3 }, false).error).toBeTruthy();
    expect(checkItem('reminder', { title: 'T', done: 'ja' }, true).error).toBeTruthy();
    expect(checkItem('event', { title: 'T', start: '2026-02-30', end: '2026-03-01', allDay: true }, true).error).toBeTruthy();
  });
});

describe('Apple-Brücke: Zugriff und macOS', () => {
  it('meldet fehlende Erlaubnis als Fehler, nie als leere Liste', async () => {
    const store = new MemoryStore();
    store.access.event = 'denied';
    const { call } = await start(store);
    const r = await call('/apple/v1/items', { kind: 'event', listId: 'cal-privat', from: '2026-01-01', to: '2026-02-01' });
    expect(r.status).toBe(403);
    expect(r.json.error).toMatchObject({ code: 'access' });
    expect(r.json.error.message).toContain('Datenschutz');
    const lines = [];
    expect(await report(store, (t) => lines.push(t))).toBe(false);
    expect(lines[0]).toBe('Kalender: Zugriff nicht erlaubt');
  });

  it('ruft das Skript mit Daten über die Standardeingabe auf und übersetzt Antworten', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'forge-osa-'));
    const fake = join(dir, 'fake.mjs');
    await writeFile(fake, "let t='';process.stdin.on('data',c=>t+=c).on('end',()=>{const r=JSON.parse(t);process.stdout.write(JSON.stringify(r.action==='lookup'?{ok:false,error:'access:denied'}:{ok:true,value:{items:[],echo:r.args}}))})");
    const s = new EventKitStore({ command: process.execPath, args: [fake] });
    expect(await s.items({ kind: 'event', listId: 'a"; rm -rf', from: '2026-01-01', to: '2026-02-01' })).toMatchObject({ echo: { listId: 'a"; rm -rf', limit: 5000 } });
    await expect(s.lookup({ kind: 'event', ids: ['x'] })).rejects.toMatchObject({ bridge: { status: 403, code: 'access' } });
    // Nach einem Fehler arbeitet die Warteschlange weiter
    expect(await s.lists()).toMatchObject({ items: [] });
    await expect(new EventKitStore({ command: join(dir, 'fehlt') }).lists()).rejects.toMatchObject({ bridge: { message: expect.stringContaining('nur auf einem Mac') } });
  });

  it('Skript ist gültiges JavaScript ohne eingesetzte Daten; Fehlertexte sind verständlich', () => {
    expect(JXA_SCRIPT).not.toMatch(/\$\{/);
    expect(JXA_SCRIPT).toContain("ObjC.import('EventKit')");
    expect(explain('list_missing').status).toBe(404);
    expect(explain('access:write-only').message).toContain('nur das Hinzufügen');
  });

  it('Beispieldaten enthalten Termine und Erinnerungen', async () => {
    const s = demoStore();
    expect(s.all('event', 'cal-privat').length).toBeGreaterThan(0);
    expect(s.all('reminder', 'rem-allgemein').length).toBeGreaterThan(0);
  });
});

describe('Apple-Brücke: Kontakte', () => {
  it('prüft Kontakte vor dem Schreiben und bildet den Anzeigenamen', async () => {
    const { call } = await start();
    const bad = async (item, op = 'create') => (await call('/apple/v1/apply', { kind: 'contact', listId: 'con-icloud', ops: [{ op, id: 'x', item }] })).json.error;
    expect(await bad({ phone: '1' })).toMatchObject({ code: 'op_invalid', message: expect.stringContaining('Name fehlt') });
    expect(await bad({ given: 'A', birthday: '1988-02-30' })).toMatchObject({ message: expect.stringContaining('birthday') });
    expect(await bad({ given: 5 })).toMatchObject({ message: expect.stringContaining('given') });
    const r = await call('/apple/v1/apply', { kind: 'contact', listId: 'con-icloud', ops: [{ op: 'create', item: { given: 'Mara', family: 'Beispiel', fremd: 'x' } }] });
    expect(r.json.results[0].item).toMatchObject({ title: 'Mara Beispiel', modified: '' });
    expect(r.json.results[0].item.fremd).toBeUndefined();
    expect((await call('/apple/v1/lists')).json).toMatchObject({ access: { contact: 'full' }, contact: [{ title: 'iCloud' }] });
  });
});
