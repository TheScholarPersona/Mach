// Tests des REST-Relays (Stufe R2) – mit einer nachgebildeten CUONG-OS-Seite, die Aufträge abholt und beantwortet.
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { createRelay, MCP_PROTOCOLS, runStdioBridge } from '../relay.mjs';

const TOKEN = 'test-token-0123456789abcdef';
const servers = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function start(opts = {}) {
  const server = createRelay({ token: TOKEN, ...opts });
  servers.push(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${server.address().port}`;
}
const auth = { authorization: `Bearer ${TOKEN}` };

/** Nachgebildete CUONG-OS-Seite: holt Aufträge ab, solange `stop` nicht gesetzt ist. */
function fakeForge(base, answer) {
  const state = { stop: false, calls: [] };
  (async () => {
    while (!state.stop) {
      const r = await fetch(`${base}/_forge/next`, { headers: auth }).catch(() => null);
      if (!r) break; // Relay am Testende geschlossen
      if (r.status !== 200) continue;
      const job = await r.json();
      state.calls.push(job.call);
      const res = await answer(job.call);
      await fetch(`${base}/_forge/result`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ id: job.id, ...res }) });
    }
  })();
  return state;
}

describe('CUONG-OS-REST-Relay (Stufe R2)', () => {
  it('ohne oder mit falschem Schlüssel 401; CORS-Vorabfrage erlaubt; ohne geöffnetes CUONG OS 503', async () => {
    const base = await start({ forgeGoneMs: 200 });
    expect((await fetch(`${base}/api`)).status).toBe(401);
    expect((await fetch(`${base}/api`, { headers: { authorization: 'Bearer falsch-falsch-falsch-xx' } })).status).toBe(401);
    const pre = await fetch(`${base}/api/fahrzeuge`, { method: 'OPTIONS' });
    expect([pre.status, pre.headers.get('access-control-allow-methods')]).toEqual([204, 'GET, POST, PATCH, DELETE, OPTIONS']);
    expect(await (await fetch(`${base}/_forge/hello`, { headers: auth })).json()).toEqual({ relay: 'forge', version: 1 });
    await new Promise((r) => setTimeout(r, 250));
    const off = await fetch(`${base}/api`, { headers: auth });
    expect([off.status, (await off.json()).error.code]).toEqual([503, 'relay.offline']);
  });

  it('REST-Aufrufe werden zu Aufträgen für CUONG OS: Liste mit Filter, Eintrag, Anlegen (201), Ändern mit If-Match, Löschen; Fehlercodes als HTTP-Status', async () => {
    const base = await start();
    const forge = fakeForge(base, async (call) => {
      if (call.method === 'create' && !call.values.kennzeichen) return { ok: false, error: { code: 'record.invalid', message: 'Pflichtfeld fehlt' } };
      if (call.table === 'geheim') return { ok: false, error: { code: 'bridge.not_granted', message: 'Kein Zugriff' } };
      if (call.method === 'get') return { ok: true, value: call.id === 'r1' ? { id: 'r1', values: {} } : null };
      return { ok: true, value: { echo: call } };
    });
    const list = await fetch(`${base}/api/fahrzeuge?search=vw&limit=10&filter.kraftstoff=Diesel`, { headers: auth });
    expect((await list.json()).echo).toEqual({ method: 'list', table: 'fahrzeuge', options: { search: 'vw', limit: 10, filter: { kraftstoff: 'Diesel' } } });
    const created = await fetch(`${base}/api/fahrzeuge`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ kennzeichen: 'B-R 1' }) });
    expect(created.status).toBe(201);
    const upd = await fetch(`${base}/api/fahrzeuge/r1`, { method: 'PATCH', headers: { ...auth, 'if-match': '3' }, body: JSON.stringify({ modell: 'Golf' }) });
    expect((await upd.json()).echo).toEqual({ method: 'update', table: 'fahrzeuge', id: 'r1', values: { modell: 'Golf' }, options: { version: 3 } });
    expect((await fetch(`${base}/api/fahrzeuge/r1`, { method: 'DELETE', headers: auth })).status).toBe(200);
    expect((await fetch(`${base}/api/fahrzeuge/r1`, { headers: auth })).status).toBe(200);
    expect((await fetch(`${base}/api/fahrzeuge/r9`, { headers: auth })).status).toBe(404);
    expect((await fetch(`${base}/api/fahrzeuge`, { method: 'POST', headers: auth, body: '{}' })).status).toBe(422);
    expect((await fetch(`${base}/api/geheim`, { headers: auth })).status).toBe(403);
    expect((await fetch(`${base}/api/fahrzeuge`, { method: 'POST', headers: auth, body: 'kein json' })).status).toBe(400);
    expect((await fetch(`${base}/anderes`, { headers: auth })).status).toBe(404);
    forge.stop = true;
    expect(forge.calls.map((c) => c.method)).toEqual(['list', 'create', 'update', 'remove', 'get', 'get', 'create', 'list']);
  }, 20_000);

  it('Agenten-API (ADR-0060): OpenAPI, Suche, Vorschläge mit 202; Kennung und Begründung aus den Kopfzeilen', async () => {
    const base = await start();
    const forge = fakeForge(base, async (call) => {
      if (call.method === 'describe') return { ok: true, value: { openapi: '3.1.0' } };
      if (call.method === 'create') return { ok: true, value: { proposal: { id: 'p1', status: 'pending' } } };
      return { ok: true, value: { echo: call } };
    });
    const api = await fetch(`${base}/api/openapi.json`, { headers: auth });
    expect([api.status, (await api.json()).openapi]).toEqual([200, '3.1.0']);
    const search = await (await fetch(`${base}/api/_search?q=volk&limit=3`, { headers: { ...auth, 'x-agent': 'planer' } })).json();
    expect(search.echo).toEqual({ method: 'search', options: { search: 'volk', limit: 3 }, agent: 'planer' });
    const prop = await fetch(`${base}/api/fahrzeuge`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', 'x-agent': 'planer', 'x-reason': encodeURIComponent('Laut Rechnung – Bitte prüfen') }, body: JSON.stringify({ kennzeichen: 'B-A 1' }) });
    expect([prop.status, (await prop.json()).proposal.status]).toEqual([202, 'pending']);
    expect(forge.calls.find((c) => c.method === 'create')).toMatchObject({ agent: 'planer', reason: 'Laut Rechnung – Bitte prüfen' });
    expect((await (await fetch(`${base}/api/_proposals/p1`, { headers: auth })).json()).echo).toEqual({ method: 'proposal', id: 'p1' });
    expect((await (await fetch(`${base}/api/_proposals`, { headers: auth })).json()).echo).toEqual({ method: 'proposals' });
    expect((await fetch(`${base}/api/_proposals`, { method: 'POST', headers: auth, body: '{}' })).status).toBe(405);
    expect((await fetch(`${base}/api/_intern`, { headers: auth })).status).toBe(404);
    forge.stop = true;
  });

  it('Statusseite (ADR-0077): ohne Schlüssel erreichbar, strenge CSP mit Hash des einzigen Skripts, kein Schlüssel und keine Daten; Status zeigt Verbindung und beantwortete Aufträge; 401 mit Hinweis', async () => {
    const base = await start({ forgeGoneMs: 200 });
    const page = await fetch(`${base}/`);
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(html).toContain('CUONG-OS-Relay');
    expect(html).not.toContain(TOKEN);
    expect(html).toContain('id="mcp-json"');
    const csp = page.headers.get('content-security-policy');
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts).toHaveLength(1);
    expect(csp).toContain(`'sha256-${createHash('sha256').update(scripts[0]).digest('base64')}'`);
    expect(scripts[0]).not.toMatch(/innerHTML|eval\(|new Function/);

    const s0 = await (await fetch(`${base}/_status`)).json();
    expect(s0).toMatchObject({ relay: 'cuong-os', version: 1, forge: 'getrennt', answered: 0 });
    expect(JSON.stringify(s0)).not.toContain(TOKEN);
    const forge = fakeForge(base, async () => ({ ok: true, value: [] }));
    expect((await fetch(`${base}/api`, { headers: auth })).status).toBe(200);
    const s1 = await (await fetch(`${base}/_status`)).json();
    expect([s1.forge, s1.answered]).toEqual(['verbunden', 1]);
    forge.stop = true;

    const denied = await (await fetch(`${base}/api`)).json();
    expect(denied.error.code).toBe('relay.unauthorized');
    expect(denied.error.hint).toContain('Authorization: Bearer');
  });
  it('MCP (ADR-0079): initialize, tools/list, Werkzeuge als Aufträge an CUONG OS, Vorschlag mit propose, Fehler als isError, Benachrichtigung 202', async () => {
    const base = await start();
    const forge = fakeForge(base, async (call) => {
      if (call.method === 'tables') return { ok: true, value: [{ key: 'kontakte', name: 'Kontakte', mode: 'propose', fields: [{ key: 'name' }] }] };
      if (call.method === 'create') return { ok: true, value: { proposal: { id: 'p1', status: 'pending' } } };
      if (call.method === 'get') return { ok: false, error: { code: 'bridge.not_granted', message: 'Kein Zugriff' } };
      if (call.method === 'draft_check') return { ok: true, value: { gueltig: true } };
      return { ok: true, value: { echo: call } };
    });
    const rpc = async (body, headers = {}) => {
      const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
      return { status: r.status, body: r.status === 202 ? null : await r.json() };
    };
    const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    expect(init.body.result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'cuong-os' } });
    expect(init.body.result.instructions).toContain('aenderung_vorschlagen');
    expect((await rpc({ jsonrpc: '2.0', id: 9, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).body.result.protocolVersion).toBe(MCP_PROTOCOLS[0]);
    expect((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    const tools = (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).body.result.tools;
    expect(tools.map((t) => t.name)).toEqual(['tabellen_auflisten', 'tabelle_beschreiben', 'eintraege_suchen', 'eintraege_auflisten', 'eintrag_lesen', 'aenderung_vorschlagen', 'vorschlaege_status', 'app_entwurf_anleitung', 'app_entwurf_vorschlagen', 'app_entwurf_pruefen', 'app_struktur_lesen', 'app_ergaenzung_vorschlagen']);
    const call = async (name, args) => (await rpc({ jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args } })).body.result;

    const list = await call('tabellen_auflisten', {});
    expect([list.isError, JSON.parse(list.content[0].text)]).toEqual([false, [{ tabelle: 'kontakte', name: 'Kontakte', recht: 'Vorschläge', felder: 1 }]]);
    expect(JSON.parse((await call('tabelle_beschreiben', { tabelle: 'Kontakte' })).content[0].text).felder).toEqual([{ key: 'name' }]);
    expect((await call('tabelle_beschreiben', { tabelle: 'geheim' })).isError).toBe(true);
    expect(JSON.parse((await call('eintraege_auflisten', { tabelle: 'kontakte', suche: 'anna', filter: { ort: 'Bonn' }, limit: 500 })).content[0].text).echo).toEqual({ method: 'list', table: 'kontakte', options: { limit: 20, search: 'anna', filter: { ort: 'Bonn' } }, agent: 'mcp' });
    const proposed = await call('aenderung_vorschlagen', { aktion: 'anlegen', tabelle: 'kontakte', werte: { name: 'Anna' }, begruendung: 'Neue Kundin' });
    expect(JSON.parse(proposed.content[0].text)).toMatchObject({ vorschlag: 'p1', status: 'pending' });
    expect((await call('aenderung_vorschlagen', { aktion: 'loeschen', tabelle: 'kontakte', begruendung: 'x' })).content[0].text).toBe('„id“ fehlt');
    const denied = await call('eintrag_lesen', { tabelle: 'kontakte', id: 'r1' });
    expect([denied.isError, denied.content[0].text]).toEqual([true, 'Kein Zugriff (bridge.not_granted)']);
    expect(JSON.parse((await call('app_entwurf_pruefen', { entwurf: { app: 'X' } })).content[0].text)).toEqual({ gueltig: true });

    expect((await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'loesche_alles' } })).body.error.code).toBe(-32602);
    expect((await rpc({ jsonrpc: '2.0', id: 4, method: 'logging/setLevel' })).body.error.code).toBe(-32601);
    expect((await rpc({ id: 5 })).body.error.code).toBe(-32600);
    const batch = await rpc([{ jsonrpc: '2.0', id: 6, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/cancelled' }]);
    expect(batch.body).toEqual([{ jsonrpc: '2.0', id: 6, result: {} }]);
    expect((await rpc({ jsonrpc: '2.0', id: 7, method: 'tools/list' }, { 'x-agent': 'lm-studio' })).status).toBe(200);
    forge.stop = true;
    const create = forge.calls.find((c) => c.method === 'create');
    expect(create).toEqual({ method: 'create', table: 'kontakte', reason: 'Neue Kundin', propose: true, values: { name: 'Anna' }, agent: 'mcp' });
  }, 20_000);

  it('MCP (ADR-0079): ohne Schlüssel 401, fremde Herkunft 403, kein JSON -32700, GET 405', async () => {
    const base = await start();
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    expect((await fetch(`${base}/mcp`, { method: 'POST', body })).status).toBe(401);
    expect((await fetch(`${base}/mcp`, { method: 'POST', headers: { ...auth, origin: 'https://boese.example' }, body })).status).toBe(403);
    expect((await fetch(`${base}/mcp`, { method: 'POST', headers: { ...auth, origin: 'http://localhost:1234' }, body })).status).toBe(200);
    const bad = await fetch(`${base}/mcp`, { method: 'POST', headers: auth, body: '{kaputt' });
    expect([bad.status, (await bad.json()).error.code]).toEqual([400, -32700]);
    expect((await fetch(`${base}/mcp`, { headers: auth })).status).toBe(405);
  });

  it('MCP-stdio-Brücke (ADR-0079): Zeilen an /mcp, Antworten zeilenweise; Benachrichtigungen ohne Antwort; Relay weg → -32000', async () => {
    const base = await start();
    const run = async (url, token, lines) => {
      const input = new PassThrough();
      const output = new PassThrough();
      const out = [];
      output.on('data', (d) => out.push(...String(d).split('\n').filter(Boolean)));
      const logs = [];
      const rl = runStdioBridge(url, token, input, output, (m) => logs.push(m));
      for (const l of lines) input.write(`${l}\n`);
      input.end();
      await new Promise((r) => rl.on('close', r));
      await new Promise((r) => setTimeout(r, 300));
      return { out: out.map((o) => JSON.parse(o)), logs };
    };
    const ok = await run(base, TOKEN, [JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }), JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), 'kaputt']);
    expect(ok.out).toEqual([{ jsonrpc: '2.0', id: 1, result: {} }, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Kein gültiges JSON' } }]);
    const wrong = await run(base, 'falsch', [JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })]);
    expect(wrong.out[0].error.code).toBe(-32000);
    expect(wrong.logs.join(' ')).toContain('Zugangsschlüssel');
    const gone = await run('http://127.0.0.1:1', TOKEN, [JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' })]);
    expect(gone.out[0]).toMatchObject({ id: 3, error: { code: -32000 } });
  });
  it('MCP-Ressourcen und -Prompts (ADR-0080): Liste mit Tabellen, Lesen über die Datenbrücke, Vorlagen; Prompts mit Pflichtargumenten; App-Entwurf als Vorschlag', async () => {
    const base = await start();
    const forge = fakeForge(base, async (call) => {
      if (call.method === 'tables') return { ok: true, value: [{ key: 'kontakte', name: 'Kontakte', mode: 'read', fields: [{ key: 'name' }] }] };
      if (call.method === 'draft_guide') return { ok: true, value: '## Format\n```json\n{}\n```' };
      if (call.method === 'get') return call.id === 'r1' ? { ok: true, value: { id: 'r1', values: { name: 'Anna' } } } : { ok: true, value: null };
      if (call.method === 'draft_propose') return call.draft.name === 'Kaputt' ? { ok: false, error: { code: 'aidraft.invalid', message: 'Der Entwurf hat noch ein Problem' } } : { ok: true, value: { proposal: { id: 'p9', status: 'pending', tableName: 'Lesezeichen' } } };
      return { ok: true, value: { echo: call } };
    });
    const rpc = async (method, params) => (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json());
    const init = await rpc('initialize', { protocolVersion: '2025-06-18' });
    expect(Object.keys(init.result.capabilities)).toEqual(['tools', 'resources', 'prompts']);
    const res = (await rpc('resources/list')).result.resources;
    expect(res.map((r) => r.uri)).toEqual(['cuong-os://tabellen', 'cuong-os://anleitung/app-entwurf', 'cuong-os://tabelle/kontakte']);
    expect((await rpc('resources/templates/list')).result.resourceTemplates.map((t) => t.uriTemplate)).toContain('cuong-os://tabelle/{tabelle}/eintrag/{id}');
    const guide = (await rpc('resources/read', { uri: 'cuong-os://anleitung/app-entwurf' })).result.contents[0];
    expect([guide.mimeType, guide.text]).toEqual(['text/markdown', '## Format\n```json\n{}\n```']);
    expect(JSON.parse((await rpc('resources/read', { uri: 'cuong-os://tabelle/kontakte' })).result.contents[0].text).felder).toEqual([{ key: 'name' }]);
    expect(JSON.parse((await rpc('resources/read', { uri: 'cuong-os://tabelle/kontakte/eintrag/r1' })).result.contents[0].text).values).toEqual({ name: 'Anna' });
    expect(JSON.parse((await rpc('resources/read', { uri: 'cuong-os://tabelle/kontakte/eintraege' })).result.contents[0].text).echo.options).toEqual({ limit: 50 });
    expect((await rpc('resources/read', { uri: 'cuong-os://tabelle/kontakte/eintrag/r9' })).error).toEqual({ code: -32002, message: 'Eintrag nicht gefunden' });
    expect((await rpc('resources/read', { uri: 'https://boese.example/' })).error.code).toBe(-32002);
    expect((await rpc('prompts/list')).result.prompts.map((p) => p.name)).toEqual(['app_entwerfen', 'app_ergaenzen', 'daten_auswerten', 'eintraege_pflegen']);
    const p1 = (await rpc('prompts/get', { name: 'app_entwerfen', arguments: { beschreibung: 'Lesezeichen sammeln' } })).result;
    expect(p1.messages[0].role).toBe('user');
    expect(p1.messages[0].content.text).toContain('Lesezeichen sammeln');
    expect(p1.messages[0].content.text).toContain('## Format');
    expect((await rpc('prompts/get', { name: 'daten_auswerten', arguments: { tabelle: 'kontakte', frage: 'Wie viele?' } })).result.messages[0].content.text).toContain('eintraege_auflisten');
    expect((await rpc('prompts/get', { name: 'daten_auswerten', arguments: { tabelle: 'kontakte' } })).error).toEqual({ code: -32602, message: 'Argument „frage“ fehlt' });
    expect((await rpc('prompts/get', { name: 'gibt_es_nicht' })).error.code).toBe(-32602);
    const prop = (await rpc('tools/call', { name: 'app_entwurf_vorschlagen', arguments: { entwurf: { name: 'Lesezeichen' }, begruendung: 'Für die Recherche' } })).result;
    expect(JSON.parse(prop.content[0].text)).toMatchObject({ vorschlag: 'p9', status: 'pending', app: 'Lesezeichen' });
    const bad = (await rpc('tools/call', { name: 'app_entwurf_vorschlagen', arguments: { entwurf: { name: 'Kaputt' }, begruendung: 'x' } })).result;
    expect([bad.isError, bad.content[0].text]).toEqual([true, 'Der Entwurf hat noch ein Problem (aidraft.invalid)']);
    expect((await rpc('tools/call', { name: 'app_entwurf_vorschlagen', arguments: { entwurf: { name: 'X' } } })).result.content[0].text).toBe('„begruendung“ fehlt');
    forge.stop = true;
    expect(forge.calls.find((c) => c.method === 'draft_propose')).toEqual({ method: 'draft_propose', draft: { name: 'Lesezeichen' }, reason: 'Für die Recherche', agent: 'mcp' });
  }, 20_000);
  it('MCP: Ergänzung einer bestehenden App (ADR-0081): Struktur lesen, als Ergänzung prüfen und vorschlagen; Prompt und Ressource', async () => {
    const base = await start();
    const forge = fakeForge(base, async (call) => {
      if (call.method === 'app_structure') return call.app === 'Notizen' ? { ok: true, value: { app: 'Notizen', struktur: { name: 'Notizen', tables: [{ name: 'Notizen' }] } } } : { ok: false, error: { code: 'bridge.not_granted', message: 'App „X“ ist nicht freigegeben' } };
      if (call.method === 'draft_guide') return { ok: true, value: 'FORMAT' };
      if (call.method === 'draft_propose') return { ok: true, value: { proposal: { id: 'p7', status: 'pending', tableName: 'Notizen' } } };
      return { ok: true, value: { echo: call } };
    });
    const rpc = async (method, params) => (await (await fetch(`${base}/mcp`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json());
    const tool = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;
    expect(JSON.parse((await tool('app_struktur_lesen', { app: 'Notizen' })).content[0].text).struktur.tables).toEqual([{ name: 'Notizen' }]);
    const denied = await tool('app_struktur_lesen', { app: 'X' });
    expect([denied.isError, denied.content[0].text]).toEqual([true, 'App „X“ ist nicht freigegeben (bridge.not_granted)']);
    expect(JSON.parse((await tool('app_entwurf_pruefen', { entwurf: { tables: [] }, app: 'Notizen' })).content[0].text).echo).toEqual({ method: 'draft_check', draft: { tables: [] }, app: 'Notizen', agent: 'mcp' });
    expect(JSON.parse((await tool('app_ergaenzung_vorschlagen', { app: 'Notizen', entwurf: { tables: [] }, begruendung: 'Status fehlt' })).content[0].text)).toMatchObject({ vorschlag: 'p7', app: 'Notizen' });
    expect((await tool('app_ergaenzung_vorschlagen', { entwurf: {}, begruendung: 'x' })).content[0].text).toBe('„app“ fehlt');
    const prompt = (await rpc('prompts/get', { name: 'app_ergaenzen', arguments: { app: 'Notizen', wunsch: 'Status' } })).result.messages[0].content.text;
    expect(prompt).toContain('app_ergaenzung_vorschlagen');
    expect(prompt).toContain('"tables"');
    expect(prompt).toContain('FORMAT');
    expect(JSON.parse((await rpc('resources/read', { uri: 'cuong-os://app/Notizen/struktur' })).result.contents[0].text).app).toBe('Notizen');
    forge.stop = true;
    expect(forge.calls.find((c) => c.method === 'draft_propose')).toEqual({ method: 'draft_propose', app: 'Notizen', draft: { tables: [] }, reason: 'Status fehlt', agent: 'mcp' });
  }, 20_000);
});
