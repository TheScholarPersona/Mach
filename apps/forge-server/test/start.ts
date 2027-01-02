/** Ein vollständiger Anwendungsserver im Test: eigener Datenordner, echte Anmeldung, echte HTTP-Aufrufe. */
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach } from 'vitest';
import { decodeMessage, encodeMessage } from '@forge/rpc';
import { Auth } from '../src/auth.ts';
import { Background, dueFrom } from '../src/background.ts';
import { DataFolder } from '../src/data.ts';
import { Gate } from '../src/gate.ts';
import { Notifier } from '../src/notifier.ts';
import { createAppServer } from '../src/server.ts';

const root = mkdtempSync(join(tmpdir(), 'cuong-server-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
export const HTML = '<!doctype html><html><head><script>1</script></head><body></body></html>';
export const PW = 'ein langes Passwort';
let n = 0;
export const newDir = () => join(root, String(n++));
/** Nach jedem Test geschlossen. */
export const open: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of open.splice(0)) await c();
});

export async function start(dir = newDir(), o: { now?: () => number; pushService?: string } = {}) {
  const now = o.now ?? Date.now;
  const data = new DataFolder(dir, { version: 'test', clock: { nowMs: now } });
  await data.open();
  const auth = new Auth(dir, now);
  const gate = new Gate();
  const notifier = new Notifier(dir, { contact: 'mailto:test@example.com', pushService: o.pushService ?? null, due: dueFrom(data, gate), now, testDelayMs: 0 });
  const background = new Background(data, gate, notifier, now);
  const server = createAppServer({ html: HTML, version: 'test', auth, data, gate, notifier });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await background.stop();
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
  return { dir, data, auth, notifier, background, base, post, setup, login, close };
}
