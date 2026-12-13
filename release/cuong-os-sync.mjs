#!/usr/bin/env node
// CUONG-OS-Sync-Server (ADR-0013, umgesetzt in ADR-0082) – „dummer“ Server ohne Abhängigkeiten (nur node:http, node:fs, node:crypto).
//
// Der Server versteht keine Apps und keine Felder. Er speichert je Raum ein Protokoll von Operationen (nur anhängen,
// idempotent über die op_id) und Dateien nach ihrem SHA-256. Zusammenführen und Konfliktbehandlung passieren auf den Geräten.
//
//   node cuong-os-sync.mjs [--port 8788] [--host 127.0.0.1] [--data ./cuong-os-sync-daten]
//   Zugangsschlüssel: Umgebungsvariable FORGE_SYNC_TOKEN, sonst aus <data>/zugangsschluessel.txt; fehlt die Datei, wird ein
//   Schlüssel erzeugt, dort gespeichert (nur für den Besitzer lesbar) und beim Start ausgegeben. Er bleibt über Neustarts gleich.
//   Empfehlung: nur im eigenen Netz bzw. über Tailscale erreichbar machen (tailscale serve --https=8789 8788).
//
// Mit Schlüssel (Kopfzeile „Authorization: Bearer <Schlüssel>“), <raum> = [a-z0-9-], z. B. „familie“:
//   POST /sync/v1/<raum>/push                 { ops: [...] } → { accepted, duplicates, head }
//   GET  /sync/v1/<raum>/pull?since=N&limit=M → { ops: [{ seq, op }], head, more }
//   POST /sync/v1/<raum>/blobs/missing        { shas: [...] } → { missing: [...] }
//   POST /sync/v1/<raum>/blobs/<sha256>       { mime, base64 } – SHA-256 wird geprüft
//   GET  /sync/v1/<raum>/blobs/<sha256>       → { mime, base64 }
// Ohne Schlüssel:
//   GET  /_status                             { server, version, uptimeSeconds } – ohne Daten
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFile, chmod, mkdir, readFile, writeFile, rename, stat } from 'node:fs/promises';
import { join } from 'node:path';

export const SYNC_PROTOCOL = 1;
const MAX_BODY = 40 * 1024 * 1024;
const MAX_OPS_PER_PUSH = 1000;
const MAX_OP_BYTES = 2 * 1024 * 1024;
const SPACE_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const OP_ID_RE = /^[0-9a-f-]{36}$/;
const HLC_RE = /^\d{13}-[0-9a-f]{4}-[A-Za-z0-9_-]{1,64}$/;
const MIME_RE = /^[a-z0-9!#$&^_.+-]{1,64}\/[a-z0-9!#$&^_.+-]{1,64}$/i;

/** Ein Raum: Protokoll im Speicher (aus ops.jsonl geladen), Schreiben nacheinander. */
class Space {
  constructor(dir) {
    this.dir = dir;
    this.entries = [];
    this.ids = new Set();
    this.chain = Promise.resolve();
    this.loaded = null;
  }
  load() {
    this.loaded ??= (async () => {
      await mkdir(join(this.dir, 'blobs'), { recursive: true });
      let text = '';
      try {
        text = await readFile(join(this.dir, 'ops.jsonl'), 'utf8');
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
      // Abgebrochene letzte Zeile (Absturz beim Schreiben) abschließen, damit der nächste Eintrag in einer eigenen Zeile beginnt
      if (text && !text.endsWith('\n')) await appendFile(join(this.dir, 'ops.jsonl'), '\n');
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        let e;
        try {
          e = JSON.parse(line);
        } catch {
          continue; // abgebrochene letzte Zeile nach einem Absturz
        }
        if (this.ids.has(e.op?.opId)) continue;
        this.entries.push(e);
        this.ids.add(e.op.opId);
      }
    })();
    return this.loaded;
  }
  get head() {
    return this.entries.length ? this.entries[this.entries.length - 1].seq : 0;
  }
  /** Hängt neue Operationen an (Doppelte nach op_id werden übersprungen). */
  push(ops) {
    const run = this.chain.then(async () => {
      await this.load();
      const fresh = [];
      const seen = new Set();
      let seq = this.head;
      for (const op of ops) {
        if (this.ids.has(op.opId) || seen.has(op.opId)) continue;
        seen.add(op.opId);
        fresh.push({ seq: ++seq, op, at: new Date().toISOString() });
      }
      if (fresh.length) {
        await appendFile(join(this.dir, 'ops.jsonl'), fresh.map((e) => JSON.stringify(e)).join('\n') + '\n');
        for (const e of fresh) {
          this.entries.push(e);
          this.ids.add(e.op.opId);
        }
      }
      return { accepted: fresh.length, duplicates: ops.length - fresh.length, head: this.head };
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
  async pull(since, limit) {
    await this.load();
    // seq ist lückenlos ab 1 → Index = seq - 1
    const start = Math.max(0, Math.min(since, this.entries.length));
    const slice = this.entries.slice(start, start + limit);
    return { ops: slice.map((e) => ({ seq: e.seq, op: e.op })), head: this.head, more: start + slice.length < this.entries.length };
  }
  blobPath(sha) {
    return join(this.dir, 'blobs', sha);
  }
}

/** Grobe Formprüfung einer Operation – den Inhalt prüfen die Geräte. */
function validOp(op) {
  return (
    op && typeof op === 'object' && !Array.isArray(op) &&
    typeof op.opId === 'string' && OP_ID_RE.test(op.opId) &&
    typeof op.hlc === 'string' && HLC_RE.test(op.hlc) &&
    typeof op.kind === 'string' && op.kind.length <= 40 &&
    op.payload && typeof op.payload === 'object'
  );
}

export function createSyncServer({ token, dataDir }) {
  if (typeof token !== 'string' || token.length < 16) throw new Error('Zugangsschlüssel muss mindestens 16 Zeichen haben');
  if (!dataDir) throw new Error('Datenverzeichnis fehlt');
  const spaces = new Map();
  const startedAt = Date.now();
  const space = (name) => {
    let s = spaces.get(name);
    if (!s) spaces.set(name, (s = new Space(join(dataDir, 'spaces', name))));
    return s;
  };
  const authorized = (req) => {
    const h = String(req.headers.authorization ?? '');
    const given = Buffer.from(h.startsWith('Bearer ') ? h.slice(7) : '');
    const want = Buffer.from(token);
    return given.length === want.length && timingSafeEqual(given, want);
  };
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-max-age': '600',
  };
  const send = (res, status, body) => {
    res.writeHead(status, { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify(body));
  };
  const fault = (res, status, code, message) => send(res, status, { error: { code, message } });
  const readJson = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(Object.assign(new Error('zu groß'), { status: 413 }));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch {
          reject(Object.assign(new Error('kein JSON'), { status: 400 }));
        }
      });
      req.on('error', reject);
    });

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://sync.local');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors);
        return res.end();
      }
      if (url.pathname === '/_status' || url.pathname === '/') {
        return send(res, 200, { server: 'cuong-os-sync', version: SYNC_PROTOCOL, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) });
      }
      const m = /^\/sync\/v1\/([^/]+)\/(push|pull|blobs\/missing|blobs\/([^/]+))$/.exec(url.pathname);
      if (!m) return fault(res, 404, 'not_found', 'Unbekannter Pfad');
      if (!authorized(req)) return fault(res, 401, 'unauthorized', 'Zugangsschlüssel fehlt oder stimmt nicht');
      const [, name, action, sha] = m;
      if (!SPACE_RE.test(name)) return fault(res, 400, 'space_invalid', 'Raumname: nur a–z, 0–9 und Bindestrich');
      const sp = space(name);

      if (action === 'push') {
        if (req.method !== 'POST') return fault(res, 405, 'method', 'Nur POST');
        const body = await readJson(req);
        const ops = Array.isArray(body.ops) ? body.ops : null;
        if (!ops || ops.length > MAX_OPS_PER_PUSH) return fault(res, 400, 'ops_invalid', `ops: Liste mit höchstens ${MAX_OPS_PER_PUSH} Operationen erwartet`);
        const bad = ops.findIndex((op) => !validOp(op) || JSON.stringify(op).length > MAX_OP_BYTES);
        if (bad >= 0) return fault(res, 400, 'op_invalid', `Operation ${bad} ist ungültig`);
        return send(res, 200, await sp.push(ops));
      }
      if (action === 'pull') {
        if (req.method !== 'GET') return fault(res, 405, 'method', 'Nur GET');
        const since = Math.max(0, Number.parseInt(url.searchParams.get('since') ?? '0', 10) || 0);
        const limit = Math.min(1000, Math.max(1, Number.parseInt(url.searchParams.get('limit') ?? '500', 10) || 500));
        return send(res, 200, await sp.pull(since, limit));
      }
      await sp.load();
      if (action === 'blobs/missing') {
        if (req.method !== 'POST') return fault(res, 405, 'method', 'Nur POST');
        const body = await readJson(req);
        const shas = Array.isArray(body.shas) ? body.shas.filter((s) => typeof s === 'string' && SHA_RE.test(s)).slice(0, 5000) : [];
        const missing = [];
        for (const s of shas) {
          try {
            await stat(sp.blobPath(s));
          } catch {
            missing.push(s);
          }
        }
        return send(res, 200, { missing });
      }
      if (!SHA_RE.test(sha)) return fault(res, 400, 'sha_invalid', 'SHA-256 als 64 Hexzeichen erwartet');
      if (req.method === 'GET') {
        try {
          const [bytes, meta] = await Promise.all([readFile(sp.blobPath(sha)), readFile(`${sp.blobPath(sha)}.json`, 'utf8')]);
          return send(res, 200, { mime: JSON.parse(meta).mime, base64: bytes.toString('base64') });
        } catch {
          return fault(res, 404, 'blob_missing', 'Datei liegt nicht auf dem Server');
        }
      }
      if (req.method !== 'POST') return fault(res, 405, 'method', 'Nur GET oder POST');
      const body = await readJson(req);
      if (typeof body.base64 !== 'string' || typeof body.mime !== 'string' || !MIME_RE.test(body.mime)) return fault(res, 400, 'blob_invalid', '{ mime, base64 } erwartet');
      const bytes = Buffer.from(body.base64, 'base64');
      if (createHash('sha256').update(bytes).digest('hex') !== sha) return fault(res, 400, 'blob_hash', 'Inhalt passt nicht zum SHA-256');
      const tmp = `${sp.blobPath(sha)}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(tmp, bytes);
      await writeFile(`${sp.blobPath(sha)}.json`, JSON.stringify({ mime: body.mime, size: bytes.length }));
      await rename(tmp, sp.blobPath(sha));
      return send(res, 200, { stored: true, size: bytes.length });
    } catch (e) {
      if (!res.headersSent) fault(res, e.status ?? 500, e.status ? 'request_invalid' : 'internal', e.status ? e.message : 'Interner Fehler');
    }
  });
}

export const TOKEN_FILE = 'zugangsschluessel.txt';

/** Zugangsschlüssel: Umgebung, sonst Datei im Datenordner, sonst neu erzeugt und gespeichert. */
export async function loadOrCreateToken(dataDir, env = process.env) {
  if (env.FORGE_SYNC_TOKEN) return { token: env.FORGE_SYNC_TOKEN, source: 'env' };
  const file = join(dataDir, TOKEN_FILE);
  try {
    const t = (await readFile(file, 'utf8')).trim();
    if (t.length >= 16) return { token: t, source: 'file' };
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  await mkdir(dataDir, { recursive: true });
  const token = randomBytes(24).toString('base64url');
  await writeFile(file, `${token}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
  return { token, source: 'new' };
}

// Start von der Kommandozeile
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : def;
  };
  const port = Number(arg('port', '8788'));
  const host = arg('host', '127.0.0.1');
  const dataDir = arg('data', './cuong-os-sync-daten');
  const { token, source } = await loadOrCreateToken(dataDir);
  createSyncServer({ token, dataDir }).listen(port, host, () => {
    const shown = host === '0.0.0.0' ? 'localhost' : host;
    console.log(`CUONG-OS-Sync-Server läuft auf http://${shown}:${port} (Daten: ${dataDir})`);
    if (source === 'env') console.log('Zugangsschlüssel: aus FORGE_SYNC_TOKEN');
    else console.log(`Zugangsschlüssel${source === 'new' ? ' (neu erzeugt)' : ''}: ${token}  – gespeichert in ${join(dataDir, TOKEN_FILE)}`);
    console.log('In CUONG OS unter „Daten & Sicherung → Synchronisation“ Adresse, Raum und Schlüssel eintragen.');
    console.log('Die Adresse muss unter „Netz-Freigaben“ erlaubt sein.');
  });
}
