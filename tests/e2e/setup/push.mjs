/* global window, self, localStorage, atob, btoa */
// Push-Dienst für die E2E-Tests (ADR-0115): Er nimmt verschlüsselte Nachrichten an wie der von Apple oder Google. Chromium hat im
// Test keine Verbindung zu einem echten Dienst; deshalb liefert `pushManager.subscribe` der Seite eine Adresse von hier, und die
// entschlüsselte Nachricht kommt über die Entwicklerwerkzeuge in den Service Worker.
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { Buffer } from 'node:buffer';

/** Entschlüsselt wie ein Browser (RFC 8291 §3.3). */
function decrypt(body, { ecdh, auth }) {
  const salt = body.subarray(0, 16);
  const sender = body.subarray(21, 21 + body[20]);
  const sealed = body.subarray(21 + body[20]);
  const derive = (key, using, info, n) => Buffer.from(hkdfSync('sha256', key, using, info, n));
  const ikm = derive(ecdh.computeSecret(sender), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender]), 32);
  const d = createDecipheriv('aes-128-gcm', derive(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), derive(ikm, salt, 'Content-Encoding: nonce\0', 12));
  d.setAuthTag(sealed.subarray(-16));
  return Buffer.concat([d.update(sealed.subarray(0, -16)), d.final()]).subarray(0, -1).toString('utf8');
}

/** Ersetzt in der Seite, was sonst der Push-Dienst des Browsers beantwortet; die Anmeldung übersteht wie echt ein Neuladen. */
function stub({ endpoint, p256dh, auth }) {
  if (!window.PushManager) return; // ohne https gibt es ihn nicht
  const KEY = 'e2e.push';
  const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const make = (key) => ({
    endpoint,
    options: { applicationServerKey: bytes(key).buffer },
    getKey: (name) => bytes(name === 'auth' ? auth : p256dh).buffer,
    unsubscribe: async () => (localStorage.removeItem(KEY), true),
  });
  window.PushManager.prototype.subscribe = async (o) => {
    const key = btoa(String.fromCharCode(...o.applicationServerKey));
    localStorage.setItem(KEY, key);
    return make(key);
  };
  window.PushManager.prototype.getSubscription = async () => (localStorage.getItem(KEY) ? make(localStorage.getItem(KEY)) : null);
}

export async function startPushService() {
  const browsers = new Map();
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const b = browsers.get(req.url);
      b?.got.push(JSON.parse(decrypt(Buffer.concat(chunks), b)).notification);
      res.writeHead(b ? 201 : 410).end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  return {
    origin,
    stop: () => new Promise((r) => server.close(r)),
    /** Bereitet ein Gerät vor (vor dem ersten Laden) und liefert seine Empfangsseite. */
    async connect(ctx) {
      const ecdh = createECDH('prime256v1');
      ecdh.generateKeys();
      const auth = randomBytes(16);
      const path = `/${randomBytes(8).toString('hex')}`;
      const got = [];
      browsers.set(path, { ecdh, auth, got });
      await ctx.grantPermissions(['notifications']);
      await ctx.addInitScript(stub, { endpoint: origin + path, p256dh: ecdh.getPublicKey('base64'), auth: auth.toString('base64') });
      const shown = async () => (await ctx.serviceWorkers()[0]?.evaluate(() => self.registration.getNotifications().then((l) => l.map((n) => ({ title: n.title, body: n.body, tag: n.tag }))))) ?? [];
      return {
        /** Vom Server verschickte Mitteilungen, entschlüsselt. */
        got,
        /** Stellt eine davon zu, während `page` offen ist; liefert, was der Browser dann anzeigt. */
        async deliver(page, notification) {
          const cdp = await ctx.newCDPSession(page);
          const registration = new Promise((r) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations.filter((x) => !x.isDeleted).forEach(r)));
          await cdp.send('ServiceWorker.enable');
          const { registrationId, scopeURL } = await registration;
          await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(scopeURL).origin, registrationId, data: JSON.stringify({ web_push: 8030, notification }) });
          for (let i = 0; i < 100 && !(await shown()).length; i++) await page.waitForTimeout(50);
          await cdp.detach();
          return shown();
        },
        /** Tippt die angezeigte Mitteilung an. */
        tap: () =>
          ctx.serviceWorkers()[0].evaluate(async () => {
            const [notification] = await self.registration.getNotifications();
            self.dispatchEvent(new self.NotificationEvent('notificationclick', { notification }));
          }),
      };
    },
  };
}
