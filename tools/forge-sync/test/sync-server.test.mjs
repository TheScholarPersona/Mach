// Tests des Sync-Servers (ADR-0082): Protokoll nur anhängen, idempotent, Abruf ab Position, Dateien mit Hash-Prüfung, Neustart.
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, appendFileSync, statSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSyncServer, loadOrCreateToken, TOKEN_FILE } from '../sync-server.mjs';

const TOKEN = 'sync-test-token-0123456789';
const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' };
const servers = [];
const dirs = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function dir() {
  const d = mkdtempSync(join(tmpdir(), 'cuong-sync-'));
  dirs.push(d);
  return d;
}
async function start(dataDir = dir()) {
  const server = createSyncServer({ token: TOKEN, dataDir });
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, dataDir };
}
let n = 0;
const op = (extra = {}) => ({
  opId: `0190a000-0000-7000-8000-${String(++n).padStart(12, '0')}`,
  hlc: `17650000000${String(n).padStart(2, '0')}-0000-dev_abcdefghij`,
  deviceId: 'dev_abcdefghij',
  actor: 'user:local',
  txId: 'tx',
  kind: 'record.insert',
  appId: 'app_x',
  tableId: 'tbl_x',
  recordId: 'r',
  payload: { values: {} },
  ...extra,
});
const post = (url, body) => fetch(url, { method: 'POST', headers: auth, body: JSON.stringify(body) });

describe('CUONG-OS-Sync-Server', () => {
  it('ohne Schlüssel 401, Status ohne Schlüssel, CORS-Vorabfrage, ungültiger Raum 400', async () => {
    const { base } = await start();
    expect((await fetch(`${base}/sync/v1/familie/pull`)).status).toBe(401);
    expect((await fetch(`${base}/sync/v1/familie/pull`, { headers: { authorization: 'Bearer falsch' } })).status).toBe(401);
    const st = await (await fetch(`${base}/_status`)).json();
    expect(st).toMatchObject({ server: 'cuong-os-sync', version: 1 });
    const pre = await fetch(`${base}/sync/v1/familie/push`, { method: 'OPTIONS' });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-headers')).toContain('authorization');
    expect((await fetch(`${base}/sync/v1/Familie!/pull`, { headers: auth })).status).toBe(400);
  });

  it('Push ist idempotent über die op_id; Pull liefert ab Position mit lückenloser Folge; Räume sind getrennt', async () => {
    const { base } = await start();
    const a = op();
    const b = op();
    expect(await (await post(`${base}/sync/v1/familie/push`, { ops: [a, b] })).json()).toEqual({ accepted: 2, duplicates: 0, head: 2 });
    expect(await (await post(`${base}/sync/v1/familie/push`, { ops: [b, op(), b] })).json()).toEqual({ accepted: 1, duplicates: 2, head: 3 });
    const all = await (await fetch(`${base}/sync/v1/familie/pull?since=0`, { headers: auth })).json();
    expect(all.ops.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(all.ops[0].op).toEqual(a);
    const page = await (await fetch(`${base}/sync/v1/familie/pull?since=1&limit=1`, { headers: auth })).json();
    expect(page).toMatchObject({ head: 3, more: true });
    expect(page.ops.map((e) => e.seq)).toEqual([2]);
    const other = await (await fetch(`${base}/sync/v1/arbeit/pull`, { headers: auth })).json();
    expect(other).toEqual({ ops: [], head: 0, more: false });
  });

  it('ungültige Operationen werden abgelehnt', async () => {
    const { base } = await start();
    expect((await post(`${base}/sync/v1/familie/push`, { ops: [{ opId: 'x' }] })).status).toBe(400);
    expect((await post(`${base}/sync/v1/familie/push`, { nope: 1 })).status).toBe(400);
    const bad = await fetch(`${base}/sync/v1/familie/push`, { method: 'POST', headers: auth, body: '{kaputt' });
    expect(bad.status).toBe(400);
  });

  it('Dateien: fehlende melden, hochladen mit Hash-Prüfung, abrufen', async () => {
    const { base } = await start();
    const bytes = Buffer.from('Hallo Sync');
    const sha = createHash('sha256').update(bytes).digest('hex');
    expect(await (await post(`${base}/sync/v1/familie/blobs/missing`, { shas: [sha, 'nicht-hex'] })).json()).toEqual({ missing: [sha] });
    expect((await post(`${base}/sync/v1/familie/blobs/${sha}`, { mime: 'text/plain', base64: Buffer.from('anders').toString('base64') })).status).toBe(400);
    expect((await post(`${base}/sync/v1/familie/blobs/${sha}`, { mime: 'text/plain', base64: bytes.toString('base64') })).status).toBe(200);
    expect(await (await post(`${base}/sync/v1/familie/blobs/missing`, { shas: [sha] })).json()).toEqual({ missing: [] });
    expect(await (await fetch(`${base}/sync/v1/familie/blobs/${sha}`, { headers: auth })).json()).toEqual({ mime: 'text/plain', base64: bytes.toString('base64') });
    expect((await fetch(`${base}/sync/v1/familie/blobs/${'0'.repeat(64)}`, { headers: auth })).status).toBe(404);
  });

  it('nach einem Neustart ist das Protokoll da; eine abgebrochene letzte Zeile wird übersprungen', async () => {
    const first = await start();
    const a = op();
    await post(`${first.base}/sync/v1/familie/push`, { ops: [a] });
    appendFileSync(join(first.dataDir, 'spaces', 'familie', 'ops.jsonl'), '{"seq":2,"op":{"opId"');
    const second = await start(first.dataDir);
    const all = await (await fetch(`${second.base}/sync/v1/familie/pull`, { headers: auth })).json();
    expect(all.ops.map((e) => e.op.opId)).toEqual([a.opId]);
    expect(await (await post(`${second.base}/sync/v1/familie/push`, { ops: [a, op()] })).json()).toMatchObject({ accepted: 1, duplicates: 1, head: 2 });
    second.server?.close();
    const third = await start(first.dataDir);
    const again = await (await fetch(`${third.base}/sync/v1/familie/pull`, { headers: auth })).json();
    expect(again.ops.map((e) => e.seq)).toEqual([1, 2]);
  });

  it('Zugangsschlüssel: aus der Umgebung, sonst dauerhaft im Datenordner (nur für den Besitzer lesbar)', async () => {
    const d = dir();
    expect(await loadOrCreateToken(d, { FORGE_SYNC_TOKEN: 'aus-der-umgebung-123456' })).toEqual({ token: 'aus-der-umgebung-123456', source: 'env' });
    const first = await loadOrCreateToken(d, {});
    expect(first.source).toBe('new');
    expect(first.token.length).toBeGreaterThanOrEqual(32);
    expect(readFileSync(join(d, TOKEN_FILE), 'utf8').trim()).toBe(first.token);
    if (process.platform !== 'win32') expect(statSync(join(d, TOKEN_FILE)).mode & 0o077).toBe(0);
    expect(await loadOrCreateToken(d, {})).toEqual({ token: first.token, source: 'file' });
  });
});
