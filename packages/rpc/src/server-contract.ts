/** Absprachen zwischen Anwendungsserver und Oberfläche (ADR-0113), außerhalb der eigentlichen RPC-Aufrufe. */
import type { NotifyLang, NotifySettings } from '@forge/app-service';

/** Der Server setzt `<meta name="cuong-os-server">` in die ausgelieferte Seite; daran erkennt sie den Server-Betrieb. */
export const SERVER_META = 'cuong-os-server';

export const SERVER_PATHS = {
  status: '/_cuong/status',
  setup: '/_cuong/setup',
  login: '/_cuong/login',
  logout: '/_cuong/logout',
  password: '/_cuong/password',
  rpc: '/_cuong/rpc',
  // Mitteilungen (ADR-0115)
  push: '/_cuong/push',
  pushDevice: '/_cuong/push/device',
  pushRemove: '/_cuong/push/remove',
  pushSettings: '/_cuong/push/settings',
  pushTest: '/_cuong/push/test',
} as const;

export interface ServerStatus {
  server: 'cuong-os-server';
  version: string;
  /** Noch kein Passwort vergeben – Einrichtung mit dem Code aus dem Server-Fenster. */
  needsSetup: boolean;
  loggedIn: boolean;
  /** Nur angemeldet: Stand der täglichen Backups im Datenordner des Servers. */
  autoBackup?: { lastAt: string | null; error: string | null };
}

/** So meldet die Seite ihr Gerät an: beim Einschalten ohne, danach bei jedem Start mit seiner Kennung. */
export interface PushRegistration {
  id: string | null;
  name: string;
  lang: NotifyLang;
  /** Aus `PushSubscription`, Schlüssel als base64url. */
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Antwort: die Kennung des Geräts, oder null – es wurde inzwischen von einem anderen Gerät aus entfernt. */
export interface PushRegistered {
  ok: true;
  id: string | null;
}

export interface PushDevice {
  id: string;
  name: string;
  /** Zustellung ruht, bis CUONG OS auf dem Gerät wieder angemeldet geöffnet wird. */
  paused: boolean;
  addedAt: string;
  lastOkAt: string | null;
  /** Grund, falls der letzte Versand scheiterte. */
  error: string | null;
}

export interface PushState {
  /** Öffentlicher Schlüssel des Servers (base64url) für `pushManager.subscribe`. */
  publicKey: string;
  settings: NotifySettings;
  devices: PushDevice[];
  /** Uhr und Zeitzone des Servers; danach richten sich alle Zeiten. */
  now: string;
  timeZone: string;
  /** Grund, falls sich zuletzt nicht alles Fällige ermitteln ließ. */
  problem: string | null;
}
