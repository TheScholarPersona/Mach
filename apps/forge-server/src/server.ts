/**
 * HTTP-Teil des Anwendungsservers (ADR-0113): liefert `cuong-os.html` aus, meldet Geräte an und reicht RPC-Aufrufe an den
 * gemeinsamen Kern weiter. Kein CORS: Nur die Seite von dieser Adresse darf zugreifen.
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { gzip, gzipSync } from 'node:zlib';
import type { Result } from '@forge/foundation';
import { decodeMessage, encodeMessage, SERVER_META, SERVER_PATHS, type ServerStatus } from '@forge/rpc';
import type { Auth } from './auth.ts';
import type { DataFolder } from './data.ts';
import { Gate } from './gate.ts';

const COOKIE = 'cuong_os_session';
/** Größte Nachricht, z. B. ein hochgeladenes Backup. */
const MAX_RPC_BYTES = 600 * 1024 * 1024;
const MAX_JSON_BYTES = 16 * 1024;
const COOKIE_MAX_AGE = 180 * 24 * 3600;
const gz = promisify(gzip);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Kennzeichen vor dem Boot-Skript einsetzen; die Hashes der Skripte (CSP) bleiben gültig, weil kein Skript geändert wird. */
export function markServerPage(html: string): string {
  const at = html.indexOf('<head>');
  if (at < 0) throw new Error('cuong-os.html hat keinen <head>');
  return `${html.slice(0, at + 6)}\n<meta name="${SERVER_META}" content="1">${html.slice(at + 6)}`;
}

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  if (Number(req.headers['content-length'] ?? 0) > max) throw new HttpError(413, 'Nachricht ist zu groß');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > max) throw new HttpError(413, 'Nachricht ist zu groß');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

const cookie = (req: IncomingMessage): string | null => {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, v] = part.trim().split('=');
    if (k === COOKIE && v) return v;
  }
  return null;
};
const loopback = (a: string) => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
/** Absender für die Sperre nach Fehlversuchen; hinter einem lokalen Proxy (z. B. Tailscale) der von ihm angehängte Eintrag. */
const sender = (req: IncomingMessage): string => {
  const direct = req.socket.remoteAddress ?? '';
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim();
  return loopback(direct) && forwarded ? forwarded.slice(0, 64) : direct;
};
const https = (req: IncomingMessage) => String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim() === 'https';
const sessionCookie = (req: IncomingMessage, token: string | null) => `${COOKIE}=${token ?? ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? COOKIE_MAX_AGE : 0}${https(req) ? '; Secure' : ''}`;

/** Nur Anfragen der eigenen Seite: Browser senden bei POST immer `Origin`; sie muss zur aufgerufenen Adresse passen. */
function requireSameOrigin(req: IncomingMessage): void {
  let host = '';
  try {
    host = new URL(String(req.headers.origin)).host;
  } catch {
    /* fehlt oder „null“ (Sandbox) */
  }
  if (!host || host !== req.headers.host) throw new HttpError(403, 'Anfrage kommt nicht von dieser Adresse');
}

const statusOf = (r: Result<unknown>) => (r.ok ? 200 : r.error.code === 'auth.locked' || r.error.code === 'auth.busy' ? 429 : 403);

export interface ServerOptions {
  html: string;
  version: string;
  auth: Auth;
  data: DataFolder;
}

export function createAppServer({ html, version, auth, data }: ServerOptions): Server {
  const page = Buffer.from(markServerPage(html));
  const pageGz = gzipSync(page);
  const etag = `"${createHash('sha256').update(page).digest('hex').slice(0, 32)}"`;
  const gate = new Gate();
  const api = data.core.api as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;

  const json = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
    void res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers }).end(JSON.stringify(body));

  const readJson = async (req: IncomingMessage): Promise<Record<string, unknown>> => {
    if (!String(req.headers['content-type']).startsWith('application/json')) throw new HttpError(415, 'JSON erwartet');
    let v: unknown;
    try {
      v = JSON.parse((await readBody(req, MAX_JSON_BYTES)).toString('utf8'));
    } catch (e) {
      if (e instanceof HttpError) throw e;
    }
    if (!v || typeof v !== 'object') throw new HttpError(400, 'Kein gültiges JSON');
    return v as Record<string, unknown>;
  };

  async function rpc(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.headers['content-type'] !== 'application/octet-stream') throw new HttpError(415, 'Binärnachricht erwartet');
    let call: { method: string; args: unknown[] };
    try {
      const m = decodeMessage(await readBody(req, MAX_RPC_BYTES)) as { method?: unknown; args?: unknown };
      if (typeof m?.method !== 'string' || !Array.isArray(m.args)) throw new Error('Aufruf ist unvollständig');
      call = { method: m.method, args: m.args };
    } catch (e) {
      throw e instanceof HttpError ? e : new HttpError(400, `Nachricht nicht lesbar: ${(e as Error).message}`);
    }
    if (call.method !== 'init' && !Object.hasOwn(api, call.method)) throw new HttpError(404, 'Unbekannter Aufruf');
    let out: unknown;
    try {
      out = await gate.run(call.method, async () => {
        const info = await data.core.open();
        if (call.method === 'init') return { ok: true, value: info };
        // Hat ein anderes Gerät die Datenbank gewechselt, darf diese Seite nicht in die falsche schreiben
        if (req.headers['x-cuong-database'] !== info.database.id) throw new HttpError(409, 'Die geöffnete Datenbank wurde gewechselt');
        return { ok: true, value: await api[call.method]!(...call.args) };
      });
    } catch (e) {
      if (e instanceof HttpError) throw e;
      out = { ok: false, error: String((e as Error)?.message ?? e) };
    }
    const body = encodeMessage(out);
    const headers = { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' };
    if (body.byteLength > 2048 && body.byteLength < 8 * 1024 * 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding']))) {
      res.writeHead(200, { ...headers, 'content-encoding': 'gzip' }).end(await gz(body, { level: 1 }));
    } else res.writeHead(200, headers).end(body);
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '/').split('?')[0]!;
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    if (req.method === 'GET' || req.method === 'HEAD') {
      if (path === '/' || path === '/cuong-os.html') {
        // Die Seite enthält keine Daten und braucht keine Anmeldung; einbetten darf sie nur sich selbst (HTML-Apps, ADR-0035)
        const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', etag, vary: 'accept-encoding', 'content-security-policy': "frame-ancestors 'self'" };
        if (req.headers['if-none-match'] === etag) return void res.writeHead(304, headers).end();
        const zip = /\bgzip\b/.test(String(req.headers['accept-encoding']));
        res.writeHead(200, { ...headers, ...(zip ? { 'content-encoding': 'gzip' } : {}) });
        return void res.end(req.method === 'HEAD' ? undefined : zip ? pageGz : page);
      }
      if (path === SERVER_PATHS.status) {
        const loggedIn = auth.check(cookie(req));
        return json(res, 200, { server: 'cuong-os-server', version, needsSetup: auth.needsSetup, loggedIn, ...(loggedIn ? { autoBackup: data.backup } : {}) } satisfies ServerStatus);
      }
      throw new HttpError(404, 'Nicht gefunden');
    }
    if (req.method !== 'POST') throw new HttpError(405, 'Nicht erlaubt');
    requireSameOrigin(req);
    if (path === SERVER_PATHS.setup || path === SERVER_PATHS.login) {
      const b = await readJson(req);
      const password = String(b.password ?? '');
      const r = path === SERVER_PATHS.setup ? await auth.setup(String(b.code ?? ''), password, sender(req)) : await auth.login(password, sender(req));
      return json(res, statusOf(r), r.ok ? { ok: true } : r, r.ok ? { 'set-cookie': sessionCookie(req, r.value) } : {});
    }
    const token = cookie(req);
    if (!token || !auth.check(token)) throw new HttpError(401, 'Bitte anmelden');
    if (path === SERVER_PATHS.rpc) return rpc(req, res);
    if (path === SERVER_PATHS.logout) {
      auth.logout(token);
      return json(res, 200, { ok: true }, { 'set-cookie': sessionCookie(req, null) });
    }
    if (path === SERVER_PATHS.password) {
      const b = await readJson(req);
      const r = await auth.changePassword(token, String(b.current ?? ''), String(b.next ?? ''), sender(req));
      return json(res, statusOf(r), r.ok ? { ok: true } : r);
    }
    throw new HttpError(404, 'Nicht gefunden');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (!(e instanceof HttpError)) console.error(e);
      if (res.headersSent || res.destroyed) return void res.destroy();
      const status = e instanceof HttpError ? e.status : 500;
      // Nicht gelesene Nachrichten (abgelehnt vor dem Lesen) nicht weiter annehmen
      json(res, status, { ok: false, error: { code: `http.${status}`, message: e instanceof HttpError ? e.message : 'Fehler im Server – Einzelheiten stehen im Protokoll' } }, { connection: 'close' });
    });
  });
  server.requestTimeout = 30 * 60_000; // große Backups über langsame Leitungen
  return server;
}
