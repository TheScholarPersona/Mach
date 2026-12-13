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
//
// Ohne Schlüssel (ADR-0077):
//   GET    /                         Statusseite für den Browser (läuft, CUONG OS verbunden, Schlüssel testen)
//   GET    /_status                  { relay, version, forge: "verbunden" | "getrennt", answered, uptimeSeconds } – ohne Schlüssel und ohne Daten
import { createServer } from 'node:http';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const MAX_BODY = 5 * 1024 * 1024;

// ---------- Statusseite (ADR-0077): feste Seite, ein Skript mit Hash in der CSP, Werte nur über textContent ----------
const STATUS_SCRIPT = `(function(){
var $=function(id){return document.getElementById(id);};
function paint(s){var on=s.forge==='verbunden';$('forge').textContent=on?'verbunden':'nicht verbunden';$('forge').className=on?'ok':'bad';
$('forge-hint').textContent=on?'CUONG OS ist geöffnet und holt Anfragen ab.':'CUONG OS in Chrome öffnen und unter „Integrationen → REST-API“ Adresse und Schlüssel eintragen und einschalten.';
$('answered').textContent=String(s.answered);}
function poll(){fetch('/_status',{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){$('relay').textContent='läuft';$('relay').className='ok';paint(s);},function(){$('relay').textContent='nicht erreichbar';$('relay').className='bad';});}
poll();setInterval(poll,3000);
var base=location.origin;$('base').textContent=base;$('curl').textContent='curl -H "Authorization: Bearer <Schlüssel>" '+base+'/api';
$('test').addEventListener('submit',function(e){e.preventDefault();var k=$('key').value.trim();var out=$('result');out.className='';out.textContent='Prüfe …';
fetch('/api',{headers:{authorization:'Bearer '+k},cache:'no-store'}).then(function(r){return r.json().then(function(j){return {s:r.status,j:j};});}).then(function(x){
if(x.s===200){var t=Array.isArray(x.j)?x.j:[];out.className='ok';out.textContent='Schlüssel stimmt. Freigegebene Tabellen: '+(t.length?t.map(function(v){return v.name+' (/api/'+v.key+')';}).join(', '):'keine – in CUONG OS freigeben');}
else if(x.s===401){out.className='bad';out.textContent='Schlüssel stimmt nicht. Nach jedem Neustart des Relays gibt es einen neuen – siehe Terminal, oder FORGE_RELAY_TOKEN setzen.';}
else if(x.s===503){out.className='bad';out.textContent='Schlüssel stimmt, aber CUONG OS ist nicht verbunden.';}
else{out.className='bad';out.textContent='Antwort '+x.s+': '+((x.j&&x.j.error&&x.j.error.message)||'');}},function(){out.className='bad';out.textContent='Relay nicht erreichbar.';});});
})();`;
const STATUS_SCRIPT_HASH = createHash('sha256').update(STATUS_SCRIPT).digest('base64');
const STATUS_CSP = `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${STATUS_SCRIPT_HASH}'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`;
const STATUS_HTML = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>CUONG-OS-Relay</title>
<style>
:root{color-scheme:light dark;--bg:#f7f7f5;--fg:#1d1d1b;--muted:#6b6b66;--card:#fff;--line:#e2e2dc;--ok:#1f7a3f;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#161615;--fg:#ececea;--muted:#a3a39e;--card:#20201f;--line:#33332f;--ok:#5fcf86;--bad:#ff8a80}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:720px;margin:0 auto;padding:32px 16px}h1{font-size:1.5rem;margin:0 0 4px}p{margin:.4rem 0}
.muted{color:var(--muted)}section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px 20px;margin:16px 0}
dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0}dt{color:var(--muted)}dd{margin:0}
.ok{color:var(--ok);font-weight:600}.bad{color:var(--bad);font-weight:600}
code,pre{font:14px/1.4 ui-monospace,Menlo,monospace}pre{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:10px;overflow-x:auto;white-space:pre-wrap;word-break:break-all}
form{display:flex;gap:8px;flex-wrap:wrap}input{flex:1 1 240px;font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg)}
button{font:inherit;padding:8px 14px;border:0;border-radius:8px;background:var(--fg);color:var(--bg);cursor:pointer}
</style></head><body><main>
<h1>CUONG-OS-Relay</h1><p class="muted">Vermittelt REST-Anfragen anderer Programme an das geöffnete CUONG OS. Es speichert keine Daten.</p>
<section><dl>
<dt>Relay</dt><dd id="relay" class="ok">läuft</dd>
<dt>CUONG OS</dt><dd><span id="forge">…</span><br><span id="forge-hint" class="muted"></span></dd>
<dt>Beantwortet</dt><dd id="answered">0</dd>
<dt>Adresse</dt><dd><code id="base"></code></dd>
</dl></section>
<section><h2 style="font-size:1.1rem;margin:0 0 8px">Zugangsschlüssel testen</h2>
<p class="muted">Der Schlüssel steht im Terminal, in dem das Relay läuft. Er bleibt auf dieser Seite und wird nicht gespeichert.</p>
<form id="test"><input id="key" type="password" autocomplete="off" aria-label="Zugangsschlüssel" placeholder="Zugangsschlüssel"><button type="submit">Testen</button></form>
<p id="result" aria-live="polite"></p></section>
<section><h2 style="font-size:1.1rem;margin:0 0 8px">Warum zeigt /api im Browser „401“?</h2>
<p>Die Adressleiste kann den Schlüssel nicht mitschicken. Programme senden ihn in der Kopfzeile <code>Authorization: Bearer &lt;Schlüssel&gt;</code>, zum Beispiel:</p>
<pre id="curl"></pre>
<p class="muted">KI-Agenten finden die Beschreibung der Schnittstelle unter <code>/api/openapi.json</code>.</p></section>
</main><script>${STATUS_SCRIPT}</script></body></html>`;

/** Relay-Server erzeugen (für Tests und den Start von der Kommandozeile). */
export function createRelay({ token, jobTimeoutMs = 30_000, pollTimeoutMs = 25_000, forgeGoneMs = 3_000 } = {}) {
  if (typeof token !== 'string' || token.length < 16) throw new Error('Zugangsschlüssel muss mindestens 16 Zeichen haben');
  const queue = []; // wartende Aufträge
  const pending = new Map(); // jobId → { resolve, timer }
  const pollers = []; // wartende Abfragen der CUONG-OS-Seite
  let lastSeen = 0; // letzter Kontakt der CUONG-OS-Seite
  let seq = 0;
  let answered = 0; // von CUONG OS beantwortete Aufträge
  const startedAt = Date.now();
  const forgeConnected = () => Date.now() - lastSeen < forgeGoneMs || pollers.length > 0;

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
      const forgeOnline = forgeConnected();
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
    // ---------- Status ohne Schlüssel (ADR-0077): keine Daten, nur ob Relay und CUONG OS bereit sind ----------
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': STATUS_CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
      return res.end(STATUS_HTML);
    }
    if (req.method === 'GET' && url.pathname === '/_status') return send(res, 200, { relay: 'cuong-os', version: 1, forge: forgeConnected() ? 'verbunden' : 'getrennt', answered, uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) });
    if (!authorized(req)) return send(res, 401, { error: { code: 'relay.unauthorized', message: 'Zugangsschlüssel fehlt oder ist falsch', hint: 'Kopfzeile „Authorization: Bearer <Schlüssel>“ mitschicken; Status und Schlüsseltest unter /' } });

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
      answered++;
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
    console.log(`Status im Browser: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/`);
    console.log('In CUONG OS unter „Integrationen → REST-API“ Adresse und Schlüssel eintragen, Tabellen freigeben und verbinden.');
  });
}
