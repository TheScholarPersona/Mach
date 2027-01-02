/* global self, caches, fetch, setTimeout, Response */
/**
 * CUONG OS – Service Worker des Anwendungsservers (ADR-0115), ausgeliefert als /cuong-os-sw.js.
 * Zeigt Mitteilungen an, öffnet beim Antippen die passende Stelle und zeigt ohne Server eine kurze Hinweisseite.
 * Er speichert keine Daten. Die Seite meldet ihn erst an, wenn jemand Mitteilungen einschaltet.
 */
'use strict';

const WAIT_MS = 10_000;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Seitenkopien aus einem früheren Betrieb als Einzeldatei an derselben Adresse (ADR-0098)
      for (const name of await caches.keys()) if (name.startsWith('cuong-os-offline-')) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('push', (event) => {
  let n = null;
  try {
    n = event.data.json().notification;
  } catch {
    /* unlesbar: trotzdem etwas anzeigen – Safari beendet sonst nach einigen Malen die Zustellung */
  }
  n ||= {};
  event.waitUntil(self.registration.showNotification(n.title || 'CUONG OS', { body: n.body, tag: n.tag, lang: n.lang, icon: '/cuong-os-icon-192.png', data: { navigate: n.navigate } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.navigate || '/', self.location.origin);
  const hash = url.origin === self.location.origin ? url.hash : '';
  event.waitUntil(
    (async () => {
      const pages = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => c.frameType === 'top-level');
      const page = pages.find((c) => c.focused) || pages[0];
      if (!page) return self.clients.openWindow(`/${hash}`);
      page.postMessage({ cuongZiel: hash });
      return page.focus();
    })(),
  );
});

/** Hinweisseite statt der leeren Fehlerseite; als Web-App auf dem iPhone gäbe es dort keinen Weg zurück. */
function unreachable() {
  const de = self.navigator.language.toLowerCase().startsWith('de');
  const t = de
    ? ['Server nicht erreichbar', 'Läuft der Rechner mit dem CUONG-OS-Server? Ist dieses Gerät im selben Netz, zum Beispiel über Tailscale?', 'Erneut versuchen']
    : ['Server not reachable', 'Is the computer with the CUONG OS server running? Is this device on the same network, for example through Tailscale?', 'Try again'];
  return new Response(
    `<!doctype html><html lang="${de ? 'de' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="light dark"><title>CUONG OS</title>
<style>:root{--bg:#f7f7f5;--text:#262c3d;--link:#121f4b}@media (prefers-color-scheme:dark){:root{--bg:#0b1433;--text:#f7f7f5;--link:#b9b0e6}}body{margin:0;min-height:100vh;display:grid;align-items:center;background:var(--bg);color:var(--text);font:16px/1.5 Helvetica,Arial,sans-serif}main{max-width:30rem;padding:2rem}h1{font:400 1.75rem/1.2 Georgia,serif;margin:0 0 1rem}a{display:inline-block;margin-top:1rem;padding:.75rem 1.25rem;border:1px solid;color:var(--link);text-decoration:none}</style></head>
<body><main><h1>${t[0]}</h1><p>${t[1]}</p><a href="/">${t[2]}</a></main></body></html>`,
    { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" } },
  );
}

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  const late = new Promise((resolve) => setTimeout(() => resolve(unreachable()), WAIT_MS));
  event.respondWith(Promise.race([fetch(event.request).catch(unreachable), late]));
});
