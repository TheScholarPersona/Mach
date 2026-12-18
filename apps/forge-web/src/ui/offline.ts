/**
 * Offline-Start (ADR-0098): meldet beim Start den Service Worker `cuong-os-sw.js` aus demselben Ordner an.
 * Er hält nur die Seite selbst als Kopie vor; die Daten liegen wie bisher im OPFS. Fehlt die Datei, läuft alles wie vorher.
 */
import { OFFLINE_WORKER_FILE, type OfflineState } from '@forge/app-service';

type Registered = 'registered' | 'missing' | 'unavailable';
let started: Promise<Registered> | null = null;

/** Adresse der Seite ohne Anfrage und Anker – derselbe Schlüssel wie im Worker. */
function pageKey(href: string): string {
  const u = new URL(href);
  u.hash = '';
  u.search = '';
  return u.href;
}

async function register(): Promise<Registered> {
  if (!('serviceWorker' in navigator) || !window.isSecureContext || location.protocol === 'file:') return 'unavailable';
  try {
    await navigator.serviceWorker.register(OFFLINE_WORKER_FILE, { scope: './', updateViaCache: 'none' });
    return 'registered';
  } catch {
    return 'missing';
  }
}

/** Einmal beim Start aufrufen (nicht im Runner); blockiert nichts. */
export function startOffline(): void {
  started ??= register();
}

export async function offlineState(): Promise<OfflineState> {
  // Antwortet die Anmeldung nicht (z. B. blockiert), hängt der Systemzustand nicht: dann gilt „wird angelegt“.
  const late = new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), 3000));
  const r = await Promise.race([started ?? Promise.resolve<Registered>('unavailable'), late]);
  if (r === 'late') return 'pending';
  if (r !== 'registered') return r;
  try {
    return (await caches.match(pageKey(location.href))) ? 'ready' : 'pending';
  } catch {
    return 'pending';
  }
}
