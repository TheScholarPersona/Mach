/**
 * RPC über HTTP zum Anwendungsserver (ADR-0113) – gleiche Schnittstelle wie der Worker (rpc.ts), nur an dieselbe Adresse,
 * von der die Seite kommt. Abgelaufene Anmeldung: neu anmelden, dann denselben Aufruf wiederholen (der Server hat ihn nicht
 * ausgeführt). Verbindungsabbruch: melden, nicht selbst wiederholen – der Aufruf könnte schon angekommen sein.
 */
import { decodeMessage, encodeMessage, SERVER_PATHS, type ForgeApi, type InitInfo } from '@forge/rpc';
import { __ } from './ui/i18n.ts';

export interface HttpHooks {
  /** Anmeldung ist abgelaufen; löst auf, sobald wieder angemeldet ist. */
  login(): Promise<void>;
  /** Ein anderes Gerät hat eine andere Datenbank geöffnet. */
  switched(): void;
  connection(ok: boolean): void;
}

export function connectHttp(hooks: HttpHooks): ForgeApi {
  let database = '';
  let pendingLogin: Promise<void> | null = null;

  async function call(method: string, args: unknown[]): Promise<unknown> {
    const body = encodeMessage({ method, args });
    for (;;) {
      let res: Response;
      let bytes: Uint8Array;
      try {
        res = await fetch(SERVER_PATHS.rpc, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-cuong-database': database }, body, credentials: 'same-origin', cache: 'no-store' });
        bytes = new Uint8Array(await res.arrayBuffer());
      } catch {
        hooks.connection(false);
        throw new Error(__('Der Server ist nicht erreichbar.'));
      }
      hooks.connection(true);
      if (res.status === 401) {
        pendingLogin ??= hooks.login().finally(() => (pendingLogin = null));
        await pendingLogin;
        continue;
      }
      if (res.status === 409) hooks.switched();
      if (!res.ok) {
        let text = `HTTP ${res.status}`;
        try {
          text = (JSON.parse(new TextDecoder().decode(bytes)) as { error: { message: string } }).error.message;
        } catch {
          /* Antwort eines Proxys davor */
        }
        throw new Error(text);
      }
      const out = decodeMessage(bytes) as { ok: true; value: unknown } | { ok: false; error: string };
      if (!out.ok) throw new Error(out.error);
      return out.value;
    }
  }

  return new Proxy({} as ForgeApi, {
    get: (_t, method: string) => async (...args: unknown[]) => {
      if (method !== 'init') return call(method, args);
      const info = (await call('init', [])) as InitInfo; // die SQLite-Engine liegt auf dem Server, nichts zu übertragen
      database = info.database.id;
      return info;
    },
  });
}
