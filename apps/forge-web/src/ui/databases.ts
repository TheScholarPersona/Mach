/**
 * Mehrere Datenbanken (ADR-0061): anlegen, wechseln, umbenennen, löschen; Datenbank aus einer Datei öffnen und als Datei speichern.
 * Gewechselt wird mit Neuladen – so beginnt jede Datenbank mit frischem Zustand (Automationen, Relay, Zwischenspeicher).
 */
import type { BackupVerification } from '@forge/vault';
import { askKey, askPassphrase, runBackup } from './backup.ts';
import { askText, button, confirmBox, el, toast } from './dom.ts';
import { deliver, pickFile } from './files.ts';
import type { ForgeApi, InitInfo } from '../worker/protocol.ts';
import { __ } from './i18n.ts';

export const BACKUP_ACCEPT = '.forgebackup,.age,.zip,.sqlite,.sqlite3,.db,application/zip,application/vnd.sqlite3,application/x-sqlite3,application/octet-stream';

/** Backup-Datei wählen und prüfen, bei Verschlüsselung Passwort bzw. Schlüssel abfragen; null = abgebrochen oder abgelehnt. */
export async function pickVerifiedBackup(api: ForgeApi): Promise<{ token: string; report: Omit<BackupVerification, 'sqlite' | 'blobs'> } | null> {
  const file = await pickFile(BACKUP_ACCEPT);
  if (!file) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  let v = await api.verifyBackup(bytes.slice()); // Puffer wird an den Worker übertragen – je Versuch eine Kopie
  let hint = '';
  while (!v.token && v.needsSecret) {
    const secret =
      v.needsSecret === 'key'
        ? await askKey(__('Verschlüsseltes Backup'), `${hint}${__('Dieses Backup ist mit einem Schlüssel verschlüsselt. Bitte den aufbewahrten Backup-Schlüssel einfügen oder die Schlüsseldatei laden.')}`)
        : await askPassphrase(__('Verschlüsseltes Backup'), `${hint}${__('Dieses Backup ist mit einem Passwort verschlüsselt.')}`);
    if (!secret) return null;
    v = await api.verifyBackup(bytes.slice(), v.needsSecret === 'key' ? { identity: secret } : { passphrase: secret });
    if (!v.token && v.needsSecret) hint = `${v.report.errors[0] ?? __('Entschlüsselung fehlgeschlagen')}. `;
  }
  if (!v.token) {
    toast(__('Backup abgelehnt: {reason}', { reason: v.report.errors[0] ?? __('unbekannter Fehler') }), 'bad');
    return null;
  }
  return { token: v.token, report: v.report };
}

/** Fehler einer Aktion als Meldung zeigen statt still zu scheitern. */
const guarded = (fn: () => Promise<unknown>) => async () => {
  try {
    await fn();
  } catch (e) {
    toast(__('Aktion fehlgeschlagen: {reason}', { reason: (e as Error)?.message ?? String(e) }), 'bad');
  }
};

/** Wechseln = im Verzeichnis vermerken und neu laden. */
async function switchTo(api: ForgeApi, id: string, reload: () => void): Promise<void> {
  const r = await api.switchDatabase(id);
  if (!r.ok) return toast(r.error.message, 'bad');
  reload();
}

export async function databasesPanel(api: ForgeApi, info: InitInfo, opts: { onChanged: () => Promise<void>; onBackup: () => Promise<void>; reload?: () => void }): Promise<HTMLElement> {
  const reload = opts.reload ?? (() => location.reload());
  const s = el('section', 'data-panel databases');
  s.dataset.role = 'databases';
  s.append(el('h2', undefined, __('Datenbanken')));
  const list = await api.listDatabases();
  s.append(
    el(
      'p',
      'muted',
      info.server
        ? __('Jede Datenbank ist vollständig getrennt – mit eigenen Apps, Dateien, Schnappschüssen und Verlauf. Alle liegen auf dem Server; eigene Daten aus einem Browser holen Sie mit „Aus Datei öffnen …“ hierher.')
        : list.available
        ? __('Jede Datenbank ist vollständig getrennt – mit eigenen Apps, Dateien, Schnappschüssen und Verlauf. Alle liegen in diesem Browser; „Speichern unter …“ legt eine Datei ab, z. B. in iCloud Drive.')
        : __('Ohne dauerhaften Speicher (OPFS) gibt es nur eine Datenbank im Arbeitsspeicher. „Speichern unter …“ sichert sie trotzdem als Datei.'),
    ),
  );
  const ul = el('ul', 'db-list');
  for (const d of list.databases) {
    const open = d.id === info.database.id;
    const li = el('li', `db-item${open ? ' active' : ''}`);
    li.dataset.databaseId = d.id;
    const name = el('span', 'db-name', d.name);
    const meta = el('span', 'meta', open ? 'geöffnet' : __('angelegt {date}', { date: new Date(d.createdAt).toLocaleDateString('de-DE') }));
    const actions = el('span', 'db-actions');
    if (!open && list.available) {
      const b = button(__('Öffnen'), 'ghost small', guarded(() => switchTo(api, d.id, reload)), __('Datenbank „{name}“ öffnen', { name: d.name }));
      b.dataset.role = 'db-open';
      actions.append(b);
    }
    const rename = button(__('Umbenennen'), 'ghost small', guarded(async () => {
      const n = await askText(__('Datenbank umbenennen'), __('Der Name erscheint in der Seitenleiste und im Dateinamen beim Speichern.'), __('Name der Datenbank'), d.name, __('Umbenennen'));
      if (!n || n === d.name) return;
      const r = await api.renameDatabase(d.id, n);
      if (!r.ok) return toast(r.error.message, 'bad');
      toast(list.available ? __('Umbenannt in „{name}“', { name: n }) : __('Umbenannt in „{name}“ – ohne dauerhaften Speicher nur bis zum Schließen', { name: n }));
      await opts.onChanged();
    }), __('Datenbank „{name}“ umbenennen', { name: d.name }));
    rename.dataset.role = 'db-rename';
    actions.append(rename);
    if (!open && list.available) {
      const del = button(__('Löschen'), 'ghost small danger', guarded(async () => {
        if (!(await confirmBox(__('Datenbank „{name}“ löschen?', { name: d.name }), __('Alle Apps, Einträge, Dateien und Schnappschüsse dieser Datenbank werden endgültig aus dem Browser entfernt. Das lässt sich nicht rückgängig machen – vorher ggf. öffnen und „Speichern unter …“ wählen.'), __('Endgültig löschen')))) return;
        const r = await api.deleteDatabase(d.id);
        if (!r.ok) return toast(r.error.message, 'bad');
        toast(__('Datenbank „{name}“ gelöscht', { name: d.name }));
        await opts.onChanged();
      }), __('Datenbank „{name}“ löschen', { name: d.name }));
      del.dataset.role = 'db-delete';
      actions.append(del);
    }
    li.append(name, meta, actions);
    ul.append(li);
  }
  s.append(ul);

  const bar = el('div', 'diag-actions');
  if (list.available) {
    const create = button(__('Neue Datenbank …'), 'primary', guarded(async () => {
      const n = await askText(__('Neue Datenbank'), __('Eine leere Datenbank anlegen und öffnen. Die aktuelle bleibt unverändert erhalten.'), __('Name der Datenbank'), '', __('Anlegen und öffnen'));
      if (!n) return;
      const r = await api.createDatabase(n);
      if (!r.ok) return toast(r.error.message, 'bad');
      await switchTo(api, r.value.id, reload);
    }));
    create.dataset.role = 'db-create';
    const fromFile = button(__('Aus Datei öffnen …'), 'ghost', guarded(async () => {
      const v = await pickVerifiedBackup(api);
      if (!v) return;
      const suggested = v.report.summary?.workspaceName?.trim() || __('Geöffnete Datenbank');
      const taken = new Set(list.databases.map((d) => d.name.toLocaleLowerCase('de-DE')));
      let initial = suggested;
      for (let i = 2; taken.has(initial.toLocaleLowerCase('de-DE')); i++) initial = `${suggested} (${i})`;
      const hint = v.report.warnings.length ? ` ${__('Hinweis: {text}', { text: v.report.warnings.join(' · ') })}` : '';
      const n = await askText(__('Datenbank aus Datei öffnen'), `${__('Die Datei wird als neue Datenbank angelegt; die aktuelle bleibt unverändert.')}${hint}`, __('Name der Datenbank'), initial, __('Anlegen und öffnen'));
      if (!n) return;
      const r = await api.openDatabaseFromBackup(v.token, n);
      if (!r.ok) return toast(r.error.message, 'bad');
      await switchTo(api, r.value.id, reload);
    }));
    fromFile.dataset.role = 'db-from-file';
    bar.append(create, fromFile);
  }
  const save = button(__('Speichern unter …'), 'ghost', guarded(async () => {
    if (await runBackup(api)) await opts.onBackup();
  }));
  save.dataset.role = 'db-save';
  // ADR-0064: offene SQLite-Datei für andere Werkzeuge (DB Browser for SQLite, Datasette, Python …)
  const saveSqlite = button(__('Als SQLite-Datei speichern …'), 'ghost', guarded(async () => {
    const r = await api.exportSqlite();
    if (!r.ok) return toast(r.error.message, 'bad');
    const how = await deliver(r.value);
    if (how === 'cancelled') return toast(__('SQLite-Datei erstellt, aber nicht gespeichert'), 'bad');
    const files = r.value.blobCount ? (r.value.blobCount === 1 ? __(' – mit 1 Datei (Anhänge, Bilder)') : __(' – mit {n} Dateien (Anhänge, Bilder)', { n: r.value.blobCount })) : '';
    if (r.value.missingBlobs) return toast(__('SQLite-Datei gespeichert: {file}{files}; {n} Dateien fehlten schon vorher im Browser', { file: r.value.fileName, files, n: r.value.missingBlobs }), 'bad');
    toast(__('SQLite-Datei gespeichert: {file}{files}', { file: r.value.fileName, files }));
  }));
  saveSqlite.dataset.role = 'db-save-sqlite';
  bar.append(save, saveSqlite);
  s.append(el('p', 'muted small', __('„Als SQLite-Datei speichern …“ legt die gesamte Datenbank als eine .sqlite3-Datei ab – mit allen Anhängen und Bildern, lesbar mit jedem SQLite-Werkzeug und über „Aus Datei öffnen …“ vollständig wieder ladbar. Bei eingeschaltetem Backup-Schutz nur „Speichern unter …“.')));
  s.append(bar);
  return s;
}
