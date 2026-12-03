/**
 * CUONG-OS-Hülle (Vorschau): eine HTML-Datei mit SQLite-WASM (OPFS) im Worker, Data Engine und Runtime-Oberfläche.
 * Beim ersten Start wird die Beispiel-App „Fahrzeugverwaltung“ installiert.
 */
import './style.css';
import { wasmGzBase64 } from 'virtual:forge-sqlite-wasm';
import { fahrzeugverwaltungTemplate } from './templates/fahrzeugverwaltung.ts';
import { startNexus, type NexusTarget } from './ui/nexus.ts';
import { openNewAppDialog } from './ui/templates.ts';
import { renderHealthPage } from './ui/health.ts';
import { renderTimelinePage } from './ui/timeline.ts';
import { MIND_EVENT, renderMindPage, type MindFocus } from './ui/mind.ts';
import { connect } from './rpc.ts';
import { runSelfTest, type Check } from './selftest.ts';
import { startApp } from './ui/app.ts';
import { startStudio } from './ui/studio.ts';
import { newAppDefinition } from '@forge/studio-core';
import { button, confirmBox, el, newOpId, toast } from './ui/dom.ts';
import { deliver, pickFile } from './ui/files.ts';
import { askKey, askPassphrase, preRestorePassphrase, protectionPanel, runBackup } from './ui/backup.ts';
import ForgeWorker from './worker/forge.worker.ts?worker&inline';
import { startRunner } from './runner.ts';
import { canImportFolder, importHtmlFile, renderHtmlAppPage } from './ui/html-app.ts';
import { effectiveConnectSrc, mirrorNetworkAllow, renderIntegrationsPage } from './ui/integrations.ts';
import { renderHelpPage } from './ui/help.ts';
import { restartRelayClient } from './ui/rest-api.ts';
import { icon, logoMark, withIcon, type IconName } from './ui/icons.ts';
import type { ForgeApi, InitInfo } from './worker/protocol.ts';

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

/** Beispieldaten für die Fahrzeugverwaltung (nur auf Wunsch). */
async function insertSamples(api: ForgeApi, appId: string): Promise<number> {
  const V = 'tbl_8k2m4q7x1p';
  const H = 'tbl_1z3x5c7v9b';
  const rows: [string, Record<string, unknown>][] = [
    [V, { fld_9b1n3m5k7j: 'M-AB 1234', fld_3n9v0r2k1a: 'Volkswagen', fld_6h8j0k2l4z: 'Golf', fld_7p1x5m8q2c: 2_499_900n, fld_1w3e5r7t9y: '2021-04-15', fld_0q4w6e8r1t: 48_200, fld_5t7y9u1i3o: 'opt_benzin0001', fld_8u0i2o4p6a: true }],
    [V, { fld_9b1n3m5k7j: 'M-EL 42E', fld_3n9v0r2k1a: 'Tesla', fld_6h8j0k2l4z: 'Model 3', fld_7p1x5m8q2c: 4_190_000n, fld_1w3e5r7t9y: '2023-09-01', fld_0q4w6e8r1t: 21_050, fld_5t7y9u1i3o: 'opt_elektro001', fld_8u0i2o4p6a: true }],
    [V, { fld_9b1n3m5k7j: 'FS-XY 77', fld_3n9v0r2k1a: 'BMW', fld_6h8j0k2l4z: '320d Touring', fld_7p1x5m8q2c: 3_150_050n, fld_1w3e5r7t9y: '2018-02-20', fld_0q4w6e8r1t: 163_400, fld_5t7y9u1i3o: 'opt_diesel0001', fld_8u0i2o4p6a: false }],
    [H, { fld_7c9v1b3n5m: 'Erika Mustermann', fld_0x2c4v6b8n: 'erika@example.org', fld_3v5b7n9m1q: '+49891234567' }],
  ];
  let n = 0;
  for (const [t, v] of rows) if ((await api.create(appId, t, v as never, newOpId())).ok) n++;
  return n;
}

function diagnostics(api: ForgeApi | null, info: InitInfo | null, appId: string | null, onChange: () => Promise<void>): HTMLElement {
  const d = el('details', 'diagnostics');
  d.append(el('summary', undefined, `Diagnose · CUONG OS ${__FORGE_VERSION__}`));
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
    row('Speicher', info.persistent ? 'OPFS (opfs-sahpool), dauerhaft' : `Arbeitsspeicher – ${info.fallbackReason ?? ''}`, info.persistent ? 'ok' : 'warn');
    row('Adresse der Daten', location.origin);
    row('Workspace · Gerät', `${info.workspaceId} · ${info.deviceId}`);
  }
  const persistRow = el('div', 'diag-actions');
  if (api && appId) {
    persistRow.append(
      button('Speicher dauerhaft anfordern', 'ghost', async () => {
        const ok = await navigator.storage?.persist?.();
        toast(ok ? 'Dauerhafter Speicher gewährt' : 'Nicht gewährt (Safari gewährt das meist nur für Home-Bildschirm-Apps)', ok ? 'ok' : 'bad');
      }),
      button('Beispieldaten einfügen', 'ghost', async () => {
        const n = await insertSamples(api, appId);
        toast(n ? `${n} Beispieleinträge angelegt` : 'Beispieldaten sind bereits vorhanden', n ? 'ok' : 'bad');
        await onChange();
      }),
      button('Speicherbelegung', 'ghost', async () => {
        const s = await api.storageInfo();
        toast(`${(s.sizeBytes / 1024).toFixed(0)} KB, ${s.journalEntries} Journal-Einträge`);
      }),
    );
  }
  d.append(t, persistRow);
  return d;
}

const DAY = 24 * 60 * 60 * 1000;
const BACKUP_WARN_DAYS = 7;

function backupAge(lastBackupAt: string | null): { text: string; warn: boolean } {
  if (!lastBackupAt) return { text: 'Noch kein Backup', warn: true };
  const days = Math.floor((Date.now() - Date.parse(lastBackupAt)) / DAY);
  const text = days <= 0 ? 'Backup: heute' : days === 1 ? 'Backup: gestern' : `Backup: vor ${days} Tagen`;
  return { text, warn: days >= BACKUP_WARN_DAYS };
}

/** Bestätigungsdialog mit Zusammenfassung des geprüften Backups. */
function confirmRestore(report: Awaited<ReturnType<ForgeApi['verifyBackup']>>['report']): Promise<boolean> {
  return new Promise((resolve) => {
    const d = el('dialog', 'sheet');
    const box = el('div', 'form');
    box.append(el('h2', undefined, 'Backup wiederherstellen?'));
    const s = report.summary!;
    box.append(el('p', undefined, `Backup „${s.workspaceName}“ vom ${new Date(s.createdAt).toLocaleString('de-DE')} – geprüft, Prüfsummen und Datenbank in Ordnung.`));
    const ul = el('ul');
    for (const a of s.apps) for (const t of a.tables) ul.append(el('li', undefined, `${a.name} · ${t.name}: ${t.records} Einträge`));
    box.append(ul);
    for (const w of report.warnings) box.append(el('p', 'meta', `Hinweis: ${w}`));
    box.append(el('p', 'notice-text', 'Der aktuelle Stand wird dabei ERSETZT. Vorher wird er automatisch als Backup-Datei gesichert.'));
    const actions = el('div', 'form-actions');
    const close = (v: boolean) => {
      d.close();
      d.remove();
      resolve(v);
    };
    actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => close(false)), button('Wiederherstellen', 'danger solid', () => close(true)));
    box.append(actions);
    d.append(box);
    d.addEventListener('cancel', () => close(false));
    document.body.append(d);
    d.showModal();
  });
}

function dataPanel(api: ForgeApi, last: string | null, onRestored: (info: InitInfo) => Promise<void>, onBackup: () => Promise<void>): HTMLElement {
  const s = el('section', 'data-panel');
  s.append(el('h2', undefined, 'Daten & Sicherung'));
  const age = backupAge(last);
  s.append(el('p', age.warn ? 'warn-text' : 'muted', last ? `Letztes Backup: ${new Date(last).toLocaleString('de-DE')}` : 'Es wurde noch kein Backup erstellt. Bitte regelmäßig sichern – die Daten liegen nur in diesem Browser.'));
  const actions = el('div', 'diag-actions');
  actions.append(
    button('Backup erstellen', 'primary', async () => {
      if (await runBackup(api)) await onBackup();
    }),
    button('Backup wiederherstellen …', 'ghost', async () => {
      const file = await pickFile('.forgebackup,.age,.zip,application/zip,application/octet-stream');
      if (!file) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      let v = await api.verifyBackup(bytes.slice()); // Puffer wird an den Worker übertragen – je Versuch eine Kopie
      // Verschlüsseltes Backup (Stufe F3): Passwort bzw. Schlüssel abfragen, bei Fehler erneut fragen.
      let hint = '';
      while (!v.token && v.needsSecret) {
        const secret =
          v.needsSecret === 'key'
            ? await askKey('Verschlüsseltes Backup', `${hint}Dieses Backup ist mit einem Schlüssel verschlüsselt. Bitte den aufbewahrten Backup-Schlüssel einfügen oder die Schlüsseldatei laden.`)
            : await askPassphrase('Verschlüsseltes Backup', `${hint}Dieses Backup ist mit einem Passwort verschlüsselt.`);
        if (!secret) return;
        v = await api.verifyBackup(bytes.slice(), v.needsSecret === 'key' ? { identity: secret } : { passphrase: secret });
        if (!v.token && v.needsSecret) hint = `${v.report.errors[0] ?? 'Entschlüsselung fehlgeschlagen'}. `;
      }
      const { token, report } = v;
      if (!token) return toast(`Backup abgelehnt: ${report.errors[0] ?? 'unbekannter Fehler'}`, 'bad');
      if (!(await confirmRestore(report))) return;
      const opts = await preRestorePassphrase(api);
      if (!opts) return;
      const out = await api.restoreBackup(token, opts);
      if (!out.ok) return toast(out.error.message, 'bad');
      const res = out.value;
      await deliver(res.preRestore);
      toast('Backup wiederhergestellt; bisheriger Stand wurde gesichert');
      await onRestored(res.info);
    }),
  );
  s.append(actions);
  return s;
}

const EXAMPLE_APP = 'app_4f8k2m9q1x';

type Route = { kind: 'app'; appId: string; mode: 'data' | 'studio'; open?: NexusTarget } | { kind: 'settings' } | { kind: 'integrations' } | { kind: 'help' } | { kind: 'nexus' } | { kind: 'health' } | { kind: 'timeline' } | { kind: 'mind'; focus?: MindFocus } | { kind: 'html'; id: string };

function snapshotPanel(api: ForgeApi, onRestored: () => Promise<void>): HTMLElement {
  const s = el('section', 'data-panel');
  s.append(el('h2', undefined, 'Schnappschüsse'), el('p', 'muted', 'Vor jeder Veröffentlichung im Studio und vor Plattform-Updates legt CUONG OS automatisch einen Schnappschuss an (die letzten 5).'));
  const list = el('div', 'snapshot-list');
  s.append(list);
  void api.listSnapshots().then((items) => {
    if (!items.length) return void list.append(el('p', 'muted', 'Noch keine Schnappschüsse.'));
    for (const it of items) {
      const row = el('div', 'snapshot-row');
      row.dataset.role = 'snapshot';
      row.append(el('span', undefined, `${new Date(it.createdAt).toLocaleString('de-DE')} · ${it.reason} · ${(it.sizeBytes / 1024).toFixed(0)} KB`));
      const actions = el('span', 'diag-actions');
      actions.append(
        button('Herunterladen', 'ghost small', async () => {
          const f = await api.downloadSnapshot(it.ref);
          if (f) await deliver(f);
        }),
        button('Wiederherstellen', 'ghost small danger', async () => {
          if (!(await confirmBox('Schnappschuss wiederherstellen?', 'Der aktuelle Stand wird vorher als Backup gesichert und dann ersetzt.', 'Wiederherstellen'))) return;
          let r = await api.restoreSnapshot(it.ref);
          if ('error' in r && r.code === 'backup.passphrase_required') {
            const opts = await preRestorePassphrase(api);
            if (!opts) return;
            r = await api.restoreSnapshot(it.ref, opts);
          }
          if ('error' in r) return toast(r.error, 'bad');
          await deliver(r.preRestore);
          toast('Schnappschuss wiederhergestellt; bisheriger Stand wurde gesichert');
          await onRestored();
        }),
      );
      row.append(actions);
      list.append(row);
    }
  });
  const integrity = button('Integrität prüfen', 'ghost', async () => {
    const r = await api.checkIntegrity();
    const warn = r.apps.flatMap((a) => a.requiredEmpty.map((x) => `${x.label}: ${x.count} leer`));
    toast(r.ok ? `Integrität in Ordnung${warn.length ? ` · Hinweise: ${warn.join(', ')}` : ''}` : `Probleme gefunden: ${[...r.sqlite.filter((x) => x !== 'ok'), ...r.apps.flatMap((a) => a.missingColumns.map((m) => `Spalte fehlt: ${m.label}`))].join('; ')}`, r.ok ? 'ok' : 'bad');
  });
  s.append(el('div', 'diag-actions'), integrity);
  return s;
}


async function boot(): Promise<void> {
  const worker = new ForgeWorker({ name: 'forge-db' });
  const api = connect(worker);
  let info = await api.init(b64ToBytes(wasmGzBase64));
  g.__forgeInfo = info;
  if (!(await api.listApps()).length) {
    const r = await api.installApp(fahrzeugverwaltungTemplate());
    if (!r.ok) throw new Error(r.error.message);
  }

  // Hülle wie in Studio 3.0 (Stufe U1): Seitenleiste, Kopfzeile mit Pfad und Aktionen, Inhalt
  const shell = el('div', 'shell');
  const side = el('aside', 'sidebar');
  const workspace = el('div', 'workspace');
  const topbar = el('header', 'app-topbar');
  const content = el('section', 'content');
  workspace.append(topbar, content);
  shell.append(side, workspace);
  root.replaceChildren(shell);
  // Startseite ist Nexus (Stufe E2) – wie in Studio 3.0
  let route: Route = { kind: 'nexus' };

  const go = async (r: Route) => {
    route = r;
    await render();
  };
  // „Im Graph zeigen“ aus einem Eintrag (Stufe G3): Formular schließen, Umgebung im Wissensgraph öffnen
  document.addEventListener(MIND_EVENT, (e) => {
    const f = (e as CustomEvent<MindFocus>).detail;
    for (const d of document.querySelectorAll('dialog[open]')) (d as HTMLDialogElement).close();
    void go({ kind: 'mind', focus: f });
  });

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
      toast(`App „${name}“ angelegt`);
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

  /** Seitenleiste und Kopfzeile (Pfad, Speicherstatus, Backup). */
  async function renderSidebar(): Promise<void> {
    const apps = await api.listApps();
    const { lastBackupAt } = await api.settings();
    const age = backupAge(lastBackupAt);
    const brand = el('div', 'brand-row');
    const names = el('div', 'brand-names');
    names.append(el('span', 'brand', 'CUONG OS'), el('span', 'brand-sub', `Studio · ${__FORGE_VERSION__}`));
    brand.append(logoMark(), names);
    const list = el('nav', 'app-nav');
    list.setAttribute('aria-label', 'Navigation');
    list.append(
      el('div', 'side-label', 'Arbeitsbereich'),
      navItem('Nexus', 'nexus', `nav-item nexus-link${route.kind === 'nexus' ? ' active' : ''}`, () => go({ kind: 'nexus' }), 'nexus-link'),
      navItem('Zeitstrahl', 'timeline', `nav-item${route.kind === 'timeline' ? ' active' : ''}`, () => go({ kind: 'timeline' }), 'timeline-link'),
      navItem('Mind', 'mind', `nav-item${route.kind === 'mind' ? ' active' : ''}`, () => go({ kind: 'mind' }), 'mind-link'),
      el('div', 'side-label', 'Anwendungen'),
    );
    for (const a of apps) {
      const b = navItem(a.name + (a.hasDraft ? ' •' : ''), 'app', `nav-item${route.kind === 'app' && route.appId === a.id ? ' active' : ''}`, () => go({ kind: 'app', appId: a.id, mode: route.kind === 'app' ? route.mode : 'data' }), 'app-link');
      if (a.hasDraft) b.title = 'Unveröffentlichter Entwurf vorhanden';
      list.append(b);
    }
    list.append(navItem('Neue App', 'plus', 'nav-item add', () => newApp(), 'new-app'));
    // HTML-Apps (Stufe K1): eingelesene interaktive HTML-Dateien, isoliert ausgeführt
    const htmlApps = await api.listHtmlApps();
    list.append(el('div', 'side-label', 'HTML-Apps'));
    for (const h of htmlApps) {
      list.append(navItem(h.archived ? `${h.name} · abgelöst` : h.name, 'html', `nav-item${h.archived ? ' archived' : ''}${route.kind === 'html' && route.id === h.id ? ' active' : ''}`, () => go({ kind: 'html', id: h.id }), 'html-link'));
    }
    list.append(navItem('HTML einlesen', 'upload', 'nav-item add', async () => {
      const id = await importHtmlFile(api);
      if (id) await go({ kind: 'html', id });
    }, 'html-import'));
    if (canImportFolder()) {
      list.append(navItem('Ordner einlesen', 'upload', 'nav-item add', async () => {
        const id = await importHtmlFile(api, { directory: true });
        if (id) await go({ kind: 'html', id });
      }, 'html-import-folder'));
    }
    const bottom = el('div', 'side-bottom');
    const pill = el('span', `status ${age.warn ? 'warn' : 'ok'}`, age.text);
    pill.dataset.role = 'backup-status';
    bottom.append(
      el('div', 'side-label', 'System'),
      navItem('Systemzustand', 'health', `nav-item${route.kind === 'health' ? ' active' : ''}`, () => go({ kind: 'health' }), 'health-link'),
      navItem('Daten & Sicherung', 'data', `nav-item${route.kind === 'settings' ? ' active' : ''}`, () => go({ kind: 'settings' }), 'settings-link'),
      navItem('Integrationen', 'plug', `nav-item${route.kind === 'integrations' ? ' active' : ''}`, () => go({ kind: 'integrations' }), 'integrations-link'),
      navItem('Hilfe', 'help', `nav-item${route.kind === 'help' ? ' active' : ''}`, () => go({ kind: 'help' }), 'help-link'),
      pill,
    );
    side.replaceChildren(brand, list, bottom);
    // Schmale Ansicht: aktiven Eintrag in der waagerechten Leiste sichtbar halten
    if (matchMedia('(max-width: 760px)').matches) side.querySelector('.nav-item.active')?.scrollIntoView({ block: 'nearest', inline: 'center' });

    // Kopfzeile: Pfad (Arbeitsbereich › Seite › Bereich) und globale Aktionen
    const crumbs: string[] = ['Arbeitsbereich'];
    if (route.kind === 'nexus') crumbs.push('Nexus');
    else if (route.kind === 'timeline') crumbs.push('Zeitstrahl');
    else if (route.kind === 'mind') crumbs.push('Mind');
    else if (route.kind === 'health') crumbs.push('Systemzustand');
    else if (route.kind === 'settings') crumbs.push('Daten & Sicherung');
    else if (route.kind === 'integrations') crumbs.push('Integrationen');
    else if (route.kind === 'help') crumbs.push('Hilfe');
    else if (route.kind === 'html') {
      const id = route.id;
      crumbs.push('HTML-Apps', htmlApps.find((h) => h.id === id)?.name ?? 'HTML-App');
    } else {
      const r = route;
      crumbs.push(apps.find((a) => a.id === r.appId)?.name ?? 'App', r.mode === 'studio' ? 'Studio' : 'Daten');
    }
    const trail = el('nav', 'crumbs');
    trail.setAttribute('aria-label', 'Pfad');
    crumbs.forEach((c, i) => {
      if (i) trail.append(icon('chevron', 'icon crumb-sep'));
      const last = i === crumbs.length - 1;
      const span = el('span', last ? 'crumb current' : 'crumb', c);
      if (last) span.setAttribute('aria-current', 'page');
      trail.append(span);
    });
    const storage = el('span', `storage-state ${info.persistent ? 'ok' : 'warn'}`, info.persistent ? 'OPFS · dauerhaft' : 'Nur Arbeitsspeicher');
    storage.title = info.persistent ? 'Daten liegen dauerhaft im Browserspeicher (OPFS) dieser Adresse.' : `Keine dauerhafte Speicherung: ${info.fallbackReason ?? 'unbekannt'}`;
    const backupBtn = withIcon(button('Backup', 'ghost top-action', async () => {
      if (await runBackup(api)) await render();
    }, 'Backup jetzt erstellen'), 'download');
    const actions = el('div', 'top-actions');
    // Umschalter Daten | Studio einer App sitzt in der Kopfzeile (wie in Studio 3.0)
    if (route.kind === 'app') {
      const r = route;
      const tabs = el('div', 'mode-tabs');
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', 'Bereich der App');
      for (const [mode, label] of [['data', 'Daten'], ['studio', 'Studio']] as const) {
        const b = button(label, `mode-tab${r.mode === mode ? ' active' : ''}`, () => go({ kind: 'app', appId: r.appId, mode }));
        b.setAttribute('role', 'tab');
        b.setAttribute('aria-selected', String(r.mode === mode));
        b.dataset.role = `mode-${mode}`;
        tabs.append(b);
      }
      actions.append(tabs);
    }
    actions.append(storage, backupBtn);
    topbar.replaceChildren(trail, actions);
  }

  async function render(): Promise<void> {
    await renderSidebar();
    if (route.kind === 'nexus') {
      const { lastBackupAt, onboardingDismissed } = await api.settings();
      await startNexus(content, api, (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }), {
        info,
        selfTestFailures: checks.filter((c) => c.status === 'bad').map((c) => c.name),
        onboardingDismissed,
        lastBackupAt,
        openHealth: () => void go({ kind: 'health' }),
        newApp: () => void newApp(),
        importHtml: async () => {
          const id = await importHtmlFile(api);
          if (id) await go({ kind: 'html', id });
        },
        openPage: (kind) => void go({ kind }),
        refresh: render,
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
    if (route.kind === 'timeline') {
      await renderTimelinePage(content, api, (t) => void go({ kind: 'app', appId: t.appId, mode: 'data', open: t }), (appId) => void go({ kind: 'app', appId, mode: 'studio' }));
      return;
    }
    if (route.kind === 'health') {
      await renderHealthPage(content, api, info, checks.filter((c) => c.status === 'bad').map((c) => c.name), {
        openStudio: (appId) => void go({ kind: 'app', appId, mode: 'studio' }),
        openSettings: () => void go({ kind: 'settings' }),
      });
      const again = button('„Erste Schritte“ wieder einblenden', 'ghost small', async () => {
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
        toast(r.ok ? 'Rückgängig gemacht' : r.error.message, r.ok ? 'ok' : 'bad');
      });
      return;
    }
    if (route.kind === 'settings') {
      const { lastBackupAt } = await api.settings();
      const h = el('header', 'page-head');
      h.append(el('p', 'eyebrow', 'System'), el('h1', 'page-title', 'Daten & Sicherung'), el('p', 'muted', 'Backups, Verschlüsselung, Schnappschüsse und Diagnose – die Daten liegen nur in diesem Browser.'));
      const restored = async (i?: InitInfo) => {
        if (i) info = i;
        const apps = await api.listApps();
        await go(apps.length ? { kind: 'app', appId: apps[0]!.id, mode: 'data' } : { kind: 'settings' });
      };
      content.replaceChildren(h, dataPanel(api, lastBackupAt, restored, render), protectionPanel(api, `Arbeitsbereich ${info.workspaceId}`, render), snapshotPanel(api, () => restored()), diagnostics(api, info, EXAMPLE_APP, render));
      return;
    }
    const r = route;
    const view = el('div', 'view');
    content.replaceChildren(view);
    if (r.mode === 'studio') await startStudio(view, api, r.appId, renderSidebar, () => go({ kind: 'nexus' }));
    else await startApp(view, api, r.appId, info, [], [], r.open ?? {});
    if (r.open) route = { kind: 'app', appId: r.appId, mode: r.mode }; // Einstieg nur einmal anwenden
  }

  // Netz-Freigaben für das Boot-Skript spiegeln (wirksam nach dem Neuladen, Stufe R1)
  // Hinweis nur, wenn die geladene Netzwerkregel tatsächlich abweicht (beim ersten Start gilt die Vorgabe bereits)
  const allow = await api.networkAllow();
  const active = effectiveConnectSrc();
  if (mirrorNetworkAllow(allow) && (allow.length !== active.length || allow.some((o) => !active.includes(o)))) toast('Netz-Freigaben aktualisiert – sie gelten nach dem Neuladen');
  // Eigene REST-API (Stufe R2): mit dem lokalen Relay verbinden, falls eingeschaltet
  void restartRelayClient(api);
  await render();
  if (!info.persistent) toast('Achtung: keine dauerhafte Speicherung – siehe Daten & Sicherung', 'bad');
}

async function main(): Promise<void> {
  root.replaceChildren(el('p', 'loading', 'CUONG OS wird gestartet …'));
  const run = async () => {
    try {
      await boot();
    } catch (e) {
      root.replaceChildren(message('Start fehlgeschlagen', String((e as Error)?.message ?? e), 'bad'), diagnostics(null, null, null, async () => {}));
    }
    document.body.dataset.ready = 'true';
  };
  // Nur ein Tab darf die Datenbank öffnen (opfs-sahpool, Spike S3).
  if (!('locks' in navigator)) return run();
  await navigator.locks.request('forge-db', { ifAvailable: true }, async (lock) => {
    if (!lock) {
      root.replaceChildren(message('CUONG OS ist bereits geöffnet', 'CUONG OS läuft schon in einem anderen Tab oder Fenster dieser Adresse. Bitte dort weiterarbeiten oder den anderen Tab schließen und diese Seite neu laden.'));
      document.body.dataset.ready = 'true';
      return;
    }
    await run();
    await new Promise<never>(() => {}); // Sperre halten, solange der Tab offen ist
  });
}

if (RUNNER) startRunner();
else void main();
