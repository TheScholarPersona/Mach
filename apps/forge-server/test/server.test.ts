import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { decodeMessage, encodeMessage, SERVER_META } from '@forge/rpc';
import { Auth, SESSION_IDLE_MS } from '../src/auth.ts';
import { DataFolder } from '../src/data.ts';
import { Gate } from '../src/gate.ts';
import { createAppServer, markServerPage } from '../src/server.ts';
import { SERVER_META as BUILD_META } from '../../../tools/build/forge-single-file.ts';

const root = mkdtempSync(join(tmpdir(), 'cuong-server-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const template = JSON.parse(readFileSync(new URL('../../../schema/templates/lifeos.forgetemplate.json', import.meta.url), 'utf8')) as unknown;
const HTML = '<!doctype html><html><head><script>1</script></head><body></body></html>';
const PW = 'ein langes Passwort';
let n = 0;
const open: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of open.splice(0)) await c();
});

async function start(dir = join(root, String(n++))) {
  const data = new DataFolder(dir, { version: 'test' });
  await data.open();
  const auth = new Auth(dir);
  const server = createAppServer({ html: HTML, version: 'test', auth, data });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await data.close();
  };
  open.push(close);
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: 'POST', headers: { origin: base, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const device = async (r: Response) => {
    const cookie = r.headers.get('set-cookie')!.split(';')[0]!;
    let db = '';
    const raw = (method: string, args: unknown[], headers: Record<string, string> = {}) =>
      fetch(`${base}/_cuong/rpc`, { method: 'POST', headers: { origin: base, cookie, 'content-type': 'application/octet-stream', 'x-cuong-database': db, ...headers }, body: encodeMessage({ method, args }) });
    const call = async (method: string, ...args: unknown[]): Promise<any> => {
      const res = await raw(method, args);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const m = decodeMessage(new Uint8Array(await res.arrayBuffer())) as { ok: boolean; value: unknown; error: string };
      if (!m.ok) throw new Error(m.error);
      return m.value;
    };
    const init = async () => {
      const info = await call('init');
      db = info.database.id;
      return info;
    };
    await init();
    return { cookie, raw, call, init };
  };
  const setup = async () => device(await post('/_cuong/setup', { code: auth.setupCode, password: PW }));
  const login = async () => device(await post('/_cuong/login', { password: PW }));
  return { dir, data, auth, base, post, setup, login, close };
}

describe('Anmeldung', () => {
  it('Einrichtung nur mit Code, danach nicht erneut; ohne Anmeldung kein Zugriff', async () => {
    const s = await start();
    expect(await (await fetch(`${s.base}/_cuong/status`)).json()).toMatchObject({ needsSetup: true, loggedIn: false });
    expect((await s.post('/_cuong/setup', { code: 'FALSCH', password: PW })).status).toBe(403);
    expect(await (await s.post('/_cuong/setup', { code: s.auth.setupCode, password: 'kurz' })).json()).toMatchObject({ error: { code: 'auth.password_weak' } });
    await s.setup();
    expect(await (await s.post('/_cuong/setup', { code: s.auth.setupCode, password: PW })).json()).toMatchObject({ error: { code: 'auth.already_setup' } });
    const anonymous = await fetch(`${s.base}/_cuong/rpc`, { method: 'POST', headers: { origin: s.base, 'content-type': 'application/octet-stream' }, body: encodeMessage({ method: 'init', args: [] }) });
    expect(anonymous.status).toBe(401);
    expect(await (await fetch(`${s.base}/_cuong/status`)).json()).not.toHaveProperty('autoBackup');
  });

  it('speichert weder Passwort noch Sitzungsschlüssel im Klartext; Cookie ist HttpOnly und SameSite=Strict, über https Secure', async () => {
    const s = await start();
    const d = await s.setup();
    const files = readFileSync(join(s.dir, 'konto.json'), 'utf8') + readFileSync(join(s.dir, 'sitzungen.json'), 'utf8');
    expect(files).not.toContain(PW);
    expect(files).not.toContain(d.cookie.split('=')[1]);
    const r = await s.post('/_cuong/login', { password: PW }, { 'x-forwarded-proto': 'https' });
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Strict; Max-Age=\d+; Secure/);
  });

  it('sperrt nach fünf Fehlversuchen auch das richtige Passwort für eine Weile', async () => {
    const dir = join(root, String(n++));
    let t = 1_000_000;
    const data = new DataFolder(dir, { version: 'test' });
    await data.close();
    const a = new Auth(dir, () => t);
    expect((await a.setup(a.setupCode!, PW, 'x')).ok).toBe(true);
    for (let i = 0; i < 5; i++) expect(await a.login('falsch', 'x')).toMatchObject({ error: { code: 'auth.password_wrong' } });
    expect(await a.login(PW, 'x')).toMatchObject({ error: { code: 'auth.locked' } });
    expect((await a.login(PW, 'anderes Gerät')).ok).toBe(true);
    t += 31_000;
    const ok = await a.login(PW, 'x');
    expect(ok.ok && a.check(ok.value)).toBe(true);
    t += SESSION_IDLE_MS + 1;
    expect(ok.ok && a.check(ok.value)).toBe(false);
  }, 20_000);

  it('Passwort ändern meldet andere Geräte ab; Zurücksetzen erzeugt einen neuen Code', async () => {
    const s = await start();
    const a = await s.setup();
    const b = await s.login();
    expect((await s.post('/_cuong/password', { current: 'falsch', next: 'noch ein Passwort' }, { cookie: a.cookie })).status).toBe(403);
    expect((await s.post('/_cuong/password', { current: PW, next: 'noch ein Passwort' }, { cookie: a.cookie })).status).toBe(200);
    expect((await a.raw('listApps', [])).status).toBe(200);
    expect((await b.raw('listApps', [])).status).toBe(401);
    expect((await s.post('/_cuong/logout', {}, { cookie: a.cookie })).status).toBe(200);
    expect((await a.raw('listApps', [])).status).toBe(401);
    Auth.reset(s.dir);
    expect(new Auth(s.dir).needsSetup).toBe(true);
  }, 20_000);

  it('hinter einem https-Zugang (tailscale serve): Anmeldung geht, Cookie ist Secure, Sperre gilt je Gerät', async () => {
    const s = await start();
    await s.setup();
    const host = 'mac-mini.beispiel.ts.net:8443';
    const via = (path: string, body: unknown, from: string, origin = `https://${host}`) =>
      new Promise<{ status: number; cookie: string; code?: string }>((done, fail) => {
        const r = request(s.base + path, { method: 'POST', headers: { host, origin, 'content-type': 'application/json', 'x-forwarded-proto': 'https', 'x-forwarded-for': from } }, (res) => {
          let text = '';
          res.on('data', (c) => (text += c));
          res.on('end', () => done({ status: res.statusCode!, cookie: String(res.headers['set-cookie'] ?? ''), code: (JSON.parse(text) as { error?: { code: string } }).error?.code }));
        });
        r.on('error', fail);
        r.end(JSON.stringify(body));
      });
    const ok = await via('/_cuong/login', { password: PW }, '100.64.0.2');
    expect(ok.status).toBe(200);
    expect(ok.cookie).toContain('Secure');
    expect((await via('/_cuong/login', { password: PW }, '100.64.0.2', 'https://boese.example')).status).toBe(403);
    for (let i = 0; i < 5; i++) await via('/_cuong/login', { password: 'falsches Passwort' }, '100.64.0.3');
    expect((await via('/_cuong/login', { password: PW }, '100.64.0.3')).code).toBe('auth.locked');
    expect((await via('/_cuong/login', { password: PW }, '100.64.0.2')).status).toBe(200);
  }, 20_000);

  it('lehnt Anfragen fremder Seiten ab', async () => {
    const s = await start();
    const d = await s.setup();
    for (const origin of ['https://boese.example', 'null']) expect((await d.raw('listApps', [], { origin })).status).toBe(403);
    // ohne Origin (fetch in Node setzt keine, wenn sie fehlt)
    const none = await new Promise<number>((done) => {
      const r = request(`${s.base}/_cuong/rpc`, { method: 'POST', headers: { cookie: d.cookie } }, (res) => done(res.resume().statusCode!));
      r.end();
    });
    expect(none).toBe(403);
    expect((await d.raw('constructor', [])).status).toBe(404);
  });
});

describe('Gemeinsame Daten', () => {
  it('zwei Geräte arbeiten auf einer Datenbank; gleichzeitige Änderung wird als Konflikt abgelehnt; Neustart behält alles', async () => {
    const s = await start();
    const a = await s.setup();
    const b = await s.login();
    const { value } = await a.call('installTemplate', template, { withData: false });
    const def = await b.call('getDefinition', value.appId);
    const t = def.tables.find((x: { key: string }) => x.key === 'aufgaben');
    const title = t.fields.find((f: { key: string }) => f.key === 'titel').id;
    const r = await a.call('create', value.appId, t.id, { [title]: 'Gemeinsam' }, 'op-1');
    expect(r.ok).toBe(true);
    const rec = await b.call('getRecord', value.appId, t.id, r.record.id);
    expect(rec.values[title]).toBe('Gemeinsam');
    const both = await Promise.all([a, b].map((d, i) => d.call('update', value.appId, t.id, rec.id, { [title]: `Gerät ${i}` }, rec.version, `op-u${i}`)));
    expect(both.map((x) => x.ok).sort()).toEqual([false, true]);
    expect(both.find((x) => !x.ok).error.code).toBe('record.version_conflict');
    await s.close();
    const again = await start(s.dir);
    const c = await again.login(); // Passwort gilt weiter
    expect((await c.call('getRecord', value.appId, t.id, rec.id)).values[title]).toMatch(/^Gerät \d$/);
  }, 20_000);

  it('gleichzeitige Änderungen an Einstellungen gehen nicht verloren', async () => {
    const s = await start();
    const a = await s.setup();
    const b = await s.login();
    const { value } = await a.call('installTemplate', template, { withData: false });
    const def = await a.call('getDefinition', value.appId);
    const list = def.tables.slice(0, 6) as { id: string }[];
    await Promise.all(list.map((t, i) => (i % 2 ? a : b).call('toggleFavorite', { kind: 'table', appId: value.appId, tableId: t.id })));
    expect(await a.call('favorites')).toHaveLength(list.length);
  });

  it('Datenbank gewechselt: andere Geräte schreiben nicht in die falsche', async () => {
    const s = await start();
    const a = await s.setup();
    const b = await s.login();
    const created = await a.call('createDatabase', 'Firma');
    expect((await a.call('switchDatabase', created.value.id)).ok).toBe(true);
    expect((await b.raw('listApps', [])).status).toBe(409);
    expect((await b.init()).database.name).toBe('Firma');
    expect(await b.call('listApps')).toEqual([]);
  });

  it('beschädigte Datenbank: Wechsel scheitert, die bisherige bleibt in Betrieb', async () => {
    const s = await start();
    const a = await s.setup();
    const created = await a.call('createDatabase', 'Kaputt');
    writeFileSync(join(s.dir, `${created.value.id}.sqlite3`), 'x'.repeat(5000));
    expect(await a.call('switchDatabase', created.value.id)).toMatchObject({ ok: false, error: { code: 'database.open_failed' } });
    expect(await a.call('listApps')).toEqual([]);
  });

  it('Backup aus dem Browser wird als neue Datenbank übernommen (mit Dateien)', async () => {
    const s = await start();
    const a = await s.setup();
    const { value } = await a.call('installTemplate', template, { withData: true });
    const file = await a.call('putFile', new Uint8Array([1, 2, 3]), 'image/png', 'bild.png');
    const backup = await a.call('createBackup');
    const v = await a.call('verifyBackup', backup.value.bytes);
    expect(v.report.ok).toBe(true);
    const db = await a.call('openDatabaseFromBackup', v.token, 'Übernommen');
    await a.call('switchDatabase', db.value.id);
    await a.init();
    expect((await a.call('listApps')).map((x: { id: string }) => x.id)).toEqual([value.appId]);
    expect(file).toBeTruthy();
  });

  it('tägliches Backup: nur bei Änderungen, begrenzte Zahl, zählt nicht als eigenes Backup', async () => {
    const dir = join(root, String(n++));
    const data = new DataFolder(dir, { version: 'test', keepBackups: 2 });
    await data.open();
    open.push(() => data.close());
    await data.backupIfDue();
    expect(data.backup).toMatchObject({ error: null, lastAt: expect.any(String) });
    const files = () => readdirSync(join(dir, 'backups'));
    expect(files()).toHaveLength(1);
    await data.backupIfDue();
    expect(files()).toHaveLength(1);
    utimesSync(join(dir, 'forge-workspace.sqlite3'), 1, 1); // seit dem letzten Backup unverändert
    await data.backupIfDue(Date.now() + 2 * 86_400_000);
    expect(files()).toHaveLength(1);
    expect((await data.core.api.settings()).lastBackupAt).toBeNull();
    const v = await data.core.api.verifyBackup(new Uint8Array(readFileSync(join(dir, 'backups', files()[0]!))));
    expect(v.report.ok).toBe(true);
    // Geändert, nachdem das Backup begonnen hat (auch während es lief) → das nächste ist fällig; nur die neuesten zwei bleiben
    const begun = Date.parse(data.backup.lastAt!);
    for (const old of ['forge-workspace.2026-11-01-00-00-00', 'forge-workspace.2026-11-02-00-00-00', 'db-andere.2026-11-01-00-00-00']) writeFileSync(join(dir, 'backups', `${old}.forgebackup`), 'alt');
    utimesSync(join(dir, 'forge-workspace.sqlite3'), begun / 1000 + 1, begun / 1000 + 1);
    await new Promise((r) => setTimeout(r, 1_100)); // Dateiname in Sekunden
    await data.backupIfDue(Date.now() + 2 * 86_400_000);
    expect(files()).toHaveLength(3); // zwei dieser Datenbank, dazu unberührt das einer anderen
    expect(files()).toContain('db-andere.2026-11-01-00-00-00.forgebackup');
    expect(files().filter((f) => f.includes('2026-11'))).toHaveLength(1);
  });

  it('Datenordner mit fremden Dateien: bleibt unberührt, auch ein Unterordner „tmp“', async () => {
    const dir = join(root, String(n++));
    mkdirSync(join(dir, 'tmp'), { recursive: true });
    mkdirSync(join(dir, 'cuong-os-tmp'));
    writeFileSync(join(dir, 'tmp', 'wichtig.txt'), 'bleibt');
    writeFileSync(join(dir, 'cuong-os-tmp', 'notiz.txt'), 'bleibt');
    writeFileSync(join(dir, 'cuong-os-tmp', `${'ab'.repeat(8)}.sqlite3`), 'Rest eines Abbruchs');
    const s = await start(dir);
    const a = await s.setup();
    expect((await a.call('verifyBackup', (await a.call('createBackup')).value.bytes)).report.ok).toBe(true);
    expect(readFileSync(join(dir, 'tmp', 'wichtig.txt'), 'utf8')).toBe('bleibt');
    expect(readdirSync(join(dir, 'cuong-os-tmp'))).toEqual(['notiz.txt']);
  });
});

describe('Auslieferung und Reihenfolge', () => {
  it('kennzeichnet die Seite vor dem ersten Skript und verbietet fremdes Einbetten', async () => {
    expect(BUILD_META).toBe(SERVER_META);
    const s = await start();
    const r = await fetch(`${s.base}/`);
    const text = await r.text();
    expect(text).toBe(markServerPage(HTML));
    expect(text.indexOf(SERVER_META)).toBeLessThan(text.indexOf('<script>'));
    expect(r.headers.get('content-security-policy')).toBe("frame-ancestors 'self'");
    expect((await fetch(`${s.base}/`, { headers: { 'if-none-match': r.headers.get('etag')! } })).status).toBe(304);
    for (const p of ['/konto.json', '/../konto.json', '/backups', '/forge-workspace.sqlite3']) expect((await fetch(s.base + p)).status).toBe(404);
  });

  it('ein Wechsel wartet auf laufende Aufrufe und hält neue an', async () => {
    const g = new Gate();
    const log: string[] = [];
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const run = (m: string, name: string, ms: number) => g.run(m, async () => void (log.push(`+${name}`), await wait(ms), log.push(`-${name}`)));
    const a = run('query', 'a', 20);
    const x = run('switchDatabase', 'x', 10);
    const b = run('query', 'b', 1);
    await Promise.all([a, x, b]);
    expect(log).toEqual(['+a', '-a', '+x', '-x', '+b', '-b']);
  });
});
