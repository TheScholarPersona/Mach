#!/usr/bin/env node
// CUONG-OS-REST-Relay (Stufe R2, ADR-0047) – kleiner lokaler Vermittler ohne Abhängigkeiten (nur node:http, node:crypto).
//
// Fremde Programme (Node-RED, Skripte, Excel/Power Query) rufen die REST-API des Relays auf. Das Relay führt selbst
// nichts aus und speichert keine Daten: Es stellt jeden Aufruf als Auftrag bereit, die geöffnete CUONG-OS-Seite holt ihn ab
// (lange Abfrage), führt ihn über den Dienst aus (Freigaben je Tabelle, Commands, Journal) und liefert die Antwort zurück.
// Ist CUONG OS nicht geöffnet, antwortet das Relay nach kurzer Zeit mit 503.
//
//   node tools/forge-relay/relay.mjs [--port 8787] [--host 127.0.0.1]
//   Zugangsschlüssel: Umgebungsvariable FORGE_RELAY_TOKEN, sonst zufällig erzeugt und beim Start ausgegeben.
//
// REST (Kopfzeile „Authorization: Bearer <Schlüssel>“):
//   GET    /api                      freigegebene Tabellen mit Feldern
//   GET    /api/<tabelle>            Einträge; ?search=…&limit=…&offset=…&filter.<feld>=…
//   GET    /api/<tabelle>/<id>       ein Eintrag
//   POST   /api/<tabelle>            anlegen (JSON-Werte nach Feldschlüssel)
//   PATCH  /api/<tabelle>/<id>       ändern (optional Kopfzeile „If-Match: <Version>“)
//   DELETE /api/<tabelle>/<id>       in den Papierkorb
//
// Für KI-Agenten (ADR-0060):
//   GET    /api/openapi.json         OpenAPI-3.1-Beschreibung der freigegebenen Tabellen
//   GET    /api/_search?q=…&limit=…  Volltextsuche über alle freigegebenen Tabellen
//   GET    /api/_proposals           eigene Vorschläge mit Status;  GET /api/_proposals/<id>  einer
//   Kopfzeilen: „X-Agent: <name>“ (Kennung im Journal), „X-Reason: <Begründung>“ (bei Vorschlägen).
//   Tabellen mit Freigabe „Vorschläge“: POST/PATCH/DELETE antworten mit 202 { proposal } – ausgeführt erst nach Freigabe in CUONG OS.
import { createServer } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';

const MAX_BODY = 5 * 1024 * 1024;

/** Relay-Server erzeugen (für Tests und den Start von der Kommandozeile). */
export function createRelay({ token, jobTimeoutMs = 30_000, pollTimeoutMs = 25_000, forgeGoneMs = 3_000 } = {}) {
  if (typeof token !== 'string' || token.length < 16) throw new Error('Zugangsschlüssel muss mindestens 16 Zeichen haben');
  const queue = []; // wartende Aufträge
  const pending = new Map(); // jobId → { resolve, timer }
  const pollers = []; // wartende Abfragen der CUONG-OS-Seite
  let lastSeen = 0; // letzter Kontakt der CUONG-OS-Seite
  let seq = 0;

  const authorized = (req) => {
    const h = String(req.headers.authorization ?? '');
    const given = Buffer.from(h.startsWith('Bearer ') ? h.slice(7) : '');
    const want = Buffer.from(token);
    return given.length === want.length && timingSafeEqual(given, want);
  };
  const send = (res, status, body) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  const readBody = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(new Error('zu groß'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });

  /** Auftrag an CUONG OS geben und auf die Antwort warten. */
  const dispatch = (call) =>
    new Promise((resolve) => {
      const id = `job-${++seq}-${randomBytes(4).toString('hex')}`;
      const forgeOnline = Date.now() - lastSeen < forgeGoneMs || pollers.length > 0;
      const timer = setTimeout(() => {
        pending.delete(id);
        const i = queue.findIndex((j) => j.id === id);
        if (i >= 0) queue.splice(i, 1);
        resolve({ ok: false, status: forgeOnline ? 504 : 503, error: { code: forgeOnline ? 'relay.timeout' : 'relay.offline', message: forgeOnline ? 'CUONG OS hat nicht rechtzeitig geantwortet' : 'CUONG OS ist nicht geöffnet oder nicht mit dem Relay verbunden' } });
      }, forgeOnline ? jobTimeoutMs : Math.min(jobTimeoutMs, forgeGoneMs));
      pending.set(id, { resolve, timer });
      const job = { id, call };
      const poller = pollers.shift();
      if (poller) poller(job);
      else queue.push(job);
    });

  const STATUS = { 'proposal.too_many': 429, 'bridge.not_granted': 403, 'bridge.read_only': 403, 'bridge.invalid': 400, 'bridge.field': 400, 'bridge.choice': 400, 'bridge.value': 400, 'record.invalid': 422, 'record.required': 422, 'record.unique': 409, 'record.version_conflict': 409, 'record.not_found': 404, 'record.referenced': 409, 'record.field_readonly': 400 };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://relay');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS', 'access-control-allow-headers': 'authorization, content-type, if-match, x-agent, x-reason', 'access-control-max-age': '600' });
      return res.end();
    }
    if (!authorized(req)) return send(res, 401, { error: { code: 'relay.unauthorized', message: 'Zugangsschlüssel fehlt oder ist falsch' } });

    // ---------- Seite der CUONG-OS-Anwendung ----------
    if (url.pathname === '/_forge/hello' && req.method === 'GET') {
      lastSeen = Date.now();
      return send(res, 200, { relay: 'forge', version: 1 });
    }
    if (url.pathname === '/_forge/next' && req.method === 'GET') {
      lastSeen = Date.now();
      const job = queue.shift();
      if (job) return send(res, 200, job);
      let done = false;
      const poller = (j) => {
        if (done) return queue.unshift(j);
        done = true;
        clearTimeout(t);
        lastSeen = Date.now();
        send(res, 200, j);
      };
      const t = setTimeout(() => {
        done = true;
        const i = pollers.indexOf(poller);
        if (i >= 0) pollers.splice(i, 1);
        lastSeen = Date.now();
        send(res, 204);
      }, pollTimeoutMs);
      req.on('close', () => {
        if (done) return;
        done = true;
        clearTimeout(t);
        const i = pollers.indexOf(poller);
        if (i >= 0) pollers.splice(i, 1);
      });
      pollers.push(poller);
      return;
    }
    if (url.pathname === '/_forge/result' && req.method === 'POST') {
      lastSeen = Date.now();
      let msg;
      try {
        msg = JSON.parse(await readBody(req));
      } catch {
        return send(res, 400, { error: { code: 'relay.invalid', message: 'Antwort ist kein JSON' } });
      }
      const p = pending.get(msg?.id);
      if (!p) return send(res, 404, { error: { code: 'relay.unknown_job', message: 'Auftrag unbekannt oder abgelaufen' } });
      pending.delete(msg.id);
      clearTimeout(p.timer);
      p.resolve(msg.ok ? { ok: true, status: 200, value: msg.value } : { ok: false, status: STATUS[msg.error?.code] ?? 400, error: msg.error });
      return send(res, 204);
    }

    // ---------- REST-API für fremde Programme ----------
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (parts[0] !== 'api' || parts.length > 3) return send(res, 404, { error: { code: 'relay.not_found', message: 'Unbekannter Pfad – siehe /api' } });
    const [, table, id] = parts;
    // Kennung und Begründung eines Agenten (Kopfzeilen; Begründung darf URL-kodiert sein)
    const header = (name) => {
      const v = req.headers[name];
      if (typeof v !== 'string' || !v) return undefined;
      try {
        return decodeURIComponent(v);
      } catch {
        return v;
      }
    };
    const who = { ...(header('x-agent') ? { agent: header('x-agent').slice(0, 100) } : {}), ...(header('x-reason') ? { reason: header('x-reason').slice(0, 2000) } : {}) };
    let call;
    const onlyGet = () => send(res, 405, { error: { code: 'relay.method', message: 'Nur GET' } });
    if (!table) {
      if (req.method !== 'GET') return onlyGet();
      call = { method: 'tables' };
    } else if (table === 'openapi.json' && !id) {
      if (req.method !== 'GET') return onlyGet();
      call = { method: 'describe' };
    } else if (table === '_search' && !id) {
      if (req.method !== 'GET') return onlyGet();
      const limit = Number(url.searchParams.get('limit') ?? 5);
      call = { method: 'search', options: { search: url.searchParams.get('q') ?? '', ...(Number.isInteger(limit) && limit > 0 ? { limit } : {}) } };
    } else if (table === '_proposals') {
      if (req.method !== 'GET') return onlyGet();
      call = id ? { method: 'proposal', id } : { method: 'proposals' };
    } else if (table.startsWith('_')) {
      return send(res, 404, { error: { code: 'relay.not_found', message: 'Unbekannter Pfad – siehe /api/openapi.json' } });
    } else if (!id && req.method === 'GET') {
      const options = {};
      for (const [k, v] of url.searchParams) {
        if (k === 'search') options.search = v;
        else if (k === 'limit' || k === 'offset') options[k] = Number(v);
        else if (k.startsWith('filter.')) (options.filter ??= {})[k.slice(7)] = v;
      }
      call = { method: 'list', table, ...(Object.keys(options).length ? { options } : {}) };
    } else if (id && req.method === 'GET') call = { method: 'get', table, id };
    else if (id && req.method === 'DELETE') call = { method: 'remove', table, id };
    else if ((req.method === 'POST' && !id) || (req.method === 'PATCH' && id)) {
      let values;
      try {
        values = JSON.parse(await readBody(req));
      } catch {
        return send(res, 400, { error: { code: 'relay.invalid', message: 'Inhalt ist kein JSON' } });
      }
      const version = Number(req.headers['if-match']);
      call = req.method === 'POST' ? { method: 'create', table, values } : { method: 'update', table, id, values, ...(Number.isInteger(version) && version > 0 ? { options: { version } } : {}) };
    } else return send(res, 405, { error: { code: 'relay.method', message: 'Methode nicht erlaubt' } });
    const r = await dispatch({ ...call, ...who });
    if (!r.ok) return send(res, r.status, { error: r.error });
    if (call.method === 'get' && r.value === null) return send(res, 404, { error: { code: 'record.not_found', message: 'Eintrag nicht gefunden' } });
    // Vorschlag statt Ausführung (Freigabe „Vorschläge“): 202 Accepted
    if (r.value && typeof r.value === 'object' && r.value.proposal?.status === 'pending') return send(res, 202, r.value);
    return send(res, call.method === 'create' ? 201 : 200, r.value);
  });
  return server;
}

// Start von der Kommandozeile
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : def;
  };
  const port = Number(arg('port', '8787'));
  const host = arg('host', '127.0.0.1');
  const token = process.env.FORGE_RELAY_TOKEN || randomBytes(24).toString('base64url');
  createRelay({ token }).listen(port, host, () => {
    console.log(`CUONG-OS-Relay läuft auf http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    console.log(`Zugangsschlüssel: ${token}`);
    console.log('In CUONG OS unter „Integrationen → REST-API“ Adresse und Schlüssel eintragen, Tabellen freigeben und verbinden.');
  });
}
