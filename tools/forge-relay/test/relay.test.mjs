// Tests des REST-Relays (Stufe R2) – mit einer nachgebildeten CUONG-OS-Seite, die Aufträge abholt und beantwortet.
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createRelay } from '../relay.mjs';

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
      const r = await fetch(`${base}/_forge/next`, { headers: auth });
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
});
