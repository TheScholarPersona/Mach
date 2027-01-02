import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify, type ECDH } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import type { PushState } from '@forge/rpc';
import { createAppleBridge, MemoryStore } from '../../../tools/forge-apple/apple-bridge.mjs';
import { encryptPush, isPushService, Vapid } from '../src/web-push.ts';
import { newDir, open, start } from './start.ts';

/** Mitteilungen und Apple-Abgleich bei geschlossenem CUONG OS (ADR-0115): Mittwoch, 13. Januar 2027, Ortszeit. */
const at = (h: number, m = 0, d = 13) => new Date(2027, 0, d, h, m).getTime();
const b64 = (s: string) => Buffer.from(s, 'base64url');

/** Gegenseite: entschlüsselt wie ein Browser (RFC 8291 §3.3). */
function decrypt(body: Buffer, ecdh: ECDH, auth: Buffer): string {
  const salt = body.subarray(0, 16);
  const sender = body.subarray(21, 21 + body[20]!);
  const sealed = body.subarray(21 + body[20]!);
  const derive = (key: Uint8Array, using: Uint8Array, info: Uint8Array | string, n: number) => Buffer.from(hkdfSync('sha256', key, using, info, n));
  const ikm = derive(ecdh.computeSecret(sender), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender]), 32);
  const d = createDecipheriv('aes-128-gcm', derive(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), derive(ikm, salt, 'Content-Encoding: nonce\0', 12));
  d.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]);
  expect(plain.at(-1)).toBe(2); // Ende des letzten Abschnitts
  return plain.subarray(0, -1).toString('utf8');
}

interface Got {
  browser: string;
  headers: IncomingHttpHeaders;
  message: { web_push: number; notification: { title: string; body: string; navigate: string; tag: string; lang: string } };
}

/** Push-Dienst mit Browsern dahinter; `answer` bestimmt die Antwort je Browser. */
async function pushService() {
  const keys = new Map<string, { ecdh: ECDH; auth: Buffer }>();
  const got: Got[] = [];
  const answer = new Map<string, { status: number; headers?: Record<string, string>; body?: string }>();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const browser = req.url!.slice(1);
      const k = keys.get(browser)!;
      const a = answer.get(browser) ?? { status: 201 };
      if (a.status < 300) got.push({ browser, headers: req.headers, message: JSON.parse(decrypt(Buffer.concat(chunks), k.ecdh, k.auth)) as Got['message'] });
      res.writeHead(a.status, a.headers).end(a.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  open.push(() => new Promise((r) => void server.close(() => r())));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  /** Was `pushManager.subscribe` der Seite liefert. */
  const subscribe = (browser: string) => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const auth = randomBytes(16);
    keys.set(browser, { ecdh, auth });
    return { endpoint: `${origin}/${browser}`, p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') };
  };
  return { origin, got, answer, subscribe, titles: () => got.splice(0).map((g) => `${g.browser}: ${g.message.notification.title}`) };
}

/** Server mit Uhr, Push-Dienst und einer App mit Terminen (aus dem Apple-Abgleich). */
async function setup(begin = at(9)) {
  let now = begin;
  const clock = () => now;
  const push = await pushService();
  const store = new MemoryStore(undefined, clock);
  const mac = createAppleBridge({ token: 'apple-test-schluessel-0123456789', store });
  await new Promise<void>((r) => mac.listen(0, '127.0.0.1', () => r()));
  open.push(() => new Promise((r) => void mac.close(() => r())));
  const s = await start(newDir(), { now: clock, pushService: push.origin });
  const me = await s.setup();
  const ok = async (p: Promise<any>) => {
    const r = await p;
    if (!r.ok) throw new Error(r.error.message);
    return r.value;
  };
  await ok(me.call('setAppleSettings', { url: `http://127.0.0.1:${(mac.address() as AddressInfo).port}`, token: 'apple-test-schluessel-0123456789', enabled: true }));
  const { links } = await ok(me.call('connectApple', { kind: 'event', listId: 'cal-privat' }));
  const link = links[0] as { appId: string; tableId: string; fields: Record<string, string> };
  const event = async (title: string, from: number) => {
    const r = await me.call('create', link.appId, link.tableId, { [link.fields.title!]: title, [link.fields.start!]: new Date(from).toISOString() }, `op-${title}`);
    if (!r.ok) throw new Error(r.error.message);
    return r.record as { id: string };
  };
  const send = (d: { cookie: string }, path: string, body: unknown) => s.post(`/_cuong/push${path}`, body, { cookie: d.cookie });
  const state = async (d = me) => (await (await fetch(`${s.base}/_cuong/push`, { headers: { cookie: d.cookie } })).json()) as PushState;
  /** So meldet die Seite ihr Gerät an. */
  const register = async (d: { cookie: string }, name: string, sub: object, id: string | null = null) => {
    const r = await send(d, '/device', { id, name, lang: 'de', ...sub });
    return (await r.json()) as { ok: boolean; id: string | null; error?: { code: string } };
  };
  return { ...s, me, push, store, link, event, send, state, register, clock, go: (ms: number) => (now = ms) };
}

describe('Web Push (RFC 8291, RFC 8292)', () => {
  it('verschlüsselt das Beispiel aus RFC 8291 Byte für Byte gleich', () => {
    const body = encryptPush(
      'When I grow up, I want to be a watermelon',
      { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      { salt: b64('DGv6ra1nlYgDCS1FRnbzlw'), privateKey: b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') },
    );
    expect(body.toString('base64url')).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('lehnt unbrauchbare Schlüssel und zu lange Texte ab', () => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const good = { p256dh: ecdh.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') };
    expect(encryptPush('x'.repeat(3993), good)).toHaveLength(4096);
    expect(() => encryptPush('x'.repeat(3994), good)).toThrow('zu lang');
    for (const bad of [{ ...good, auth: 'AAAA' }, { ...good, p256dh: 'AAAA' }, { ...good, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url') }]) expect(() => encryptPush('x', bad)).toThrow();
  });

  it('Ausweis: gültige Signatur, Herkunft des Push-Dienstes, höchstens ein Tag, nicht ständig neu', () => {
    let now = at(9);
    const jwk = Vapid.newKey();
    const v = new Vapid(jwk, 'mailto:test@example.com', () => now);
    const read = (endpoint: string) => {
      const [, t, k] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(v.authorization(endpoint))!;
      const [head, claims, signature] = t!.split('.') as [string, string, string];
      const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: jwk.x!, y: jwk.y! }, format: 'jwk' });
      expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, b64(signature))).toBe(true);
      expect(k).toBe(v.publicKey);
      expect(b64(k!)).toHaveLength(65);
      expect(JSON.parse(b64(head).toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
      return { token: t, ...(JSON.parse(b64(claims).toString()) as { aud: string; exp: number; sub: string }) };
    };
    const a = read('https://web.push.apple.com/QAbc');
    expect(a).toMatchObject({ aud: 'https://web.push.apple.com', sub: 'mailto:test@example.com' });
    expect(a.exp * 1000 - now).toBeLessThanOrEqual(86_400_000);
    expect(read('https://fcm.googleapis.com/fcm/send/x').aud).toBe('https://fcm.googleapis.com');
    now += 5 * 3_600_000;
    expect(read('https://web.push.apple.com/anderes').token).toBe(a.token);
    now += 2 * 3_600_000;
    expect(read('https://web.push.apple.com/QAbc').exp).toBeGreaterThan(a.exp);
  });

  it('nur bekannte Push-Dienste über https', () => {
    for (const good of ['https://web.push.apple.com/QAbc', 'https://fcm.googleapis.com/fcm/send/x:y', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect(isPushService(good), good).toBe(true);
    for (const bad of ['http://web.push.apple.com/x', 'https://push.apple.com.boese.example/x', 'https://boesepush.apple.com/x', 'https://web.push.apple.com:8443/x', 'https://a@web.push.apple.com/x', 'https://127.0.0.1/x', 'https://[::1]/x', 'https://googleapis.com/x', 'file:///etc/passwd', 'x']) expect(isPushService(bad), bad).toBe(false);
    expect(isPushService('http://127.0.0.1:9/x', 'http://127.0.0.1:9')).toBe(true);
    expect(isPushService('http://127.0.0.1:8/x', 'http://127.0.0.1:9')).toBe(false);
  });
});

describe('Mitteilungen vom Server (ADR-0115)', () => {
  it('Gerät einschalten, Testmitteilung an genau dieses Gerät, verschlüsselt und mit Ziel', async () => {
    const x = await setup(at(23)); // auch in der Ruhezeit
    const before = await x.state();
    expect(before).toMatchObject({ devices: [], problem: null, settings: { eventLead: 15, overviewAt: '07:00' }, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    const phone = await x.register(x.me, 'iPhone', x.push.subscribe('iphone'));
    await x.register(x.me, 'Mac', x.push.subscribe('mac'));
    expect(phone).toEqual({ ok: true, id: expect.stringMatching(/^[\w-]{16}$/) });
    expect((await x.send(x.me, '/test', { id: phone.id })).status).toBe(200);
    await expect.poll(() => x.push.got.length).toBe(1);
    const { browser, headers, message } = x.push.got[0]!;
    expect(browser).toBe('iphone');
    expect(headers).toMatchObject({ ttl: '120', urgency: 'high', 'content-encoding': 'aes128gcm', authorization: expect.stringContaining(`k=${before.publicKey}`) });
    expect(headers.topic).toMatch(/^[\w-]{32}$/);
    expect(message).toEqual({ web_push: 8030, notification: { title: 'Mitteilungen funktionieren', body: 'Vom Server gesendet um 23:00:00 Uhr', navigate: `${x.base}/#ziel=settings`, tag: headers.topic, lang: 'de' } });
    await expect.poll(async () => (await x.state()).devices.map((d) => [d.name, d.paused, d.lastOkAt, d.error])).toEqual([['iPhone', false, new Date(at(23)).toISOString(), null], ['Mac', false, null, null]]);
    expect((await x.send(x.me, '/test', { id: 'fremd' })).status).toBe(400);
  });

  it('Termin 15 Minuten vorher an alle Geräte, genau einmal – auch über einen Neustart; Antippen führt zum Eintrag', async () => {
    const x = await setup();
    await x.register(x.me, 'iPhone', x.push.subscribe('iphone'));
    await x.register(x.me, 'Mac', x.push.subscribe('mac'));
    const rec = await x.event('Zahnarzt', at(14, 30));
    await x.notifier.tick();
    x.go(at(14, 15));
    await x.notifier.tick();
    expect(x.push.got.map((g) => g.message.notification)).toEqual(Array(2).fill({ title: 'Zahnarzt', body: 'Termin um 14:30 Uhr · Kalender & Erinnerungen', navigate: `${x.base}/#ziel=record/${x.link.appId}/${x.link.tableId}/${rec.id}`, tag: expect.any(String), lang: 'de' }));
    expect(x.push.got[0]!.headers.ttl).toBe(String(20 * 60)); // bis fünf Minuten nach Beginn
    expect(x.push.titles().sort()).toEqual(['iphone: Zahnarzt', 'mac: Zahnarzt']);
    await x.notifier.tick();
    await x.close();
    x.go(at(14, 16));
    const again = await start(x.dir, { now: x.clock, pushService: x.push.origin });
    await again.notifier.tick();
    expect(x.push.titles()).toEqual([]);
  }, 20_000);

  it('Push-Dienst gestört: die Nachricht wartet – auch über einen Neustart – und kommt dann einmal; der Grund steht beim Gerät', async () => {
    const x = await setup();
    await x.register(x.me, 'iPhone', x.push.subscribe('iphone'));
    await x.register(x.me, 'Mac', x.push.subscribe('mac'));
    await x.event('Zahnarzt', at(14, 30));
    x.push.answer.set('iphone', { status: 403, body: '{"reason":"BadJwtToken"}' });
    x.go(at(14, 15));
    await x.notifier.tick();
    expect(x.push.titles()).toEqual(['mac: Zahnarzt']);
    expect((await x.state()).devices.map((d) => d.error)).toEqual(['Push-Dienst antwortet mit 403: {"reason":"BadJwtToken"}', null]);
    await x.close();
    x.push.answer.set('iphone', { status: 429, headers: { 'retry-after': '240' } });
    x.go(at(14, 16));
    const again = await start(x.dir, { now: x.clock, pushService: x.push.origin });
    await again.notifier.tick();
    x.push.answer.clear();
    x.go(at(14, 19)); // der Dienst hat vier Minuten verlangt
    await again.notifier.tick();
    expect(x.push.titles()).toEqual([]);
    x.go(at(14, 20));
    await again.notifier.tick();
    await again.notifier.tick();
    expect(x.push.titles()).toEqual(['iphone: Zahnarzt']);
  }, 20_000);

  it('Verfallenes wird nicht mehr verschickt, zu Großes verworfen', async () => {
    const x = await setup();
    await x.register(x.me, 'iPhone', x.push.subscribe('iphone'));
    await x.event('Vorbei', at(10));
    await x.event('Nicht annehmbar', at(12));
    x.push.answer.set('iphone', { status: 500 });
    x.go(at(9, 45));
    await x.notifier.tick();
    x.push.answer.clear();
    x.go(at(10, 5));
    await x.notifier.tick();
    expect(x.push.titles()).toEqual([]);
    x.push.answer.set('iphone', { status: 413 });
    x.go(at(11, 45));
    await x.notifier.tick();
    x.push.answer.clear();
    x.go(at(11, 50));
    await x.notifier.tick();
    expect(x.push.titles()).toEqual([]);
    expect((await x.state()).devices[0]!.error).toBe('Push-Dienst antwortet mit 413');
  }, 20_000);

  it('Zustellung ruht nach Abmelden, Passwortänderung und Abmeldung beim Push-Dienst; die nächste Anmeldung setzt sie fort', async () => {
    const x = await setup();
    const tablet = await x.login();
    const sub = x.push.subscribe('iphone');
    const phone = await x.register(x.me, 'iPhone', sub);
    const pad = await x.register(tablet, 'iPad', x.push.subscribe('ipad'));
    const paused = async () => (await x.state()).devices.filter((d) => d.paused).map((d) => d.name);

    await x.post('/_cuong/password', { current: 'ein langes Passwort', next: 'noch ein Passwort' }, { cookie: x.me.cookie });
    expect(await paused()).toEqual(['iPad']);
    await x.event('Nur iPhone', at(10));
    x.go(at(9, 45));
    await x.notifier.tick();
    expect(x.push.titles()).toEqual(['iphone: Nur iPhone']);

    x.push.answer.set('iphone', { status: 410 });
    await x.event('Kommt nirgends an', at(11));
    x.go(at(10, 45));
    await x.notifier.tick();
    expect(await paused()).toEqual(['iPhone', 'iPad']);
    x.push.answer.clear();

    // iPhone öffnet CUONG OS wieder: neue Empfangsadresse, gleiche Kennung; Verpasstes kommt nicht nach
    expect((await x.register(x.me, 'iPhone', x.push.subscribe('iphone-neu'), phone.id)).id).toBe(phone.id);
    expect(await paused()).toEqual(['iPad']);
    await x.notifier.tick();
    expect(x.push.titles()).toEqual([]);

    const again = await x.post('/_cuong/login', { password: 'noch ein Passwort' });
    const cookie = again.headers.get('set-cookie')!.split(';')[0]!;
    await x.register({ cookie }, 'iPad', x.push.subscribe('ipad'), pad.id);
    expect(await paused()).toEqual([]);
    await x.post('/_cuong/logout', {}, { cookie });
    expect(await paused()).toEqual(['iPad']);
  }, 20_000);

  it('Gerät von einem anderen aus entfernen: Es bekommt nichts mehr und erfährt es beim nächsten Öffnen', async () => {
    const x = await setup();
    const sub = x.push.subscribe('iphone');
    const phone = await x.register(x.me, 'iPhone', sub);
    expect((await x.send(x.me, '/remove', { id: phone.id })).status).toBe(200);
    expect((await x.state()).devices).toEqual([]);
    expect(await x.register(x.me, 'iPhone', sub, phone.id)).toEqual({ ok: true, id: null });
    // Derselbe Browser schaltet zweimal ein (Kennung verloren): ein Eintrag, nicht zwei
    await x.register(x.me, 'iPhone', sub);
    await x.register(x.me, 'iPhone', sub);
    expect((await x.state()).devices).toHaveLength(1);
  });

  it('Werte gelten sofort und nach einem Neustart; „ohne Inhalt“ verschickt keine Titel', async () => {
    const x = await setup();
    await x.register(x.me, 'iPhone', x.push.subscribe('iphone'));
    await x.send(x.me, '/settings', { private: true, eventLead: 60, overviewAt: 'morgens' });
    expect((await x.state()).settings).toMatchObject({ private: true, eventLead: 60, overviewAt: '07:00' });
    await x.event('Geheimes Treffen', at(11));
    x.go(at(10));
    await x.notifier.tick();
    expect(x.push.got.map((g) => [g.message.notification.title, g.message.notification.body])).toEqual([['Termin um 11:00 Uhr', '']]);
    const file = readFileSync(join(x.dir, 'mitteilungen.json'), 'utf8');
    expect(file).not.toContain('Geheimes');
    expect(statSync(join(x.dir, 'mitteilungen.json')).mode & 0o077).toBe(0);
    await x.close();
    const again = await start(x.dir, { now: x.clock, pushService: x.push.origin });
    expect(again.notifier.view('local').settings).toMatchObject({ private: true, eventLead: 60 });
  });

  it('nur mit Anmeldung, nur von der eigenen Seite, nur bekannte Push-Dienste und gültige Schlüssel', async () => {
    const x = await setup();
    const sub = x.push.subscribe('iphone');
    expect((await fetch(`${x.base}/_cuong/push`)).status).toBe(401);
    for (const path of ['device', 'remove', 'settings', 'test']) {
      expect((await x.post(`/_cuong/push/${path}`, {})).status, path).toBe(401);
      expect((await x.post(`/_cuong/push/${path}`, {}, { cookie: x.me.cookie, origin: 'https://boese.example' })).status, path).toBe(403);
    }
    expect((await x.register(x.me, 'iPhone', { ...sub, endpoint: 'http://192.168.1.1/admin' })).error?.code).toBe('push.service');
    expect((await x.register(x.me, 'iPhone', { ...sub, p256dh: 'AAAA' })).error?.code).toBe('push.keys');
    expect((await x.register(x.me, 'iPhone', { ...sub, auth: 7 })).error?.code).toBe('http.400');
    expect((await x.register(x.me, '', sub)).error?.code).toBe('http.400');
    expect((await x.state()).devices).toEqual([]);
    for (let i = 0; i < 20; i++) expect((await x.register(x.me, `Gerät ${i}`, x.push.subscribe(`b${i}`))).ok).toBe(true);
    expect((await x.register(x.me, 'eines zu viel', sub)).error?.code).toBe('push.devices');
  });

  it('unlesbare Datei: liegt beiseite, der Server startet und Mitteilungen lassen sich neu einschalten', async () => {
    const dir = newDir();
    const first = await start(dir);
    await first.close();
    writeFileSync(join(dir, 'mitteilungen.json'), '{"version":1,');
    const s = await start(dir);
    expect(existsSync(join(dir, 'mitteilungen.json.unlesbar'))).toBe(true);
    expect(s.notifier.view('local').devices).toEqual([]);
    expect(readdirSync(dir)).toContain('mitteilungen.json');
  });
});

describe('Arbeit ohne geöffnete Seite (ADR-0115)', () => {
  it('Termin vom iPhone: Der Server holt ihn aus Apple Kalender und meldet ihn, ohne dass eine Seite offen ist', async () => {
    const x = await setup();
    await x.register(x.me, 'iPhone', x.push.subscribe('iphone'));
    x.store.put('event', 'cal-privat', { title: 'Elternabend', allDay: false, start: new Date(at(19, 30)).toISOString(), end: new Date(at(21)).toISOString() });
    await x.background.tick();
    const rows = await x.me.call('query', x.link.appId, { tableId: x.link.tableId, limit: 10 });
    expect(rows.records.map((r: { values: Record<string, unknown> }) => r.values[x.link.fields.title!])).toEqual(['Elternabend']);
    x.go(at(19, 15));
    await x.background.tick();
    expect(x.push.titles()).toEqual(['iphone: Elternabend']);
  });

  it('gleicht alle fünf Minuten ab und nur, wenn der Abgleich eingeschaltet ist', async () => {
    const x = await setup();
    const last = async () => (await x.me.call('appleSettings')).lastReport?.at ?? null;
    await x.background.tick();
    const first = await last();
    expect(first).toBe(new Date(at(9)).toISOString());
    x.go(at(9, 4));
    await x.background.tick();
    expect(await last()).toBe(first);
    x.go(at(9, 5));
    await x.background.tick();
    const second = await last();
    expect(second).toBe(new Date(at(9, 5)).toISOString());
    const s = await x.me.call('appleSettings');
    await x.me.call('setAppleSettings', { url: s.url, enabled: false });
    x.go(at(9, 30));
    await x.background.tick();
    expect(await last()).toBe(second);
    expect((await x.me.call('appleSettings')).lastError).toBeUndefined();
  });

  it('liefert Manifest, Symbole und Service Worker auch ohne Anmeldung', async () => {
    const s = await start();
    const m = await fetch(`${s.base}/manifest.webmanifest`);
    expect(m.headers.get('content-type')).toBe('application/manifest+json');
    const manifest = (await m.json()) as { display: string; start_url: string; icons: { src: string; sizes: string }[] };
    expect(manifest).toMatchObject({ display: 'standalone', start_url: '/' });
    for (const i of manifest.icons) {
      const png = Buffer.from(await (await fetch(s.base + i.src)).arrayBuffer());
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`).toBe(i.sizes);
    }
    const w = await fetch(`${s.base}/cuong-os-sw.js`);
    expect(w.headers.get('content-type')).toMatch(/^text\/javascript/);
    expect(w.headers.get('cache-control')).toBe('no-cache');
    const source = await w.text();
    expect(() => new Script(source)).not.toThrow();
    expect(source).toContain("addEventListener('push'");
  });
});
