/// <reference types="vite/client" />
/**
 * Spike S1 (SQLite-WASM + OPFS), S3 (mehrere Tabs), S6 (Einzeldatei).
 * Läuft vollständig aus einer HTML-Datei. Rendert ausschließlich über textContent (kein innerHTML).
 */
import './style.css';
import DbWorker from './db.worker.ts?worker&inline';
import { wasmGzBase64, wasmMeta } from 'virtual:sqlite-wasm-gz';
import type { BenchResult, Check, InitResult, LaunchResult, Req, Res } from './protocol';

const SPIKE_VERSION = '0.0.1';
const T_START = performance.now();
const mark = (name: string) => {
  report.timings.phases[name] = Math.round(performance.now() - T_START);
};
type Status = 'ok' | 'bad' | 'warn' | 'pending';

// ---------- kleine DOM-Helfer (nur textContent) ----------
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function section(title: string): { root: HTMLElement; body: HTMLElement } {
  const root = el('section');
  root.append(el('h2', undefined, title));
  const body = el('div');
  root.append(body);
  return { root, body };
}
function kvTable(rows: [string, string, Status?][]): HTMLTableElement {
  const t = el('table');
  for (const [k, v, s] of rows) {
    const tr = el('tr');
    const td1 = el('td', undefined, k);
    const td2 = el('td');
    if (s) td2.append(el('span', `badge ${s}`, s === 'ok' ? '✓' : s === 'bad' ? '✗' : s === 'warn' ? '!' : '…'));
    td2.append(document.createTextNode(v));
    tr.append(td1, td2);
    t.append(tr);
  }
  return t;
}

// ---------- Worker-RPC ----------
let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

function startWorker(): void {
  worker = new DbWorker({ name: 'forge-spike-db' });
  mark('workerCreated');
  worker.onmessage = (ev: MessageEvent<Res>) => {
    const p = pending.get(ev.data.id);
    if (!p) return;
    pending.delete(ev.data.id);
    if (ev.data.ok) p.resolve(ev.data.result);
    else p.reject(new Error(ev.data.error));
  };
  worker.onerror = (ev) => {
    for (const p of pending.values()) p.reject(new Error(`Worker-Fehler: ${ev.message || 'unbekannt'}`));
    pending.clear();
  };
}
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
function call<T>(req: DistOmit<Req, 'id'>, transfer: Transferable[] = []): Promise<T> {
  if (!worker) return Promise.reject(new Error('Worker nicht gestartet'));
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    worker!.postMessage({ ...req, id }, transfer);
  });
}

// ---------- Bericht ----------
interface Report {
  spike: string;
  version: string;
  createdAt: string;
  environment: Record<string, unknown>;
  tabs: { leader: boolean | null; locksApi: boolean; note?: string };
  sqlite?: InitResult;
  sqliteError?: string;
  features?: Check[];
  launch?: LaunchResult;
  bench?: BenchResult;
  timings: { interactiveMs?: number; totalMs?: number; phases: Record<string, number> };
  verdict: { S1: Status; S3: Status; S6: Status; notes: string[] };
}
const report: Report = {
  spike: 'S1+S3+S6',
  version: SPIKE_VERSION,
  createdAt: new Date().toISOString(),
  environment: {},
  tabs: { leader: null, locksApi: 'locks' in navigator },
  timings: { phases: {} },
  verdict: { S1: 'pending', S3: 'pending', S6: 'pending', notes: [] },
};
(globalThis as unknown as { __forgeSpikeReport: Report }).__forgeSpikeReport = report;

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function collectEnvironment(): Promise<void> {
  const nav = navigator as Navigator & { standalone?: boolean };
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  let opfsRoot = false;
  try {
    opfsRoot = !!(await navigator.storage?.getDirectory?.());
  } catch {
    opfsRoot = false;
  }
  report.environment = {
    userAgent: navigator.userAgent,
    platform: (nav as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform,
    url: location.href.split('?')[0],
    origin: location.origin,
    protocol: location.protocol,
    isSecureContext,
    crossOriginIsolated: globalThis.crossOriginIsolated ?? false,
    sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
    opfsGetDirectory: opfsRoot,
    storagePersisted: await navigator.storage?.persisted?.().catch(() => null),
    storageQuotaMB: est?.quota ? Math.round(est.quota / 1048576) : null,
    storageUsageMB: est?.usage !== undefined ? Math.round((est.usage / 1048576) * 10) / 10 : null,
    decompressionStream: typeof DecompressionStream !== 'undefined',
    webLocks: 'locks' in navigator,
    broadcastChannel: typeof BroadcastChannel !== 'undefined',
    displayModeStandalone: matchMedia('(display-mode: standalone)').matches || nav.standalone === true,
    cspActive: document.querySelector('meta[http-equiv="Content-Security-Policy"]') !== null,
    cspBuildFlag: document.querySelector<HTMLMetaElement>('meta[name="forge-spike-csp"]')?.content ?? '?',
    htmlSizeKB: Math.round(new Blob([document.documentElement.outerHTML]).size / 1024),
    externalResources: performance.getEntriesByType('resource').map((r) => r.name).filter((n) => !n.startsWith('blob:') && !n.startsWith('data:')),
    wasm: wasmMeta,
  };
}

function computeVerdict(): void {
  const v = report.verdict;
  v.notes = [];
  const env = report.environment;
  if (report.sqliteError) {
    v.S1 = 'bad';
    v.notes.push(`SQLite-Start fehlgeschlagen: ${report.sqliteError}`);
  } else if (report.sqlite) {
    const featuresOk = (report.features ?? []).every((f) => f.ok);
    if (!report.sqlite.persistent) {
      v.S1 = 'bad';
      v.notes.push(`Kein dauerhafter Speicher (opfs-sahpool): ${report.sqlite.vfs.error ?? 'unbekannt'}`);
    } else v.S1 = featuresOk ? 'ok' : 'warn';
    if (!featuresOk) v.notes.push('Nicht alle SQLite-Funktionen verfügbar, siehe Liste.');
    if (env.storagePersisted !== true) v.notes.push('Speicher nicht als dauerhaft markiert (navigator.storage.persist).');
    if (report.launch && report.launch.count === 1) v.notes.push('Erster Start: Seite neu laden bzw. Gerät neu starten, um die Persistenz zu prüfen.');
  }
  const ext = (env.externalResources as string[] | undefined) ?? [];
  if (report.sqliteError) v.S6 = 'bad';
  else if (report.sqlite) {
    v.S6 = ext.length === 0 && env.cspActive === true ? 'ok' : 'warn';
    if (ext.length) v.notes.push(`Externe Ressourcen geladen: ${ext.join(', ')}`);
    if (env.cspActive !== true) v.notes.push('Variante ohne CSP – nur zur Diagnose.');
  }
  if (!report.tabs.locksApi) {
    v.S3 = 'warn';
    v.notes.push('Web Locks API fehlt – Leader-Wahl nicht möglich.');
  } else if (report.tabs.leader === true) {
    v.S3 = 'ok';
  } else if (report.tabs.leader === false) {
    v.S3 = 'ok';
  }
}

// ---------- Oberfläche ----------
const app = document.getElementById('app')!;
const header = el('header');
header.append(el('h1', undefined, 'FORGE · Spike S1 · S3 · S6'), el('p', 'sub', 'SQLite-WASM mit OPFS aus einer einzelnen HTML-Datei'));
const verdictSec = section('Ergebnis');
const envSec = section('Umgebung');
const sqlSec = section('SQLite und Speicher');
const featSec = section('SQLite-Funktionen');
const persistSec = section('Persistenz');
const benchSec = section('Leistung');
const actSec = section('Aktionen');
const rawSec = section('Bericht (JSON)');
app.append(header, verdictSec.root, envSec.root, sqlSec.root, featSec.root, persistSec.root, benchSec.root, actSec.root, rawSec.root);
const rawPre = el('pre');
rawSec.body.append(rawPre);

function renderVerdict(): void {
  computeVerdict();
  const grid = el('div', 'verdicts');
  const label: Record<Status, string> = { ok: 'bestanden', bad: 'nicht bestanden', warn: 'mit Einschränkungen', pending: 'läuft …' };
  const items: [string, string, Status][] = [
    ['S1', 'SQLite-WASM + OPFS', report.verdict.S1],
    ['S3', 'Mehrere Tabs (Leader)', report.verdict.S3],
    ['S6', 'Einzeldatei + CSP', report.verdict.S6],
  ];
  for (const [id, name, s] of items) {
    const d = el('div', `verdict ${s}`, `${id}: ${label[s]}`);
    d.append(el('small', undefined, name));
    grid.append(d);
  }
  verdictSec.body.replaceChildren(grid);
  if (report.verdict.notes.length) {
    const ul = el('ul');
    for (const n of report.verdict.notes) ul.append(el('li', 'note', n));
    verdictSec.body.append(ul);
  }
  rawPre.textContent = JSON.stringify(report, null, 2);
}

function renderEnv(): void {
  const e = report.environment;
  const yes = (b: unknown): [string, Status] => (b === true ? ['ja', 'ok'] : b === false ? ['nein', 'bad'] : [String(b), 'warn']);
  envSec.body.replaceChildren(
    kvTable([
      ['Adresse (Ursprung der Daten)', String(e.origin)],
      ['Protokoll', String(e.protocol), e.protocol === 'https:' || String(e.origin).startsWith('http://localhost') ? 'ok' : 'warn'],
      ['Sicherer Kontext', ...yes(e.isSecureContext)],
      ['OPFS (getDirectory)', ...yes(e.opfsGetDirectory)],
      ['Speicher dauerhaft (persisted)', ...yes(e.storagePersisted)],
      ['Quote / belegt', `${e.storageQuotaMB ?? '?'} MB / ${e.storageUsageMB ?? '?'} MB`],
      ['DecompressionStream', ...yes(e.decompressionStream)],
      ['Web Locks', ...yes(e.webLocks)],
      ['Als Home-Bildschirm-App gestartet', String(e.displayModeStandalone ? 'ja' : 'nein')],
      ['CSP aktiv', ...yes(e.cspActive)],
      ['SharedArrayBuffer (nicht benötigt)', String(e.sharedArrayBuffer ? 'ja' : 'nein')],
      ['Größe der Seite (ca.)', `${e.htmlSizeKB} KB`],
      ['Externe Ressourcen', (e.externalResources as string[]).length ? (e.externalResources as string[]).join(', ') : 'keine', (e.externalResources as string[]).length ? 'bad' : 'ok'],
      ['Browser', String(e.userAgent)],
    ]),
  );
}

function renderSqlite(): void {
  if (report.sqliteError) {
    sqlSec.body.replaceChildren(kvTable([['Fehler', report.sqliteError, 'bad']]));
    return;
  }
  const s = report.sqlite;
  if (!s) return;
  sqlSec.body.replaceChildren(
    kvTable([
      ['SQLite-Version', s.sqliteVersion, 'ok'],
      ['WASM entpackt mit', `${s.decompress.method} in ${s.decompress.ms} ms (${Math.round(s.decompress.bytes / 1024)} KB)`, 'ok'],
      ['WASM initialisiert', `${s.wasmInitMs} ms`, 'ok'],
      ['VFS', s.vfs.name + (s.vfs.error ? ` – ${s.vfs.error}` : ''), s.persistent ? 'ok' : 'bad'],
      ['VFS-Initialisierung', `${s.vfs.ms} ms, Dateien ${s.vfs.fileCount ?? '–'} / Kapazität ${s.vfs.capacity ?? '–'}`],
      ['Zeit bis bedienbar', `${report.timings.interactiveMs ?? '…'} ms`, (report.timings.interactiveMs ?? 0) < 2000 ? 'ok' : 'warn'],
    ]),
  );
}

function renderFeatures(): void {
  featSec.body.replaceChildren(
    kvTable((report.features ?? []).map((f) => [f.name, `${f.detail ?? (f.ok ? 'ja' : 'nein')}${f.ms !== undefined && f.ms >= 5 ? ` (${f.ms} ms)` : ''}`, f.ok ? 'ok' : 'bad'])),
  );
}

function renderLaunch(): void {
  const l = report.launch;
  if (!l) return;
  persistSec.body.replaceChildren(
    kvTable([
      ['Starts mit dieser Datenbank', String(l.count), l.count > 1 ? 'ok' : 'warn'],
      ['Erster Start', l.first],
      ['Vorheriger Start', l.previous ?? '– (erster Start)'],
      ['Adressen, die diese Datenbank sahen', l.distinctOrigins.join(', ')],
    ]),
  );
  persistSec.body.append(el('p', 'note', 'Prüfung: Seite neu laden, Browser bzw. App schließen, Gerät neu starten und nach einigen Tagen erneut öffnen. Der Zähler muss weiter steigen.'));
}

function renderBench(): void {
  const b = report.bench;
  if (!b) {
    benchSec.body.replaceChildren(el('p', 'note', 'Wird nach dem Start gemessen …'));
    return;
  }
  benchSec.body.replaceChildren(
    kvTable([
      ['10 000 Inserts in einer Transaktion', `${b.insert10kMs} ms`, b.insert10kMs < 2000 ? 'ok' : 'warn'],
      ['Filter + Sortierung auf 100 000 Zeilen (Top 100)', `${b.queryFilterSortMs} ms`, b.queryFilterSortMs < 100 ? 'ok' : 'warn'],
      ['Gruppierung + Summe über 100 000 Zeilen', `${b.queryAggregateMs} ms`, b.queryAggregateMs < 300 ? 'ok' : 'warn'],
      ['Zeilen in Testtabelle', String(b.rowsTotal)],
      ['Aufbau der Testtabelle (nur beim ersten Mal)', `${b.seedMs} ms`],
      ['Größe der Datenbankdatei', b.dbBytes !== null ? `${Math.round(b.dbBytes / 1024)} KB` : '–'],
    ]),
  );
}

function renderAll(): void {
  renderVerdict();
  renderEnv();
  renderSqlite();
  renderFeatures();
  renderLaunch();
  renderBench();
}

function download(bytes: BlobPart, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = el('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function shareOrDownload(bytes: Uint8Array, name: string, type: string): Promise<string> {
  const file = new File([bytes as BlobPart], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      return 'über Teilen-Dialog übergeben';
    } catch (e) {
      if ((e as Error).name === 'AbortError') return 'Teilen abgebrochen';
    }
  }
  download(bytes as BlobPart, name, type);
  return 'als Download angeboten';
}

function renderActions(isLeader: boolean): void {
  const wrap = el('div', 'actions');
  const status = el('p', 'note');
  const btn = (label: string, cls: string, fn: () => Promise<string | void>) => {
    const b = el('button', cls, label);
    b.type = 'button';
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        status.textContent = (await fn()) || 'erledigt';
      } catch (e) {
        status.textContent = `Fehler: ${(e as Error).message}`;
      } finally {
        b.disabled = false;
      }
    });
    wrap.append(b);
  };
  btn('Speicher dauerhaft anfordern', 'primary', async () => {
    const granted = await navigator.storage?.persist?.();
    report.environment.storagePersisted = await navigator.storage?.persisted?.();
    renderAll();
    return granted ? 'dauerhafter Speicher gewährt' : 'nicht gewährt (Safari gewährt das oft nur für Home-Bildschirm-Apps)';
  });
  btn('Bericht kopieren', '', async () => {
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    return 'Bericht in die Zwischenablage kopiert';
  });
  btn('Bericht speichern/teilen', '', async () => {
    const name = `forge-spike-bericht-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    return shareOrDownload(new TextEncoder().encode(JSON.stringify(report, null, 2)), name, 'application/json');
  });
  if (isLeader) {
    btn('Leistung erneut messen', '', async () => {
      report.bench = await call<BenchResult>({ cmd: 'bench' });
      renderAll();
    });
    btn('Datenbank exportieren/teilen', '', async () => {
      const bytes = await call<Uint8Array>({ cmd: 'export' });
      return shareOrDownload(bytes, 'forge-spike.sqlite3', 'application/vnd.sqlite3');
    });
    btn('Testdaten löschen', 'danger', async () => {
      if (!confirm('Alle Testdaten dieses Spikes löschen? Der Startzähler beginnt neu.')) return 'abgebrochen';
      await call({ cmd: 'wipe' });
      return 'gelöscht – Seite neu laden';
    });
  }
  actSec.body.replaceChildren(wrap, status);
}

// ---------- Ablauf ----------
async function runAsLeader(): Promise<void> {
  report.tabs.leader = true;
  renderActions(true);
  try {
    startWorker();
    const gz = b64ToBytes(wasmGzBase64);
    mark('wasmDecoded');
    report.sqlite = await call<InitResult>({ cmd: 'init', wasmGz: gz }, [gz.buffer]);
    mark('sqliteReady');
    report.launch = await call<LaunchResult>({ cmd: 'launch', ua: navigator.userAgent, origin: location.origin });
    mark('launchRecorded');
    // „Bedienbar“ = Datenbank offen und erster Schreibzugriff erfolgt. Die folgenden Prüfungen gehören nicht zum Start.
    report.timings.interactiveMs = Math.round(performance.now() - T_START);
    renderAll();
    report.features = await call<Check[]>({ cmd: 'features' });
    mark('featuresChecked');
    renderAll();
    report.bench = await call<BenchResult>({ cmd: 'bench' });
  } catch (e) {
    report.sqliteError = (e as Error).message;
  }
  report.timings.totalMs = Math.round(performance.now() - T_START);
  renderAll();
  document.body.dataset.done = 'true';
}

function runAsFollower(): void {
  report.tabs.leader = false;
  report.tabs.note = 'Ein anderer Tab hält die Datenbank. Dieser Tab öffnet sie bewusst nicht (opfs-sahpool erlaubt nur eine Verbindung).';
  sqlSec.body.replaceChildren(el('p', 'note', report.tabs.note));
  renderActions(false);
  renderAll();
  document.body.dataset.done = 'true';
}

async function main(): Promise<void> {
  mark('scriptStart');
  await collectEnvironment();
  mark('environmentCollected');
  renderAll();
  if (!('locks' in navigator)) {
    await runAsLeader();
    return;
  }
  await navigator.locks.request('forge-spike-db', { ifAvailable: true }, async (lock) => {
    mark('lockDecided');
    if (!lock) {
      runAsFollower();
      return;
    }
    await runAsLeader();
    await new Promise<never>(() => {}); // Sperre bis zum Schließen des Tabs halten
  });
}

main().catch((e) => {
  report.sqliteError = String((e as Error)?.message ?? e);
  renderAll();
  document.body.dataset.done = 'true';
});
