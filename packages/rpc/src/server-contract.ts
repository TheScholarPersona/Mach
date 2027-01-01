/** Absprachen zwischen Anwendungsserver und Oberfläche (ADR-0113), außerhalb der eigentlichen RPC-Aufrufe. */

/** Der Server setzt `<meta name="cuong-os-server">` in die ausgelieferte Seite; daran erkennt sie den Server-Betrieb. */
export const SERVER_META = 'cuong-os-server';

export const SERVER_PATHS = {
  status: '/_cuong/status',
  setup: '/_cuong/setup',
  login: '/_cuong/login',
  logout: '/_cuong/logout',
  password: '/_cuong/password',
  rpc: '/_cuong/rpc',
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
