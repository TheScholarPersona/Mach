/* global self, caches, fetch, setTimeout */
/**
 * CUONG OS – Offline-Start (ADR-0098). Liegt als `cuong-os-sw.js` neben `cuong-os.html` (gleiche Adresse, gleicher Ordner).
 *
 * Aufgabe: Die HTML-Seite selbst im Browser vorhalten, damit CUONG OS auch ohne Netz startet (z. B. iPhone ohne Verbindung
 * zum Mac mini). Die Daten liegen ohnehin im Browserspeicher (OPFS); nur die Seite musste bisher aus dem Netz kommen.
 *
 * Regeln:
 *  - Nur Seiten (*.html) derselben Herkunft im eigenen Ordner; alles andere (Sync, Relay, Netz-Freigaben) bleibt unberührt.
 *  - Netz zuerst: Mit Verbindung kommt immer die aktuelle Datei und ersetzt die Kopie (Updates wie bisher: Datei ersetzen).
 *  - Ohne Netz, bei Fehlern oder nach WAIT_MS ohne Antwort: die zuletzt gespeicherte Kopie.
 *  - Keine Daten, keine Abrufe fremder Adressen, keine Zählung.
 */
'use strict';

const CACHE = 'cuong-os-offline-1';
const PREFIX = 'cuong-os-offline-';
const WAIT_MS = 4000;

/** Schlüssel einer Seite: Adresse ohne Anfrage und Anker (#forge-runner ist dieselbe Datei). */
function pageKey(url) {
  const u = new URL(url);
  u.hash = '';
  u.search = '';
  return u.href;
}

function isPage(url) {
  const u = new URL(url);
  return u.origin === self.location.origin && u.href.startsWith(self.registration.scope) && /\.html?$/i.test(u.pathname);
}

/** Nur vollständige, eigene HTML-Antworten werden gespeichert (keine Weiterleitung, kein Fehler). */
function usable(res) {
  return !!res && res.ok && res.status === 200 && res.type === 'basic' && !res.redirected && /text\/html/i.test(res.headers.get('content-type') || '');
}

async function load(key) {
  const res = await fetch(key, { cache: 'no-cache', credentials: 'same-origin' });
  if (usable(res)) {
    const c = await caches.open(CACHE);
    await c.put(key, res.clone());
  }
  return res;
}

async function respond(event) {
  const key = pageKey(event.request.url);
  const network = load(key);
  // Läuft das Netz länger als die Wartezeit, wird die Kopie trotzdem im Hintergrund aktualisiert.
  event.waitUntil(network.then(() => undefined, () => undefined));
  const cached = await caches.match(key, { cacheName: CACHE });
  if (!cached) return network; // erster Start: nur das Netz
  const late = new Promise((resolve) => setTimeout(() => resolve(null), WAIT_MS));
  const first = await Promise.race([network.then((r) => (usable(r) ? r : cached), () => cached), late]);
  return first || cached;
}

self.addEventListener('install', (event) => {
  // Die Seite, die den Worker gerade anmeldet, ist noch nicht über ihn geladen – sie wird hier einmal gespeichert.
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const keys = [...new Set(wins.map((w) => w.url).filter(isPage).map(pageKey))];
      for (const key of keys) {
        try {
          await load(key);
        } catch {
          /* ohne Netz: beim nächsten Start mit Netz */
        }
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const r = event.request;
  if (r.method !== 'GET' || !isPage(r.url)) return;
  event.respondWith(respond(event));
});
