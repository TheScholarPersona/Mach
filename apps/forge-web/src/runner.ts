/**
 * Runner für eingelesene HTML-Apps (Stufe K1, ADR-0035). Läuft NUR in einer opaken Sandbox (das Boot-Skript prüft
 * #forge-runner, Einbettung und Herkunft "null") mit eigener CSP: fremde Skripte ja, Netzwerk/Frames/Worker nein.
 *
 * Ablauf: Die FORGE-Seite schickt per postMessage { type: 'forge:load', html, state }. Der Runner richtet einen
 * Ersatz für localStorage ein (Werte aus FORGE, Änderungen gehen gebündelt als 'forge:state' zurück) und schreibt
 * dann das HTML in sein eigenes Dokument. Nachrichten werden nur von der einbettenden Seite angenommen.
 */

const STATE_LIMIT = 20 * 1024 * 1024;

interface LoadMessage {
  type: 'forge:load';
  html: string;
  state: Record<string, string>;
}

function isLoad(d: unknown): d is LoadMessage {
  if (!d || typeof d !== 'object') return false;
  const o = d as Record<string, unknown>;
  return o.type === 'forge:load' && typeof o.html === 'string' && !!o.state && typeof o.state === 'object';
}

/** Storage-Ersatz mit Zugriff per Methode und per Eigenschaft (localStorage.x, localStorage['x']). */
export function createStorage(initial: Record<string, string>, onChange?: (c: { set?: [string, string]; remove?: string; clear?: true }) => void): Storage {
  const data = new Map<string, string>(Object.entries(initial));
  let bytes = [...data].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const api = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(String(k)) ?? null,
    setItem: (k: string, v: string) => {
      const key = String(k);
      const val = String(v);
      const next = bytes - (data.has(key) ? key.length + data.get(key)!.length : 0) + key.length + val.length;
      if (next > STATE_LIMIT) throw new DOMException('Speichergrenze der HTML-App erreicht', 'QuotaExceededError');
      bytes = next;
      data.set(key, val);
      onChange?.({ set: [key, val] });
    },
    removeItem: (k: string) => {
      const key = String(k);
      if (!data.has(key)) return;
      bytes -= key.length + data.get(key)!.length;
      data.delete(key);
      onChange?.({ remove: key });
    },
    clear: () => {
      data.clear();
      bytes = 0;
      onChange?.({ clear: true });
    },
  };
  const own = new Set(Object.keys(api).concat('length'));
  return new Proxy(api as unknown as Storage, {
    get: (t, p) => (typeof p === 'symbol' || own.has(p) ? Reflect.get(t, p) : (data.get(p) ?? undefined)),
    set: (t, p, v) => {
      if (typeof p === 'symbol' || own.has(p)) return false;
      api.setItem(p, v as string);
      return true;
    },
    deleteProperty: (_t, p) => {
      if (typeof p !== 'symbol') api.removeItem(p);
      return true;
    },
    has: (t, p) => (typeof p === 'string' && data.has(p)) || Reflect.has(t, p),
    ownKeys: () => [...data.keys()],
    getOwnPropertyDescriptor: (_t, p) => (typeof p === 'string' && data.has(p) ? { value: data.get(p), writable: true, enumerable: true, configurable: true } : undefined),
  });
}

/** Schlüssel im gespeicherten Zustand für Module aus Studio 3.0 (parent.ForgeLeadership). */
export const STUDIO3_LEADERSHIP_KEY = 'forge:studio3:leadership';

/**
 * Kompatibilität mit Fachmodulen aus Studio 3.0: Sie erwarten vom Gastgeber synchron `parent.ForgeLeadership`
 * (read/write/recovery). Im Runner ersetzt ein Objekt im eigenen Fenster `parent`; Daten liegen im FORGE-Zustand der App.
 */
function installStudio3Compat(local: Storage, realParent: Window): void {
  const api = {
    read: () => {
      const v = local.getItem(STUDIO3_LEADERSHIP_KEY);
      return v ? (JSON.parse(v) as unknown) : null;
    },
    write: (next: unknown) => local.setItem(STUDIO3_LEADERSHIP_KEY, JSON.stringify(next)),
    recovery: () => null,
    exportNative: () => false,
    storagePending: () => false,
  };
  const fake = { ForgeLeadership: api, postMessage: (msg: unknown) => realParent.postMessage(msg, '*') };
  Object.defineProperty(window, 'parent', { configurable: true, get: () => fake });
}

export function startRunner(): void {
  document.body.textContent = 'HTML-App wird geladen …';
  const realParent = window.parent;
  const onMessage = (e: MessageEvent) => {
    if (e.source !== realParent || !isLoad(e.data)) return;
    window.removeEventListener('message', onMessage);
    const { html, state } = e.data;
    // Änderungen bündeln und an FORGE melden (dort gespeichert, im Backup)
    let pending: { set: Record<string, string>; remove: Set<string>; clear: boolean } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      if (!pending) return;
      realParent.postMessage({ type: 'forge:state', set: pending.set, remove: [...pending.remove], clear: pending.clear }, '*');
      pending = null;
    };
    const local = createStorage(state, (c) => {
      pending ??= { set: {}, remove: new Set(), clear: false };
      if (c.clear) pending = { set: {}, remove: new Set(), clear: true };
      if (c.set) {
        pending.set[c.set[0]] = c.set[1];
        pending.remove.delete(c.set[0]);
      }
      if (c.remove) {
        delete pending.set[c.remove];
        pending.remove.add(c.remove);
      }
      timer ??= setTimeout(flush, 200);
    });
    const session = createStorage({});
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => local });
    Object.defineProperty(window, 'sessionStorage', { configurable: true, get: () => session });
    if (/\bparent\.ForgeLeadership\b/.test(html)) installStudio3Compat(local, realParent);
    window.addEventListener('pagehide', flush);
    document.open();
    // Einzige erlaubte Stelle (ADR-0035): fremdes HTML nur im Runner – opake Sandbox, eigene CSP ohne Netzwerk, kein Zugriff auf FORGE-Daten.
    // eslint-disable-next-line no-restricted-syntax -- Zweck des Runners, Isolation siehe oben und tools/check-singlefile.mjs
    document.write(html);
    document.close();
  };
  window.addEventListener('message', onMessage);
  realParent.postMessage({ type: 'forge:ready' }, '*');
}
