/**
 * Runner für eingelesene HTML-Apps (Stufe K1, ADR-0035). Läuft NUR in einer opaken Sandbox (das Boot-Skript prüft
 * #forge-runner, Einbettung und Herkunft "null") mit eigener CSP: fremde Skripte ja, Netzwerk/Frames/Worker nein.
 *
 * Ablauf: Die CUONG-OS-Seite schickt per postMessage { type: 'forge:load', html, state }. Der Runner richtet einen
 * Ersatz für localStorage ein (Werte aus CUONG OS, Änderungen gehen gebündelt als 'forge:state' zurück) und schreibt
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
 * (read/write/recovery). Im Runner ersetzt ein Objekt im eigenen Fenster `parent`; Daten liegen im CUONG-OS-Zustand der App.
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

// ---------------- Seite beschreiben (Stufe K1c): Formulare und Tabellen für die Umwandlung ----------------

const clean = (s: string | null | undefined, max = 200) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const SKIP = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'file', 'password', 'search', 'color']);

function labelFor(el: HTMLElement): string {
  if (el.id) {
    const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l) return clean(l.textContent).replace(/\s*\*$/, '');
  }
  const wrap = el.closest('label');
  if (wrap) {
    const c = wrap.cloneNode(true) as Element;
    c.querySelectorAll('input, select, textarea, option').forEach((n) => n.remove());
    const t = clean(c.textContent).replace(/\s*\*$/, '');
    if (t) return t;
  }
  const by = el.getAttribute('aria-labelledby');
  const byText = by ? clean(by.split(/\s+/).map((i) => document.getElementById(i)?.textContent ?? '').join(' ')) : '';
  return clean(el.getAttribute('aria-label')) || byText || clean((el as HTMLInputElement).placeholder) || clean(el.getAttribute('title')) || clean(el.getAttribute('name')) || clean(el.id);
}

function titleOf(container: Element): string {
  const own = container.querySelector('legend, caption, h1, h2, h3, h4');
  if (own && clean(own.textContent)) return clean(own.textContent);
  const aria = clean(container.getAttribute('aria-label'));
  if (aria) return aria;
  // Überschrift davor (vor technischen Namen wie id="f")
  let n: Element | null = container;
  for (let d = 0; d < 3 && n; d++) {
    for (let p = n.previousElementSibling; p; p = p.previousElementSibling) if (/^H[1-4]$/.test(p.tagName) && clean(p.textContent)) return clean(p.textContent);
    n = n.parentElement;
  }
  const named = clean(container.getAttribute('name')) || clean(container.id);
  return named.length >= 3 ? named : '';
}

/** Beschreibung der gerenderten Seite: Formulare (auch in Dialogen), lose Eingaben je Abschnitt, Tabellen mit Kopfzeile. */
export function inspectPage(): { title: string; forms: { title: string; fields: { label: string; kind: string; options?: string[]; required?: boolean; step?: string }[] }[]; tables: { title: string; columns: string[]; rows: string[][] }[] } {
  const groups = new Map<Element, HTMLElement[]>();
  for (const el of document.querySelectorAll<HTMLElement>('input, select, textarea')) {
    const kind = el.tagName === 'SELECT' ? ((el as HTMLSelectElement).multiple ? 'select-multiple' : 'select') : el.tagName === 'TEXTAREA' ? 'textarea' : (el as HTMLInputElement).type;
    if (SKIP.has(kind)) continue;
    const container = el.closest('form') ?? el.closest('dialog, fieldset, section, article') ?? document.body;
    groups.set(container, [...(groups.get(container) ?? []), el]);
  }
  const forms = [...groups].slice(0, 50).map(([container, els]) => {
    const fields: { label: string; kind: string; options?: string[]; required?: boolean; step?: string }[] = [];
    const radios = new Set<string>();
    for (const el of els) {
      const input = el as HTMLInputElement;
      const kind = el.tagName === 'SELECT' ? ((el as HTMLSelectElement).multiple ? 'select-multiple' : 'select') : el.tagName === 'TEXTAREA' ? 'textarea' : input.type;
      if (kind === 'radio') {
        if (!input.name || radios.has(input.name)) continue;
        radios.add(input.name);
        const group = els.filter((x) => (x as HTMLInputElement).type === 'radio' && (x as HTMLInputElement).name === input.name);
        const fs = el.closest('fieldset');
        fields.push({ label: clean(fs?.querySelector('legend')?.textContent) || clean(input.name), kind, options: group.map((g) => labelFor(g) || (g as HTMLInputElement).value).filter(Boolean) });
        continue;
      }
      const label = labelFor(el);
      if (!label) continue;
      const options = el.tagName === 'SELECT' ? [...(el as HTMLSelectElement).options].filter((o) => o.value !== '' || clean(o.textContent) !== '').map((o) => clean(o.textContent) || o.value).filter((o) => !/^(bitte|—|-+|auswählen)/i.test(o)) : undefined;
      fields.push({ label, kind, ...(options ? { options } : {}), ...(input.required ? { required: true } : {}), ...(input.step ? { step: input.step } : {}) });
    }
    return { title: titleOf(container), fields: fields.slice(0, 100) };
  });
  const tables = [...document.querySelectorAll('table')].slice(0, 20).map((t) => {
    const head = t.tHead?.rows[0] ?? (t.rows[0] && [...t.rows[0].cells].every((c) => c.tagName === 'TH') ? t.rows[0] : null);
    const columns = head ? [...head.cells].map((c) => clean(c.textContent)) : [];
    const rows = [...t.rows].filter((r) => r !== head && r.parentElement?.tagName !== 'THEAD').slice(0, 2000).map((r) => [...r.cells].map((c) => clean(c.textContent, 2000)));
    return { title: clean(t.caption?.textContent) || titleOf(t), columns, rows };
  }).filter((t) => t.columns.length);
  return { title: clean(document.title), forms, tables };
}

/** Cookies in der Sandbox: Zugriff würde eine Ausnahme auslösen – Ersatz im Arbeitsspeicher (Stufe K2a). */
function installCookieJar(): void {
  const jar = new Map<string, string>();
  Object.defineProperty(document, 'cookie', {
    configurable: true,
    get: () => [...jar].map(([k, v]) => `${k}=${v}`).join('; '),
    set: (raw: string) => {
      const [pair] = String(raw).split(';');
      const i = (pair ?? '').indexOf('=');
      if (i <= 0) return;
      const k = pair!.slice(0, i).trim();
      const v = pair!.slice(i + 1).trim();
      if (/;\s*(?:max-age=0|expires=Thu, 01 Jan 1970)/i.test(String(raw))) jar.delete(k);
      else jar.set(k, v);
    },
  });
}

/**
 * Probleme beim Ausführen an CUONG OS melden (Stufe K2a): Skriptfehler, abgelehnte Promises und von der CSP blockierte
 * Ladeversuche. Höchstens 50 Meldungen; Text gekürzt. CUONG OS zeigt sie mit Hinweisen zur Abhilfe.
 */
function installDiagnostics(post: (d: { kind: 'error' | 'rejection' | 'blocked'; message: string; source?: string }) => void): void {
  let n = 0;
  const send = (d: { kind: 'error' | 'rejection' | 'blocked'; message: string; source?: string }) => {
    if (n++ < 50) post({ ...d, message: d.message.slice(0, 500), ...(d.source ? { source: d.source.slice(0, 300) } : {}) });
  };
  window.addEventListener('error', (e) => {
    const ev = e as Event;
    if (ev instanceof ErrorEvent) send({ kind: 'error', message: ev.message || String(ev.error), ...(ev.filename ? { source: `${ev.filename}:${ev.lineno}` } : {}) });
    else {
      // Ladefehler einer Ressource (z. B. Bild) – kommt im Einfangen an
      const t = ev.target as HTMLElement & { src?: string; href?: string };
      if (t && t !== (window as unknown)) send({ kind: 'blocked', message: `${t.tagName?.toLowerCase() ?? 'Ressource'} nicht geladen`, source: t.src || t.href || '' });
    }
  }, true);
  window.addEventListener('unhandledrejection', (e) => send({ kind: 'rejection', message: e.reason instanceof Error ? `${e.reason.name}: ${e.reason.message}` : String(e.reason) }));
  document.addEventListener('securitypolicyviolation', (e) => send({ kind: 'blocked', message: e.effectiveDirective, source: e.blockedURI }));
}

/**
 * Datenbrücke (Stufe K2b, ADR-0042): `window.forge` mit asynchronen Methoden. Jeder Aufruf geht als Nachricht an CUONG OS;
 * dort prüft der Dienst Freigabe und Werte und führt ihn über die normalen Commands aus. Ohne Freigabe: Fehler „bridge.not_granted“.
 */
function installBridge(realParent: Window): void {
  let seq = 0;
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  window.addEventListener('message', (e) => {
    if (e.source !== realParent) return;
    const d = e.data as { type?: string; id?: number; ok?: boolean; value?: unknown; error?: { code?: string; message?: string } } | null;
    if (d?.type !== 'forge:result' || typeof d.id !== 'number' || !waiting.has(d.id)) return;
    const w = waiting.get(d.id)!;
    waiting.delete(d.id);
    if (d.ok) w.resolve(d.value);
    else w.reject(Object.assign(new Error(d.error?.message ?? 'Fehler in CUONG OS'), { code: d.error?.code ?? 'bridge.failed' }));
  });
  const call = (method: string, args: Record<string, unknown>) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++seq;
      waiting.set(id, { resolve, reject });
      try {
        realParent.postMessage({ type: 'forge:call', id, call: { method, ...args } }, '*');
      } catch (e) {
        waiting.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  const opt = (o: unknown) => (o === undefined ? {} : { options: o });
  const api = Object.freeze({
    /** Freigegebene Tabellen mit Feldern. */
    tables: () => call('tables', {}),
    /** Einträge: { search, filter: { feld: wert }, limit, offset } → { total, records }. */
    list: (table: string, options?: unknown) => call('list', { table, ...opt(options) }),
    get: (table: string, id: string) => call('get', { table, id }),
    create: (table: string, values: unknown) => call('create', { table, values }),
    /** Optional { version } für die Konfliktprüfung; sonst gilt der aktuelle Stand. */
    update: (table: string, id: string, values: unknown, options?: unknown) => call('update', { table, id, values, ...opt(options) }),
    remove: (table: string, id: string) => call('remove', { table, id }),
  });
  Object.defineProperty(window, 'forge', { value: api, configurable: false, writable: false, enumerable: true });
}

export function startRunner(): void {
  document.body.textContent = 'HTML-App wird geladen …';
  const realParent = window.parent;
  const onMessage = (e: MessageEvent) => {
    if (e.source !== realParent || !isLoad(e.data)) return;
    window.removeEventListener('message', onMessage);
    const { html, state } = e.data;
    // Änderungen bündeln und an CUONG OS melden (dort gespeichert, im Backup)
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
    document.open();
    // Nach document.open() (entfernt Listener), vor dem Schreiben: Fehler der App von Anfang an melden
    installDiagnostics((d) => realParent.postMessage({ type: 'forge:diag', ...d }, '*'));
    installCookieJar();
    installBridge(realParent);
    // Einzige erlaubte Stelle (ADR-0035): fremdes HTML nur im Runner – opake Sandbox, eigene CSP ohne Netzwerk, kein Zugriff auf CUONG-OS-Daten.
    // eslint-disable-next-line no-restricted-syntax -- Zweck des Runners, Isolation siehe oben und tools/check-singlefile.mjs
    document.write(html);
    document.close();
    // document.open() entfernt alle Listener am Fenster – deshalb erst jetzt registrieren
    window.addEventListener('pagehide', flush);
    window.addEventListener('message', (ev) => {
      if (ev.source !== realParent || (ev.data as { type?: string } | null)?.type !== 'forge:inspect') return;
      flush();
      realParent.postMessage({ type: 'forge:structure', structure: inspectPage() }, '*');
    });
  };
  window.addEventListener('message', onMessage);
  realParent.postMessage({ type: 'forge:ready' }, '*');
}
