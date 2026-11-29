/**
 * FORGE-Hülle (Vorschau): eine HTML-Datei mit SQLite-WASM (OPFS) im Worker, Data Engine und Runtime-Oberfläche.
 * Beim ersten Start wird die Beispiel-App „Fahrzeugverwaltung“ installiert.
 */
import './style.css';
import { wasmGzBase64 } from 'virtual:forge-sqlite-wasm';
import exampleDefinition from '../../../schema/examples/fahrzeugverwaltung.forge.json';
import { connect } from './rpc.ts';
import { runSelfTest, type Check } from './selftest.ts';
import { startApp } from './ui/app.ts';
import { button, el, newOpId, toast } from './ui/dom.ts';
import { deliver, pickFile } from './ui/files.ts';
import ForgeWorker from './worker/forge.worker.ts?worker&inline';
import type { ForgeApi, InitInfo } from './worker/protocol.ts';

const root = document.getElementById('app')!;
const checks: Check[] = runSelfTest();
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
  d.append(el('summary', undefined, `Diagnose · FORGE ${__FORGE_VERSION__}`));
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
      const f = await api.createBackup();
      const r = await deliver(f);
      toast(r === 'cancelled' ? 'Backup erstellt, aber nicht gespeichert' : `Backup gesichert: ${f.fileName}`, r === 'cancelled' ? 'bad' : 'ok');
      await onBackup();
    }),
    button('Backup wiederherstellen …', 'ghost', async () => {
      const file = await pickFile('.forgebackup,.zip,application/zip');
      if (!file) return;
      const { token, report } = await api.verifyBackup(new Uint8Array(await file.arrayBuffer()));
      if (!token) return toast(`Backup abgelehnt: ${report.errors[0] ?? 'unbekannter Fehler'}`, 'bad');
      if (!(await confirmRestore(report))) return;
      const res = await api.restoreBackup(token);
      await deliver(res.preRestore);
      toast('Backup wiederhergestellt; bisheriger Stand wurde gesichert');
      await onRestored(res.info);
    }),
  );
  s.append(actions);
  return s;
}

async function boot(): Promise<void> {
  const worker = new ForgeWorker({ name: 'forge-db' });
  const api = connect(worker);
  const info = await api.init(b64ToBytes(wasmGzBase64));
  g.__forgeInfo = info;
  if (!(await api.listApps()).length) {
    const r = await api.installApp(exampleDefinition);
    if (!r.ok) throw new Error(r.error.message);
  }
  let current = info;
  const restart = async () => {
    const list = await api.listApps();
    if (!list.length) throw new Error('Keine App im Workspace');
    const appId = list[0]!.id;
    const { lastBackupAt } = await api.settings();
    const age = backupAge(lastBackupAt);
    const pill = el('span', `status ${age.warn ? 'warn' : 'ok'}`, age.text);
    pill.dataset.role = 'backup-status';
    await startApp(root, api, appId, current, [dataPanel(api, lastBackupAt, async (i) => ((current = i), restart()), restart), diagnostics(api, current, appId, restart)], [pill]);
  };
  await restart();
  if (!info.persistent) toast('Achtung: keine dauerhafte Speicherung – siehe Diagnose', 'bad');
}

async function main(): Promise<void> {
  root.replaceChildren(el('p', 'loading', 'FORGE wird gestartet …'));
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
      root.replaceChildren(message('FORGE ist bereits geöffnet', 'FORGE läuft schon in einem anderen Tab oder Fenster dieser Adresse. Bitte dort weiterarbeiten oder den anderen Tab schließen und diese Seite neu laden.'));
      document.body.dataset.ready = 'true';
      return;
    }
    await run();
    await new Promise<never>(() => {}); // Sperre halten, solange der Tab offen ist
  });
}

void main();
