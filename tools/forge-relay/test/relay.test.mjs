// Tests des REST-Relays (Stufe R2) – mit einer nachgebildeten CUONG-OS-Seite, die Aufträge abholt und beantwortet.
import { afterEach, describe, expect, it } from 'vitest';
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
});
