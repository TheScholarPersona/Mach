/**
 * CUONG-OS-Hülle (Vorschau): eine HTML-Datei mit SQLite-WASM (OPFS) im Worker, Data Engine und Runtime-Oberfläche.
 */
import './style.css';
import { wasmGzBase64 } from 'virtual:forge-sqlite-wasm';
import { startNexus, type NexusTarget } from './ui/nexus.ts';
import { openNewAppDialog } from './ui/templates.ts';
import { renderHealthPage } from './ui/health.ts';
import { renderTimelinePage } from './ui/timeline.ts';
import { renderTasksPage } from './ui/tasks.ts';
import { renderCalendarPage } from './ui/calendar.ts';
import { renderPlanningPage } from './ui/planning.ts';
import { renderDocumentsPage } from './ui/documents.ts';
import { renderAssistantPage } from './ui/assistant.ts';
import { OPEN_RECORD_EVENT, setCiteProvider } from './ui/markdown.ts';
import { MIND_EVENT, renderMindPage, type MindFocus } from './ui/mind.ts';
import { connect } from './rpc.ts';
import { connectHttp } from './rpc-http.ts';
import { ensureLogin, httpHooks, SERVER_MODE, serverPanel } from './ui/server.ts';
import { followNotifications, listenForTaps, notificationsPanel, resumeNotifications } from './ui/notifications.ts';
import { runSelfTest, type Check } from './selftest.ts';
import { startApp } from './ui/app.ts';
import { startStudio } from './ui/studio.ts';
import { newAppDefinition } from '@forge/studio-core';
import type { NotifyTarget } from '@forge/app-service';
import { button, confirmBox, el, toast } from './ui/dom.ts';
import { deliver } from './ui/files.ts';
import { preRestorePassphrase, protectionPanel, runBackup } from './ui/backup.ts';
import ForgeWorker from './worker/forge.worker.ts?worker&inline';
import { startRunner } from './runner.ts';
import { canImportFolder, importHtmlFile, renderHtmlAppPage } from './ui/html-app.ts';
import { effectiveConnectSrc, mirrorNetworkAllow, renderIntegrationsPage } from './ui/integrations.ts';
import { renderHelpPage } from './ui/help.ts';
import { databasesPanel, pickVerifiedBackup } from './ui/databases.ts';
import { onProposal, restartRelayClient } from './ui/rest-api.ts';
import { restartAppleLoop, runAppleNow } from './ui/apple.ts';
import { restartSyncLoop, syncPanel } from './ui/sync.ts';
import { icon, logoMark, withIcon, type IconName } from './ui/icons.ts';
import type { ForgeApi, InitInfo } from './worker/protocol.ts';
import { __, LANGS, lang, setLang, applyLang, type Lang } from './ui/i18n.ts';
import { announceNewNotices, noticesButton } from './ui/notices.ts';
import { openAiDraftDialog } from './ui/ai-draft.ts';
import { startOffline } from './ui/offline.ts';
import { commandMenuButton, installCommandShortcut, type CommandMenuContext } from './ui/command-menu.ts';
import { pageHead } from './ui/motif.ts';

const root = document.getElementById('app')!;
/** Runner-Modus (HTML-Apps, ADR-0035): nur vom Boot-Skript gesetzt – opake Sandbox, eigene CSP. */
const RUNNER = document.documentElement.hasAttribute('data-forge-runner');
const checks: Check[] = RUNNER ? [] : runSelfTest();
const g = globalThis as unknown as { __forgeSelfTest: Check[]; __forgeInfo?: InitInfo };
g.__forgeSelfTest = checks;

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function message(title: string, text: string, kind: 'warn' | 'bad' = 'warn'): HTMLElement {
  const s = el('section', `notice ${kind}`);
  s.append(el('h2', undefined, title), el('p', undefined, text));
  return s;
}

const storageUse = (api: ForgeApi) =>
  button(__('Speicherbelegung'), 'ghost', async () => {
    const s = await api.storageInfo();
    toast(__('{kb} KB, {n} Journal-Einträge', { kb: (s.sizeBytes / 1024).toFixed(0), n: s.journalEntries }));
  });

function diagnostics(api: ForgeApi | null, info: InitInfo | null): HTMLElement {
  const d = el('details', 'diagnostics');
  d.append(el('summary', undefined, __('Diagnose · CUONG OS {v}', { v: __FORGE_VERSION__ })));
  const t = el('table', 'kv');
  const row = (k: string, v: string, status?: Check['status']) => {
    const tr = el('tr');
    const td = el('td');
    if (status) td.append(el('span', `badge ${status}`, status === 'ok' ? '✓' : status === 'bad' ? '✗' : '!'));
    td.append(document.createTextNode(v));
    tr.append(el('td', undefined, k), td);
    t.append(tr);
  };
  for (const c of checks) row(c.name, c.detail, c.status);
  if (info) {
    row('SQLite', info.sqliteVersion, 'ok');
    row(__('Speicher'), info.server ? __('Anwendungsserver, zentral') : info.persistent ? __('OPFS (opfs-sahpool), dauerhaft') : __('Arbeitsspeicher – {reason}', { reason: info.fallbackReason ?? '' }), info.persistent ? 'ok' : 'warn');
    row(__('Adresse der Daten'), location.origin);
    row(__('Workspace · Gerät'), `${info.workspaceId} · ${info.deviceId}`);
  }
  const persistRow = el('div', 'diag-actions');
  if (api && info?.server) persistRow.append(storageUse(api));
  else if (api) {
    persistRow.append(
      button(__('Speicher dauerhaft anfordern'), 'ghost', async () => {
        const ok = await navigator.storage?.persist?.();
        toast(ok ? __('Dauerhafter Speicher gewährt') : __('Nicht gewährt (Safari gewährt das meist nur für Home-Bildschirm-Apps)'), ok ? 'ok' : 'bad');
      }),
      storageUse(api),
    );
  }
  d.append(t, persistRow);
  return d;
}

const DAY = 24 * 60 * 60 * 1000;
const BACKUP_WARN_DAYS = 7;

function backupAge(lastBackupAt: string | null): { text: string; warn: boolean } {
  if (!lastBackupAt) return { text: __('Noch kein Backup'), warn: true };
  const days = Math.floor((Date.now() - Date.parse(lastBackupAt)) / DAY);
  const text = days <= 0 ? __('Backup: heute') : days === 1 ? __('Backup: gestern') : __('Backup: vor {days} Tagen', { days });
  return { text, warn: days >= BACKUP_WARN_DAYS };
}

/** Bestätigungsdialog mit Zusammenfassung des geprüften Backups. */
function confirmRestore(report: Awaited<ReturnType<ForgeApi['verifyBackup']>>['report']): Promise<boolean> {
  return new Promise((resolve) => {
    const d = el('dialog', 'sheet');
    const box = el('div', 'form');
    box.append(el('h2', undefined, __('Backup wiederherstellen?')));
    const s = report.summary!;
    box.append(el('p', undefined, __('Backup „{name}“ vom {date} – geprüft, Prüfsummen und Datenbank in Ordnung.', { name: s.workspaceName, date: new Date(s.createdAt).toLocaleString('de-DE') })));
    const ul = el('ul');
    for (const a of s.apps) for (const t of a.tables) ul.append(el('li', undefined, __('{app} · {table}: {n} Einträge', { app: a.name, table: t.name, n: t.records })));
    box.append(ul);
    for (const w of report.warnings) box.append(el('p', 'meta', __('Hinweis: {text}', { text: w })));
    box.append(el('p', 'notice-text', __('Der aktuelle Stand wird dabei ERSETZT. Vorher wird er automatisch als Backup-Datei gesichert.')));
    const actions = el('div', 'form-actions');
    const close = (v: boolean) => {
      d.close();
      d.remove();
      resolve(v);
    };
    actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => close(false)), button(__('Wiederherstellen'), 'danger solid', () => close(true)));
    box.append(actions);
    d.append(box);
    d.addEventListener('cancel', () => close(false));
    document.body.append(d);
    d.showModal();
  });
}

function dataPanel(api: ForgeApi, last: string | null, onRestored: (info: InitInfo) => Promise<void>, onBackup: () => Promise<void>): HTMLElement {
  const s = el('section', 'data-panel');
  s.append(el('h2', undefined, __('Daten & Sicherung')));
  const age = backupAge(last);
  s.append(el('p', age.warn ? 'warn-text' : 'muted', last ? __('Letztes Backup: {date}', { date: new Date(last).toLocaleString('de-DE') }) : SERVER_MODE ? __('Es wurde noch kein eigenes Backup erstellt. Bitte regelmäßig an einem anderen Ort sichern.') : __('Es wurde noch kein Backup erstellt. Bitte regelmäßig sichern – die Daten liegen nur in diesem Browser.')));
  const actions = el('div', 'diag-actions');
  actions.append(
    button(__('Backup erstellen'), 'primary', async () => {
      if (await runBackup(api)) await onBackup();
    }),
    button(__('Backup wiederherstellen …'), 'ghost', async () => {
      const v = await pickVerifiedBackup(api);
      if (!v) return;
      const { token, report } = v;
      if (!(await confirmRestore(report))) return;
      const opts = await preRestorePassphrase(api);
      if (!opts) return;
      const out = await api.restoreBackup(token, opts);
      if (!out.ok) return toast(out.error.message, 'bad');
      const res = out.value;
      await deliver(res.preRestore);
      toast(__('Backup wiederhergestellt; bisheriger Stand wurde gesichert'));
      await onRestored(res.info);
    }),
  );
  s.append(actions);
  return s;
}

type Route = { kind: 'app'; appId: string; mode: 'data' | 'studio'; open?: NexusTarget } | { kind: 'settings' } | { kind: 'integrations' } | { kind: 'help' } | { kind: 'nexus' } | { kind: 'health' } | { kind: 'timeline' } | { kind: 'tasks' } | { kind: 'planning' } | { kind: 'calendar' } | { kind: 'documents' } | { kind: 'assistant' } | { kind: 'mind'; focus?: MindFocus } | { kind: 'html'; id: string };

function snapshotPanel(api: ForgeApi, onRestored: () => Promise<void>): HTMLElement {
  const s = el('section', 'data-panel');
  s.append(el('h2', undefined, __('Schnappschüsse')), el('p', 'muted', __('Vor jeder Veröffentlichung im Studio und vor Plattform-Updates legt CUONG OS automatisch einen Schnappschuss an (die letzten 5).')));
  const list = el('div', 'snapshot-list');
  s.append(list);
  void api.listSnapshots().then((items) => {
    if (!items.length) return void list.append(el('p', 'muted', __('Noch keine Schnappschüsse.')));
    for (const it of items) {
      const row = el('div', 'snapshot-row');
      row.dataset.role = 'snapshot';
      row.append(el('span', undefined, `${new Date(it.createdAt).toLocaleString('de-DE')} · ${it.reason} · ${(it.sizeBytes / 1024).toFixed(0)} KB`));
      const actions = el('span', 'diag-actions');
      actions.append(
        button(__('Herunterladen'), 'ghost small', async () => {
          const f = await api.downloadSnapshot(it.ref);
          if (f) await deliver(f);
        }),
        button(__('Wiederherstellen'), 'ghost small danger', async () => {
          if (!(await confirmBox(__('Schnappschuss wiederherstellen?'), __('Der aktuelle Stand wird vorher als Backup gesichert und dann ersetzt.'), __('Wiederherstellen')))) return;
          let r = await api.restoreSnapshot(it.ref);
          if ('error' in r && r.code === 'backup.passphrase_required') {
            const opts = await preRestorePassphrase(api);
            if (!opts) return;
            r = await api.restoreSnapshot(it.ref, opts);
          }
          if ('error' in r) return toast(r.error, 'bad');
          await deliver(r.preRestore);
          toast(__('Schnappschuss wiederhergestellt; bisheriger Stand wurde gesichert'));
          await onRestored();
        }),
      );
      row.append(actions);
      list.append(row);
    }
  });
  const integrity = button(__('Integrität prüfen'), 'ghost', async () => {
    const r = await api.checkIntegrity();
    const warn = r.apps.flatMap((a) => a.requiredEmpty.map((x) => __('{label}: {n} leer', { label: x.label, n: x.count })));
    toast(r.ok ? __('Integrität in Ordnung') + (warn.length ? __(' · Hinweise: {list}', { list: warn.join(', ') }) : '') : __('Probleme gefunden: {list}', { list: [...r.sqlite.filter((x) => x !== 'ok'), ...r.apps.flatMap((a) => a.missingColumns.map((m) => __('Spalte fehlt: {label}', { label: m.label })))].join('; ') }), r.ok ? 'ok' : 'bad');
  });
  s.append(el('div', 'diag-actions'), integrity);
  return s;
}

/** Sprachwahl (ADR-0068): Deutsch oder Englisch, gilt nach dem Neuladen der Seite. */
function langSwitch(): HTMLElement {
  const box = el('label', 'lang-switch');
  const sel = el('select');
  sel.dataset.role = 'lang-switch';
  sel.setAttribute('aria-label', 'Sprache / Language');
  for (const l of LANGS) {
    const o = el('option', undefined, l.label);
    o.value = l.id;
    sel.append(o);
  }
  sel.value = lang();
  sel.addEventListener('change', () => setLang(sel.value as Lang));
  box.append(icon('globe', 'icon'), sel);
  return box;
}

async function boot(): Promise<void> {
  // Zwei Betriebsarten, eine Schnittstelle: Kern im Worker dieses Browsers oder auf dem Anwendungsserver (ADR-0113)
  const api = SERVER_MODE ? connectHttp(httpHooks) : connect(new ForgeWorker({ name: 'forge-db' }));
  let info = await api.init(SERVER_MODE ? new Uint8Array() : b64ToBytes(wasmGzBase64));
  g.__forgeInfo = info;
  // Hülle wie in Studio 3.0 (Stufe U1): Seitenleiste, Kopfzeile mit Pfad und Aktionen, Inhalt
  const shell = el('div', 'shell');
  const side = el('aside', 'sidebar');
  const workspace = el('div', 'workspace');
  const topbar = el('header', 'app-topbar');
  workspace.append(topbar);
  shell.append(side, workspace);
  root.replaceChildren(shell);
  // Startseite ist Nexus (Stufe E2) – wie in Studio 3.0
  let route: Route = { kind: 'nexus' };

  /** Nur beim Seitenwechsel blendet der Inhalt ein, nicht beim Neuzeichnen derselben Seite. */
  let entering = true;
  const go = async (r: Route) => {
    route = r;
    entering = true;
    await render();
  };
  // „Im Graph zeigen“ aus einem Eintrag (Stufe G3): Formular schließen, Umgebung im Wissensgraph öffnen
  // Zitat angeklickt (ADR-0073): Quelle in der Literatur-App öffnen
  setCiteProvider((keys) => api.citeResolve(keys));
  document.addEventListener(OPEN_RECORD_EVENT, (e) => {
    const t = (e as CustomEvent<NexusTarget>).detail;
    for (const d of document.querySelectorAll('dialog[open]')) (d as HTMLDialogElement).close();
    void go({ kind: 'app', appId: t.appId, mode: 'data', open: t });
  });
  document.addEventListener(MIND_EVENT, (e) => {
    const f = (e as CustomEvent<MindFocus>).detail;
    for (const d of document.querySelectorAll('dialog[open]')) (d as HTMLDialogElement).close();
    void go({ kind: 'mind', focus: f });
  });

  let showNotices: () => void = () => {};
  const setupNotifications = async () => {
    await go({ kind: 'settings' });
    workspace.querySelector('[data-role="notify-panel"]')?.scrollIntoView();
  };
  /** Zur Stelle, die eine angetippte Mitteilung nennt (ADR-0115). */
  const openTarget = async (t: NotifyTarget): Promise<void> => {
    if (!('appId' in t)) {
      if (t.kind === 'settings') return setupNotifications();
      if (t.kind !== 'notices') return go({ kind: t.kind });
      if (!topbar.childElementCount) await render(); // gleich beim Start: erst die Startseite darunter
      return showNotices();
    }
    if (!(await api.listApps()).some((a) => a.id === t.appId)) {
      toast(__('Die App zu dieser Mitteilung gibt es in der geöffneten Datenbank nicht.'), 'bad');
      return render();
    }
    await go({ kind: 'app', appId: t.appId, mode: 'data', ...(t.kind === 'record' ? { open: { appId: t.appId, tableId: t.tableId, recordId: t.recordId } } : {}) });
  };

  /** „+ Neue App“ (Stufe E3): leere App oder aus einer Vorlage (eingebaut, gespeichert, Datei). */
  async function newApp(): Promise<void> {
    const apps = await api.listApps();
    const res = await openNewAppDialog(api, async (name) => {
      const keys = new Set(apps.map((a) => a.key));
      const r = await api.createNewApp(newAppDefinition(name, keys));
      if (!r.ok) {
        toast(r.error.message, 'bad');
        return null;
      }
      toast(__('App „{name}“ angelegt', { name }));
      return r.value;
    });
    if (res) await go({ kind: 'app', appId: res.appId, mode: res.mode });
  }

  const navItem = (label: string, name: IconName, cls: string, onClick: () => unknown, role?: string): HTMLButtonElement => {
    const b = withIcon(button(label, cls, onClick), name);
    if (role) b.dataset.role = role;
    if (cls.includes(' active')) b.setAttribute('aria-current', 'page');
    return b;
  };

  // Befehlsmenü (ADR-0084): Orte und Befehle der Hülle; Apps, Tabellen und Einträge liefert das Menü selbst
  const menu = (): CommandMenuContext => ({
    api,
    open: (t) => {
      for (const d of document.querySelectorAll('dialog[open]')) (d as HTMLDialogElement).close();
      void go({ kind: 'app', appId: t.appId, mode: 'data', open: t });
    },
    commands: [
      { id: 'place:nexus', label: 'Nexus', group: 'place', keywords: [__('Start'), 'home', 'dashboard'], run: () => go({ kind: 'nexus' }) },
      { id: 'place:tasks', label: __('Aufgaben'), group: 'place', keywords: ['tasks', 'todo', __('Fällig'), __('Erledigen')], run: () => go({ kind: 'tasks' }) },
      { id: 'place:planning', label: __('Planung'), group: 'place', keywords: ['planning', __('Tag'), __('Woche'), __('Fokus'), __('Tagesplan'), __('Wochenplan')], run: () => go({ kind: 'planning' }) },
      { id: 'place:calendar', label: __('Kalender'), group: 'place', keywords: ['calendar', __('Termine'), __('Monat')], run: () => go({ kind: 'calendar' }) },
      { id: 'place:documents', label: __('Dokumente'), group: 'place', keywords: ['documents', 'files', __('Dateien'), __('Bilder'), 'PDF'], run: () => go({ kind: 'documents' }) },
      { id: 'place:assistant', label: __('Assistent'), group: 'place', keywords: ['assistant', 'ai', __('KI'), __('Frage'), __('Lokale KI')], run: () => go({ kind: 'assistant' }) },
      { id: 'place:timeline', label: __('Zeitstrahl'), group: 'place', keywords: ['timeline', __('Verlauf')], run: () => go({ kind: 'timeline' }) },
      { id: 'place:mind', label: 'Mind', group: 'place', keywords: [__('Wissensgraph'), 'graph'], run: () => go({ kind: 'mind' }) },
      { id: 'place:health', label: __('Systemzustand'), group: 'place', keywords: ['health', __('Status')], run: () => go({ kind: 'health' }) },
      { id: 'place:settings', label: __('Daten & Sicherung'), group: 'place', keywords: ['backup', __('Datenbank'), 'sync', __('Synchronisation'), __('Einstellungen')], run: () => go({ kind: 'settings' }) },
      ...(SERVER_MODE ? [{ id: 'place:notifications', label: __('Mitteilungen'), group: 'place' as const, keywords: ['push', 'notifications', __('Benachrichtigungen'), __('Ruhezeit'), __('Tagesübersicht'), 'iPhone'], run: setupNotifications }] : []),
      { id: 'place:integrations', label: __('Integrationen'), group: 'place', keywords: ['api', 'mcp', __('KI'), __('Vorschläge'), __('Netz-Freigaben')], run: () => go({ kind: 'integrations' }) },
      { id: 'place:help', label: __('Hilfe'), group: 'place', keywords: ['help', __('Anleitung')], run: () => go({ kind: 'help' }) },
      { id: 'cmd:new-app', label: __('Neue App'), group: 'command', keywords: [__('Vorlage'), __('anlegen')], run: () => newApp() },
      {
        id: 'cmd:backup',
        label: __('Backup erstellen'),
        group: 'command',
        keywords: [__('sichern'), __('Sicherung')],
        run: async () => {
          if (await runBackup(api)) await render();
        },
      },
      {
        id: 'cmd:sync',
        label: __('Jetzt synchronisieren'),
        group: 'command',
        keywords: ['sync', __('abgleichen'), __('Geräte')],
        run: async () => {
          const r = await api.syncNow();
          if (!r.ok) return toast(r.error.message, 'bad');
          toast(r.value.applied ? __('{n} Änderungen von anderen Geräten übernommen', { n: r.value.applied }) : __('Synchronisiert – nichts Neues'));
          if (r.value.applied) await render();
        },
      },
      {
        id: 'cmd:apple',
        label: __('Mit Apple abgleichen'),
        group: 'command',
        keywords: ['apple', __('Kalender'), __('Erinnerungen'), __('abgleichen')],
        run: async () => {
          if (await runAppleNow(api)) await render();
        },
      },
      {
        id: 'cmd:html-import',
        label: __('HTML einlesen'),
        group: 'command',
        keywords: [__('HTML-App'), __('Datei')],
        run: async () => {
          const id = await importHtmlFile(api);
          if (id) await go({ kind: 'html', id });
        },
      },
      ...(route.kind === 'app'
        ? (() => {
            const r = route;
            return [{ id: 'cmd:toggle-studio', label: r.mode === 'studio' ? __('Zu den Daten wechseln') : __('Im Studio öffnen'), group: 'command' as const, keywords: ['studio', __('Daten')], run: () => go({ kind: 'app', appId: r.appId, mode: r.mode === 'studio' ? 'data' : 'studio' }) }];
          })()
        : []),
    ],
  });
  installCommandShortcut(menu);

  // Neue Hinweise aus Automationen melden (ADR-0071): beim Start nur die Zahl an der Glocke, danach ein Toast
  let refreshBell: () => Promise<void> = async () => {};
  const seenNotices = new Set<string>();
  let firstNotices = true;
  const pollNotices = async () => {
    const changed = await announceNewNotices(api, seenNotices, firstNotices).catch(() => false);
    firstNotices = false;
    if (changed) await refreshBell();
  };
  setTimeout(() => void pollNotices(), 3_000);
  setInterval(() => void pollNotices(), 20_000);

  /** Seitenleiste und Kopfzeile (Pfad, Speicherstatus, Backup). */
  async function renderSidebar(): Promise<void> {
    const openProposals = (await api.listProposals({ pendingOnly: true })).length;
    const apps = await api.listApps();
    const { lastBackupAt } = await api.settings();
    const age = backupAge(lastBackupAt);
    const brand = el('div', 'brand-row');
    const names = el('div', 'brand-names');
    names.append(el('span', 'brand', 'CUONG OS'), el('span', 'brand-sub', __('Studio · {v}', { v: __FORGE_VERSION__ })));
    brand.append(logoMark(), names);
    const list = el('nav', 'app-nav');
    list.setAttribute('aria-label', __('Navigation'));
    list.append(
      el('div', 'side-label', __('Arbeitsbereich')),
      navItem(info.database.name, 'data', 'nav-item db-switch', () => go({ kind: 'settings' }), 'db-switch'),
      navItem('Nexus', 'nexus', `nav-item nexus-link${route.kind === 'nexus' ? ' active' : ''}`, () => go({ kind: 'nexus' }), 'nexus-link'),
      navItem(__('Aufgaben'), 'check', `nav-item${route.kind === 'tasks' ? ' active' : ''}`, () => go({ kind: 'tasks' }), 'tasks-link'),
      navItem(__('Planung'), 'gantt', `nav-item${route.kind === 'planning' ? ' active' : ''}`, () => go({ kind: 'planning' }), 'planning-link'),
      navItem(__('Kalender'), 'calendar', `nav-item${route.kind === 'calendar' ? ' active' : ''}`, () => go({ kind: 'calendar' }), 'calendar-link'),
      navItem(__('Dokumente'), 'file', `nav-item${route.kind === 'documents' ? ' active' : ''}`, () => go({ kind: 'documents' }), 'documents-link'),
      navItem(__('Assistent'), 'spark', `nav-item${route.kind === 'assistant' ? ' active' : ''}`, () => go({ kind: 'assistant' }), 'assistant-link'),
      navItem(__('Zeitstrahl'), 'timeline', `nav-item${route.kind === 'timeline' ? ' active' : ''}`, () => go({ kind: 'timeline' }), 'timeline-link'),
      navItem('Mind', 'mind', `nav-item${route.kind === 'mind' ? ' active' : ''}`, () => go({ kind: 'mind' }), 'mind-link'),
      el('div', 'side-label', __('Anwendungen')),
    );
    for (const a of apps) {
      const b = navItem(a.name + (a.hasDraft ? ' •' : ''), 'app', `nav-item${route.kind === 'app' && route.appId === a.id ? ' active' : ''}`, () => go({ kind: 'app', appId: a.id, mode: route.kind === 'app' ? route.mode : 'data' }), 'app-link');
      if (a.hasDraft) b.title = __('Unveröffentlichter Entwurf vorhanden');
      list.append(b);
    }
    list.append(navItem(__('Neue App'), 'plus', 'nav-item add', () => newApp(), 'new-app'));
    // HTML-Apps (Stufe K1): eingelesene interaktive HTML-Dateien, isoliert ausgeführt
    const htmlApps = await api.listHtmlApps();
    list.append(el('div', 'side-label', __('HTML-Apps')));
    for (const h of htmlApps) {
      list.append(navItem(h.archived ? __('{name} · abgelöst', { name: h.name }) : h.name, 'html', `nav-item${h.archived ? ' archived' : ''}${route.kind === 'html' && route.id === h.id ? ' active' : ''}`, () => go({ kind: 'html', id: h.id }), 'html-link'));
    }
    list.append(navItem(__('HTML einlesen'), 'upload', 'nav-item add', async () => {
      const id = await importHtmlFile(api);
      if (id) await go({ kind: 'html', id });
    }, 'html-import'));
    if (canImportFolder()) {
      list.append(navItem(__('Ordner einlesen'), 'upload', 'nav-item add', async () => {
        const id = await importHtmlFile(api, { directory: true });
        if (id) await go({ kind: 'html', id });
      }, 'html-import-folder'));
    }
    const bottom = el('div', 'side-bottom');
    const pill = el('span', `status ${age.warn ? 'warn' : 'ok'}`, age.text);
    pill.dataset.role = 'backup-status';
    bottom.append(
      el('div', 'side-label', __('System')),
      navItem(__('Systemzustand'), 'health', `nav-item${route.kind === 'health' ? ' active' : ''}`, () => go({ kind: 'health' }), 'health-link'),
      navItem(__('Daten & Sicherung'), 'data', `nav-item${route.kind === 'settings' ? ' active' : ''}`, () => go({ kind: 'settings' }), 'settings-link'),
      navItem(openProposals ? __('Integrationen ({n})', { n: openProposals }) : __('Integrationen'), 'plug', `nav-item${route.kind === 'integrations' ? ' active' : ''}`, () => go({ kind: 'integrations' }), 'integrations-link'),
      navItem(__('Hilfe'), 'help', `nav-item${route.kind === 'help' ? ' active' : ''}`, () => go({ kind: 'help' }), 'help-link'),
      pill,
      langSwitch(),
    );
    side.replaceChildren(brand, list, bottom);
    // Schmale Ansicht: aktiven Eintrag in der waagerechten Leiste sichtbar halten
    if (matchMedia('(max-width: 760px)').matches) side.querySelector('.nav-item.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });

    // Kopfzeile: Pfad (Arbeitsbereich › Seite › Bereich) und globale Aktionen
    const crumbs: string[] = [__('Arbeitsbereich')];
    if (route.kind === 'nexus') crumbs.push('Nexus');
    else if (route.kind === 'timeline') crumbs.push(__('Zeitstrahl'));
    else if (route.kind === 'tasks') crumbs.push(__('Aufgaben'));
    else if (route.kind === 'planning') crumbs.push(__('Planung'));
    else if (route.kind === 'calendar') crumbs.push(__('Kalender'));
    else if (route.kind === 'documents') crumbs.push(__('Dokumente'));
    else if (route.kind === 'assistant') crumbs.push(__('Assistent'));
    else if (route.kind === 'mind') crumbs.push('Mind');
    else if (route.kind === 'health') crumbs.push(__('Systemzustand'));
    else if (route.kind === 'settings') crumbs.push(__('Daten & Sicherung'));
    else if (route.kind === 'integrations') crumbs.push(__('Integrationen'));
    else if (route.kind === 'help') crumbs.push(__('Hilfe'));
    else if (route.kind === 'html') {
      const id = route.id;
      crumbs.push(__('HTML-Apps'), htmlApps.find((h) => h.id === id)?.name ?? __('HTML-App'));
    } else {
      const r = route;
      crumbs.push(apps.find((a) => a.id === r.appId)?.name ?? __('App'), r.mode === 'studio' ? __('Studio') : __('Daten'));
    }
    const trail = el('nav', 'crumbs');
    trail.setAttribute('aria-label', __('Pfad'));
    crumbs.forEach((c, i) => {
      if (i) trail.append(icon('chevron', 'icon crumb-sep'));
      const last = i === crumbs.length - 1;
      const span = el('span', last ? 'crumb current' : 'crumb', c);
      if (last) span.setAttribute('aria-current', 'page');
      trail.append(span);
    });
    const storage = el('span', `storage-state ${info.persistent ? 'ok' : 'warn'}`, info.server ? __('Server · zentral') : info.persistent ? __('OPFS · dauerhaft') : __('Nur Arbeitsspeicher'));
    storage.title = info.server ? __('Daten liegen zentral auf dem Anwendungsserver {address}.', { address: location.host }) : info.persistent ? __('Daten liegen dauerhaft im Browserspeicher (OPFS) dieser Adresse.') : __('Keine dauerhafte Speicherung: {reason}', { reason: info.fallbackReason ?? __('unbekannt') });
    const backupBtn = withIcon(button(__('Backup'), 'ghost top-action', async () => {
      if (await runBackup(api)) await render();
    }, __('Backup jetzt erstellen')), 'download');
    const actions = el('div', 'top-actions');
    // Umschalter Daten | Studio einer App sitzt in der Kopfzeile (wie in Studio 3.0)
    if (route.kind === 'app') {
      const r = route;
      const tabs = el('div', 'mode-tabs');
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', __('Bereich der App'));
      for (const [mode, label] of [['data', __('Daten')], ['studio', __('Studio')]] as const) {
        const b = button(label, `mode-tab${r.mode === mode ? ' active' : ''}`, () => go({ kind: 'app', appId: r.appId, mode }));
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(r.mode === mode));
        b.dataset.role = `mode-${mode}`;
        tabs.append(b);
      }
      actions.append(tabs);
    }
    // Hinweise aus Automationen (ADR-0071)
    const bell = noticesButton(api, (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: { appId: t.appId, tableId: t.tableId, ...(t.recordId ? { recordId: t.recordId } : {}) } }), (id) => apps.find((a) => a.id === id)?.name ?? __('App'), SERVER_MODE ? () => void setupNotifications() : undefined);
    refreshBell = bell.refresh;
    showNotices = bell.show;
    actions.append(commandMenuButton(menu), bell.root, storage, backupBtn);
    topbar.replaceChildren(trail, actions);
  }

  async function render(): Promise<void> {
    // Späte Antworten einer früheren Seite dürfen eine neuere Navigation nicht überschreiben.
    const content = el('section', 'content');
    if (entering) {
      entering = false;
      content.classList.add('enter');
      setTimeout(() => content.classList.remove('enter'), 1_200);
    }
    workspace.replaceChildren(topbar, content);
    await renderSidebar();
    if (!content.isConnected) return;
    if (route.kind === 'nexus') {
      const { lastBackupAt, onboardingDismissed } = await api.settings();
      await startNexus(content, api, (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }), {
        info,
        selfTestFailures: checks.filter((c) => c.status === 'bad').map((c) => c.name),
        onboardingDismissed,
        lastBackupAt,
        openHealth: () => void go({ kind: 'health' }),
        newApp: () => void newApp(),
        newAiApp: () =>
          void openAiDraftDialog({
            api,
            onAccept: async (definition, studio) => {
              const r = await api.createAiApp(definition);
              if (!r.ok) {
                toast(r.error.message, 'bad');
                return false;
              }
              toast(__('App „{name}“ angelegt', { name: definition.app.name }));
              await go({ kind: 'app', appId: r.value, mode: studio ? 'studio' : 'data' });
              return true;
            },
          }),
        importHtml: async () => {
          const id = await importHtmlFile(api);
          if (id) await go({ kind: 'html', id });
        },
        openPage: (kind) => void go({ kind }),
        refresh: render,
        noticesChanged: async () => void (await refreshBell?.()),
      });
      return;
    }
    if (route.kind === 'html') {
      await renderHtmlAppPage(content, api, route.id, { onChanged: render, onDeleted: () => go({ kind: 'nexus' }), openApp: (appId) => go({ kind: 'app', appId, mode: 'data' }) });
      return;
    }
    if (route.kind === 'mind') {
      await renderMindPage(content, api, {
        open: (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }),
        ...(route.focus ? { focus: route.focus } : {}),
        setFocus: (f) => void go(f ? { kind: 'mind', focus: f } : { kind: 'mind' }),
      });
      return;
    }
    if (route.kind === 'assistant') {
      await renderAssistantPage(content, api, { open: (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }), integrations: () => void go({ kind: 'integrations' }) });
      return;
    }
    if (route.kind === 'documents') {
      await renderDocumentsPage(content, api, (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }));
      return;
    }
    if (route.kind === 'planning') {
      await renderPlanningPage(content, api, (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }));
      return;
    }
    if (route.kind === 'calendar') {
      await renderCalendarPage(content, api, (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }));
      return;
    }
    if (route.kind === 'tasks') {
      await renderTasksPage(content, api, (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }));
      return;
    }
    if (route.kind === 'timeline') {
      await renderTimelinePage(content, api, (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }), (appId) => void go({ kind: 'app', appId, mode: 'studio' }));
      return;
    }
    if (route.kind === 'health') {
      await renderHealthPage(content, api, info, checks.filter((c) => c.status === 'bad').map((c) => c.name), {
        openStudio: (appId) => void go({ kind: 'app', appId, mode: 'studio' }),
        openSettings: () => void go({ kind: 'settings' }),
      });
      const again = button(__('„Erste Schritte“ wieder einblenden'), 'ghost small', async () => {
        await api.setOnboardingDismissed(false);
        await go({ kind: 'nexus' });
      });
      content.append(again);
      return;
    }
    if (route.kind === 'help') {
      renderHelpPage(content);
      return;
    }
    if (route.kind === 'integrations') {
      await renderIntegrationsPage(content, api, async (txId) => {
        const r = await api.undo(txId);
        toast(r.ok ? __('Rückgängig gemacht') : r.error.message, r.ok ? 'ok' : 'bad');
      }, () => void renderSidebar());
      return;
    }
    if (route.kind === 'settings') {
      const { lastBackupAt } = await api.settings();
      const h = pageHead('page-head');
      h.append(el('p', 'eyebrow', __('System')), el('h1', 'page-title', __('Daten & Sicherung')), el('p', 'muted', SERVER_MODE ? __('Datenbanken, Backups, Verschlüsselung, Schnappschüsse und Diagnose – die Daten liegen zentral auf dem Server.') : __('Datenbanken, Backups, Verschlüsselung, Schnappschüsse und Diagnose – die Daten liegen nur in diesem Browser.')));
      const restored = async (i?: InitInfo) => {
        if (i) info = i;
        const apps = await api.listApps();
        await go(apps.length ? { kind: 'app', appId: apps[0]!.id, mode: 'data' } : { kind: 'settings' });
      };
      const dbChanged = async () => {
        // Umbenennen der geöffneten Datenbank: Name in Seitenleiste und Dateinamen sofort übernehmen
        const d = (await api.listDatabases()).databases.find((x) => x.id === info.database.id);
        if (d) info = { ...info, database: { id: d.id, name: d.name } };
        await render();
      };
      const dbs = await databasesPanel(api, info, { onChanged: dbChanged, onBackup: render });
      content.replaceChildren(h, ...(SERVER_MODE ? [await serverPanel(), await notificationsPanel(api)] : []), dbs, dataPanel(api, lastBackupAt, restored, render), await syncPanel(api, renderSidebar), protectionPanel(api, __('Arbeitsbereich {id}', { id: info.workspaceId }), render), snapshotPanel(api, () => restored()), diagnostics(api, info));
      return;
    }
    const r = route;
    const view = el('div', 'view');
    content.replaceChildren(view);
    if (r.mode === 'studio') await startStudio(view, api, r.appId, renderSidebar, () => go({ kind: 'nexus' }));
    else await startApp(view, api, r.appId, info, [], [], r.open ?? {}, t => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }));
    if (r.open && route === r) route = { kind: 'app', appId: r.appId, mode: r.mode }; // Einstieg nur einmal anwenden
  }

  // Netz-Freigaben für das Boot-Skript spiegeln (wirksam nach dem Neuladen, Stufe R1)
  // Hinweis nur, wenn die geladene Netzwerkregel tatsächlich abweicht (beim ersten Start gilt die Vorgabe bereits)
  const allow = await api.networkAllow();
  const active = effectiveConnectSrc();
  if (mirrorNetworkAllow(allow) && (allow.length !== active.length || allow.some((o) => !active.includes(o)))) toast(__('Netz-Freigaben aktualisiert – sie gelten nach dem Neuladen'));
  // Eigene REST-API (Stufe R2): mit dem lokalen Relay verbinden, falls eingeschaltet
  void restartRelayClient(api);
  // Synchronisation zwischen Geräten (ADR-0082): regelmäßig im Hintergrund; übernommene Änderungen erst auf Wunsch anzeigen
  restartSyncLoop(
    api,
    (n) => {
      void renderSidebar();
      toast(__('{n} Änderungen von anderen Geräten übernommen', { n }), 'ok', { label: __('Aktualisieren'), run: () => void render() });
    },
    () => toast(__('Synchronisation: neuer Konflikt'), 'bad', { label: __('Ansehen'), run: () => void go({ kind: 'settings' }) }),
  );
  // Apple Kalender und Erinnerungen (ADR-0106): alle fünf Minuten, solange das Fenster sichtbar ist; auf dem Server gleicht er selbst
  // ab, und hier erscheint nur das Ergebnis (ADR-0115)
  restartAppleLoop(
    api,
    (n) => {
      void renderSidebar();
      toast(__('{n} Änderungen aus Apple Kalender, Erinnerungen und Kontakten', { n }), 'ok', { label: __('Aktualisieren'), run: () => void render() });
    },
    () => toast(__('Abgleich mit Apple wartet auf Bestätigung – siehe Integrationen'), 'bad', { label: __('Ansehen'), run: () => void go({ kind: 'integrations' }) }),
  );
  // Agenten-API (ADR-0060): neuer Vorschlag eines Agenten → Hinweis mit Sprung zu den Vorschlägen
  onProposal((p) => {
    toast(p.method === 'app' ? __('{agent} schlägt die neue App „{app}“ vor', { agent: p.agent, app: p.tableName }) : p.method === 'extend' ? __('{agent} schlägt eine Ergänzung der App „{app}“ vor', { agent: p.agent, app: p.tableName }) : __('{agent} schlägt eine Änderung in „{table}“ vor', { agent: p.agent, table: p.tableName }), 'ok', { label: __('Ansehen'), run: () => void go({ kind: 'integrations' }) });
    void (route.kind === 'integrations' ? render() : renderSidebar());
  });
  // Mitteilung angetippt: gleich dorthin statt zur Startseite
  if (!SERVER_MODE || !(await followNotifications(openTarget))) await render();
  if (SERVER_MODE) void resumeNotifications().catch(() => {});
  if (!info.persistent) toast(__('Achtung: keine dauerhafte Speicherung – siehe Daten & Sicherung'), 'bad');
}

async function main(): Promise<void> {
  applyLang();
  if (SERVER_MODE) listenForTaps();
  else startOffline(); // Seite im Browser vorhalten, sobald cuong-os-sw.js daneben liegt (ADR-0098)
  root.replaceChildren(el('p', 'loading', __('CUONG OS wird gestartet …')));
  const run = async () => {
    try {
      if (SERVER_MODE) await ensureLogin(root);
      await boot();
    } catch (e) {
      root.replaceChildren(message(__('Start fehlgeschlagen'), String((e as Error)?.message ?? e), 'bad'), diagnostics(null, null));
    }
    document.body.dataset.ready = 'true';
  };
  // Nur ein Tab darf die Datenbank öffnen (opfs-sahpool, Spike S3). Auf dem Server arbeiten beliebig viele Fenster zugleich.
  if (SERVER_MODE || !('locks' in navigator)) return run();
  await navigator.locks.request('forge-db', { ifAvailable: true }, async (lock) => {
    if (!lock) {
      root.replaceChildren(message(__('CUONG OS ist bereits geöffnet'), __('CUONG OS läuft schon in einem anderen Tab oder Fenster dieser Adresse. Bitte dort weiterarbeiten oder den anderen Tab schließen und diese Seite neu laden.')));
      document.body.dataset.ready = 'true';
      return;
    }
    await run();
    await new Promise<never>(() => {}); // Sperre halten, solange der Tab offen ist
  });
}

if (RUNNER) startRunner();
else void main();
