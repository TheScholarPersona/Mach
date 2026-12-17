/**
 * Ordner verbinden (ADR-0072): eine Notiz- oder Wiki-Tabelle mit einem Ordner voller .md-Dateien abgleichen, z. B. einem Obsidian-Vault.
 * Nur in Browsern mit File System Access API (Chrome, Edge). Der Ordner-Zugriff und der Stand des letzten Abgleichs liegen auf diesem
 * Gerät (IndexedDB); geplant und ausgeführt wird im Dienst (`folderSync`), Dateien liest und schreibt nur diese Datei.
 */
import type { FolderSide, FolderSyncResult, FolderSyncState } from '@forge/app-service';
import type { TableDef } from '@forge/definition';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { dialog, radios } from './exchange.ts';
import { defaultFolderField, folderSelect, loadObsidian } from './obsidian.ts';
import { __ } from './i18n.ts';

/** Teil der File System Access API, den CUONG OS nutzt (in TypeScripts DOM-Typen nicht vollständig). */
interface DirHandle {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<DirHandle | FileHandle>;
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<DirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FileHandle>;
  removeEntry(name: string): Promise<void>;
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
}
interface FileHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(b: Uint8Array): Promise<void>; close(): Promise<void> }>;
}

export interface FolderLink {
  key: string;
  handle: DirHandle;
  name: string;
  folderField: string;
  prefer?: FolderSide;
  state: FolderSyncState | null;
  /** Offene Konflikte beim letzten Abgleich. */
  conflicts?: number;
}

const DB = 'cuong-folder-links';
const STORE = 'links';
/** Höchstzahl der Dateien, die beim Lesen eines Ordners betrachtet werden. */
const MAX_ENTRIES = 20_000;

export const folderLinkSupported = (): boolean => typeof (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
export const folderLinkKey = (workspaceId: string, appId: string, tableId: string): string => `${workspaceId}:${appId}:${tableId}`;

function idb<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'key' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      let req: IDBRequest<T>;
      try {
        req = run(db.transaction(STORE, mode).objectStore(STORE));
      } catch (e) {
        // z. B. DataCloneError: der Ordner-Zugriff lässt sich nicht speichern
        db.close();
        return reject(e as Error);
      }
      req.onsuccess = () => {
        resolve(req.result);
        db.close();
      };
      req.onerror = () => {
        reject(req.error);
        db.close();
      };
    };
  });
}

/** Verbindungen, deren Ordner-Zugriff der Browser nicht speichern kann: gelten bis zum Neuladen. */
const sessionLinks = new Map<string, FolderLink>();

export async function getFolderLink(key: string): Promise<FolderLink | null> {
  const mem = sessionLinks.get(key);
  if (mem) return mem;
  try {
    return ((await idb('readonly', (s) => s.get(key))) as FolderLink | undefined) ?? null;
  } catch {
    return null;
  }
}
async function putLink(link: FolderLink): Promise<void> {
  try {
    await idb('readwrite', (s) => s.put(link));
    sessionLinks.delete(link.key);
  } catch {
    sessionLinks.set(link.key, link);
  }
}
async function deleteLink(key: string): Promise<void> {
  sessionLinks.delete(key);
  await idb('readwrite', (s) => s.delete(key));
}

async function permission(h: DirHandle, ask: boolean): Promise<boolean> {
  if (!h.queryPermission) return true;
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
  return ask && !!h.requestPermission && (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
}

const hidden = (name: string) => name.startsWith('.') || name === '__MACOSX';

/** Ordner lesen: .md-Dateien mit Inhalt, übrige Dateien nur als Pfad. Versteckte Ordner (.obsidian, .trash) werden übergangen. */
async function readFolder(root: DirHandle): Promise<{ files: { path: string; bytes: Uint8Array }[]; paths: string[] }> {
  const files: { path: string; bytes: Uint8Array }[] = [];
  const paths: string[] = [];
  let seen = 0;
  const walk = async (dir: DirHandle, prefix: string): Promise<void> => {
    for await (const h of dir.values()) {
      if (hidden(h.name) || ++seen > MAX_ENTRIES) continue;
      const path = prefix + h.name;
      if (h.kind === 'directory') await walk(h, `${path}/`);
      else if (/\.(md|markdown)$/i.test(h.name)) files.push({ path, bytes: new Uint8Array(await (await h.getFile()).arrayBuffer()) });
      else paths.push(path);
    }
  };
  await walk(root, '');
  return { files, paths };
}

async function fileAt(root: DirHandle, path: string, create: boolean): Promise<{ dir: DirHandle; name: string }> {
  const parts = path.split('/');
  const name = parts.pop()!;
  let dir = root;
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return { dir, name };
}

async function readFile(root: DirHandle, path: string): Promise<Uint8Array> {
  const { dir, name } = await fileAt(root, path, false);
  return new Uint8Array(await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer());
}

async function writeFile(root: DirHandle, path: string, bytes: Uint8Array): Promise<void> {
  const { dir, name } = await fileAt(root, path, true);
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(bytes);
  await w.close();
}

/** Ordner wählen (Chrome/Edge); null bei Abbruch. Für Funktionen, die nur einmal Dateien schreiben (z. B. ICM, ADR-0075). */
export async function pickFolder(): Promise<DirHandle | null> {
  try {
    return await (globalThis as unknown as { showDirectoryPicker(o: object): Promise<DirHandle> }).showDirectoryPicker({ id: 'cuong-folder', mode: 'readwrite' });
  } catch {
    return null;
  }
}

export type { DirHandle as FolderHandle };

/**
 * Dateien in einen Ordner schreiben. Gleicher Inhalt bleibt unberührt; eine vorhandene Datei mit anderem Inhalt wird nur mit
 * `replace` überschrieben, sonst als Konflikt gemeldet und nicht geschrieben.
 */
export async function writeFolderFiles(root: DirHandle, files: readonly { path: string; text: string }[], replace: boolean): Promise<{ written: string[]; unchanged: string[]; conflicts: string[] }> {
  const out = { written: [] as string[], unchanged: [] as string[], conflicts: [] as string[] };
  if (!(await permission(root, true))) throw new Error(__('Kein Schreibzugriff auf den Ordner'));
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  for (const f of files) {
    let old: string | null;
    try {
      old = dec.decode(await readFile(root, f.path));
    } catch {
      old = null;
    }
    if (old === f.text) out.unchanged.push(f.path);
    else if (old !== null && !replace) out.conflicts.push(f.path);
    else {
      await writeFile(root, f.path, enc.encode(f.text));
      out.written.push(f.path);
    }
  }
  return out;
}

async function removeFile(root: DirHandle, path: string): Promise<void> {
  const { dir, name } = await fileAt(root, path, false);
  await dir.removeEntry(name);
}

export interface FolderSyncContext {
  api: ForgeApi;
  appId: string;
  table: () => TableDef;
  /** Nach Änderungen: Ansicht neu laden. */
  onChanged: () => Promise<void>;
  /** Rückgängig für die Transaktionen eines Abgleichs. */
  undo: (txIds: string[]) => Promise<void>;
}

let running = false;

/**
 * Einmal abgleichen. `interactive`: Erlaubnis erfragen, Konflikte entscheiden lassen, Ergebnis melden. Ohne: still im Hintergrund –
 * nur mit erteilter Erlaubnis, Konflikte bleiben offen. Liefert das Ergebnis oder null (nichts getan).
 */
export async function syncFolder(ctx: FolderSyncContext, link: FolderLink, opts: { interactive: boolean; resolve?: Record<string, FolderSide> }): Promise<FolderSyncResult | null> {
  if (running) return null;
  running = true;
  try {
    if (!(await permission(link.handle, opts.interactive))) {
      if (opts.interactive) toast(__('Kein Zugriff auf den Ordner „{name}“', { name: link.name }), 'bad');
      return null;
    }
    const folder = await readFolder(link.handle);
    const base = { files: folder.files, paths: folder.paths, state: link.state, folderField: link.folderField, ...(link.prefer ? { prefer: link.prefer } : {}), ...(opts.resolve ? { resolve: opts.resolve } : {}) };
    const plan = await ctx.api.folderSync(ctx.appId, ctx.table().id, { ...base, apply: false });
    if (!plan.ok) {
      if (opts.interactive) toast(plan.error.message, 'bad');
      return null;
    }
    if (plan.value.problems.length) {
      if (opts.interactive) openProblems(plan.value.problems);
      return plan.value;
    }
    const assets: { path: string; bytes: Uint8Array }[] = [];
    for (const path of plan.value.needAssets) {
      try {
        assets.push({ path, bytes: await readFile(link.handle, path) });
      } catch {
        /* Anhang verschwunden – wird als fehlend gemeldet */
      }
    }
    const r = await ctx.api.folderSync(ctx.appId, ctx.table().id, { ...base, assets, apply: true });
    if (!r.ok) {
      if (opts.interactive) toast(r.error.message, 'bad');
      return null;
    }
    if (!r.value.executed) {
      if (opts.interactive) openProblems(r.value.problems);
      return r.value;
    }
    // Erst schreiben und löschen, dann den Stand merken – schlägt etwas fehl, wiederholt der nächste Abgleich es
    for (const w of r.value.writes) await writeFile(link.handle, w.path, w.bytes);
    for (const d of r.value.deletes) await removeFile(link.handle, d).catch(() => {});
    link.state = r.value.state;
    link.conflicts = r.value.conflicts.length;
    await putLink(link);
    const c = r.value.counts;
    const changed = c.imported + c.exported + c.removedRecords + c.removedFiles > 0;
    if (changed) await ctx.onChanged();
    if (opts.interactive || changed) {
      const parts = [
        c.imported && __('{n} eingelesen', { n: c.imported }),
        c.exported && __('{n} geschrieben', { n: c.exported }),
        c.removedRecords && __('{n} in den Papierkorb', { n: c.removedRecords }),
        c.removedFiles && __('{n} Dateien gelöscht', { n: c.removedFiles }),
        r.value.conflicts.length && __('{n} Konflikte offen', { n: r.value.conflicts.length }),
      ].filter(Boolean);
      const txIds = r.value.txIds;
      toast(
        parts.length ? __('Ordner „{name}“ abgeglichen: {parts}', { name: link.name, parts: parts.join(', ') }) : __('Ordner „{name}“ ist auf dem neuesten Stand', { name: link.name }),
        'ok',
        txIds.length ? { label: __('Rückgängig'), run: () => ctx.undo(txIds) } : undefined,
      );
    }
    if (opts.interactive && r.value.conflicts.length && !opts.resolve) {
      const resolve = await openConflicts(r.value.conflicts);
      if (resolve) {
        running = false;
        return await syncFolder(ctx, link, { interactive: true, resolve });
      }
    }
    return r.value;
  } catch (e) {
    if (opts.interactive) toast(__('Ordner-Abgleich fehlgeschlagen: {message}', { message: (e as Error).message }), 'bad');
    return null;
  } finally {
    running = false;
  }
}

function openProblems(problems: FolderSyncResult['problems']): void {
  const { d, form } = dialog('folder-problems');
  const ul = el('ul', 'problem-list');
  for (const p of problems.slice(0, 50)) ul.append(el('li', undefined, p.path ? `${p.path}: ${p.message}` : p.message));
  form.append(el('h2', undefined, __('Abgleich nicht ausgeführt')), el('p', 'muted', __('Diese Dateien lassen sich nicht einlesen. Bitte im Ordner korrigieren; bis dahin bleibt alles unverändert.')), ul);
  const bar = el('div', 'actions');
  bar.append(button(__('Schließen'), 'primary', () => d.close()));
  form.append(bar);
  d.showModal();
}

const REASON: Record<FolderSyncResult['conflicts'][number]['reason'], string> = {
  both_changed: __('in beiden geändert'),
  first_link: __('erstes Verbinden, Inhalt verschieden'),
  file_changed_record_removed: __('Datei geändert, Eintrag gelöscht'),
  file_removed_record_changed: __('Datei gelöscht, Eintrag geändert'),
};

/** Konflikte einzeln entscheiden: Ordner oder CUONG OS. Liefert die Entscheidungen oder null (später entscheiden). */
function openConflicts(conflicts: FolderSyncResult['conflicts']): Promise<Record<string, FolderSide> | null> {
  return new Promise((resolve) => {
    const { d, form } = dialog('folder-conflicts');
    form.append(el('h2', undefined, __('Konflikte beim Abgleich')), el('p', 'muted', __('Diese Seiten wurden seit dem letzten Abgleich auf beiden Seiten geändert. Was soll gelten? Die andere Fassung wird überschrieben bzw. landet im Papierkorb.')));
    const pickers: { path: string; get(): FolderSide | 'later' }[] = [];
    for (const [i, c] of conflicts.slice(0, 200).entries()) {
      const r = radios<FolderSide | 'later'>(`conflict-${i}`, `${c.title} · ${c.path} (${REASON[c.reason]})`, [['folder', __('Ordner')], ['app', __('CUONG OS')], ['later', __('Später')]], 'later');
      r.box.dataset.role = 'folder-conflict';
      r.box.dataset.path = c.path;
      pickers.push({ path: c.path, get: r.get });
      form.append(r.box);
    }
    let answered = false;
    const done = (v: Record<string, FolderSide> | null) => {
      answered = true;
      resolve(v);
      d.close();
    };
    const bar = el('div', 'actions');
    const all = (side: FolderSide) => done(Object.fromEntries(conflicts.map((c) => [c.path, side])));
    const ok = button(__('Übernehmen'), 'primary', () => {
      const chosen = Object.fromEntries(pickers.map((p) => [p.path, p.get()]).filter(([, v]) => v !== 'later')) as Record<string, FolderSide>;
      done(Object.keys(chosen).length ? chosen : null);
    });
    ok.dataset.role = 'folder-conflicts-apply';
    bar.append(button(__('Alle aus dem Ordner'), 'ghost', () => all('folder')), button(__('Alle aus CUONG OS'), 'ghost', () => all('app')), button(__('Später'), 'ghost', () => done(null)), ok);
    form.append(bar);
    d.addEventListener('close', () => {
      if (!answered) resolve(null);
    });
    d.showModal();
  });
}

/**
 * Dialog „Ordner verbinden“: noch nicht verbunden → Einstellungen und Ordner wählen; verbunden → abgleichen oder trennen.
 * `onLinked` meldet die geänderte Verbindung (null = getrennt).
 */
export async function openFolderLinkDialog(ctx: FolderSyncContext, key: string, onLinked: (link: FolderLink | null) => void): Promise<void> {
  const t = ctx.table();
  const link = await getFolderLink(key);
  const { d, form } = dialog('folder-link-dialog');
  form.append(el('h2', undefined, __('Ordner verbinden – „{table}“', { table: t.name })));
  if (link) {
    const when = link.state?.at ? new Date(link.state.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : __('noch nie');
    form.append(
      el('p', undefined, __('Verbunden mit dem Ordner „{name}“. Zuletzt abgeglichen: {when}. Verbundene Dateien: {n}.', { name: link.name, when, n: link.state?.entries.length ?? 0 })),
      el('p', 'muted', __('CUONG OS gleicht alle 30 Sekunden und beim Zurückkehren in das Fenster ab, solange der Zugriff erlaubt ist. Konflikte werden nie automatisch überschrieben.')),
    );
    const bar = el('div', 'actions');
    const unlink = button(__('Trennen'), 'ghost danger', async () => {
      await deleteLink(key);
      d.close();
      onLinked(null);
      toast(__('Ordner getrennt – Dateien und Einträge bleiben, wie sie sind'));
    });
    unlink.dataset.role = 'folder-unlink';
    const now = button(__('Jetzt abgleichen'), 'primary', async () => {
      d.close();
      await syncFolder(ctx, link, { interactive: true });
      onLinked(link);
    });
    now.dataset.role = 'folder-sync-now';
    bar.append(unlink, button(__('Schließen'), 'ghost', () => d.close()), now);
    form.append(bar);
    d.showModal();
    return;
  }
  form.append(
    el('p', undefined, __('Die Seiten werden zu .md-Dateien in einem Ordner auf diesem Gerät (z. B. ein Obsidian-Vault in iCloud Drive) – und Dateien aus dem Ordner zu Seiten. Änderungen auf beiden Seiten werden abgeglichen.')),
    el('p', 'muted', __('Der Ordner gilt nur in diesem Browser auf diesem Gerät. Vorhandene Dateien bekommen beim Schreiben eine Zeile „forge_id“ im Kopf, damit Umbenennen erkannt wird.')),
  );
  const folder = folderSelect(t, loadObsidian(ctx.appId, t.id)?.folderField ?? defaultFolderField(t));
  const prefer = radios<FolderSide | 'ask'>('folder-prefer', __('Wenn eine Seite schon in beiden existiert (erstes Verbinden)'), [['folder', __('Fassung aus dem Ordner übernehmen')], ['app', __('Fassung aus CUONG OS in den Ordner schreiben')], ['ask', __('Einzeln entscheiden')]], 'folder');
  form.append(folder.box, prefer.box);
  const bar = el('div', 'actions');
  const pick = button(__('Ordner wählen …'), 'primary', async () => {
    let handle: DirHandle;
    try {
      handle = await (globalThis as unknown as { showDirectoryPicker(o: object): Promise<DirHandle> }).showDirectoryPicker({ id: 'cuong-folder', mode: 'readwrite' });
    } catch {
      return; // abgebrochen
    }
    const p = prefer.get();
    const created: FolderLink = { key, handle, name: handle.name, folderField: folder.get(), ...(p !== 'ask' ? { prefer: p } : {}), state: null };
    await putLink(created);
    d.close();
    onLinked(created);
    await syncFolder(ctx, created, { interactive: true });
    onLinked(created);
  });
  pick.dataset.role = 'folder-pick';
  bar.append(button(__('Abbrechen'), 'ghost', () => d.close()), pick);
  form.append(bar);
  d.showModal();
}

/** Hintergrund-Abgleich für die angezeigte Tabelle: alle 30 Sekunden und beim Zurückkehren ins Fenster. */
export function startFolderAutoSync(run: () => Promise<void>): () => void {
  const timer = setInterval(() => void run(), 30_000);
  const onFocus = () => void run();
  window.addEventListener('focus', onFocus);
  return () => {
    clearInterval(timer);
    window.removeEventListener('focus', onFocus);
  };
}
