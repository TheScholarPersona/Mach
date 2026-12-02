/**
 * Backup-Abläufe der Oberfläche (Stufe F3, ADR-0029): Erstellen gemäß Schutz-Einstellung, Passwort-/Schlüsseldialoge,
 * Einrichten des Schutzes mit Probe. Geheimnisse werden nur an den Worker übergeben, nie gespeichert oder angezeigt (außer
 * dem neu erzeugten Schlüssel zum Aufbewahren).
 */
import type { BackupProtectionSetting } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { deliver, download, pickFile } from './files.ts';

const MIN_LEN = 12;

function sheet(): HTMLDialogElement {
  const d = el('dialog', 'sheet');
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  return d;
}

/** Zufallspasswort (5×4 Zeichen Crockford-Base32) – gleiche Form wie im Kern. */
function suggestion(): string {
  const a = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const b = crypto.getRandomValues(new Uint8Array(20));
  return [0, 1, 2, 3, 4].map((g) => [...b.slice(g * 4, g * 4 + 4)].map((x) => a[x & 31]).join('')).join('-');
}

/** Passwortdialog. `confirm`: zweimal eingeben (bei neuen Backups/Einrichten – ein Tippfehler wäre Datenverlust). */
export function askPassphrase(title: string, text: string, opts: { confirm?: boolean; suggest?: boolean } = {}): Promise<string | null> {
  return new Promise((resolve) => {
    const d = sheet();
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      d.close();
      resolve(v);
    };
    d.addEventListener('close', () => finish(null));
    const form = el('form', 'form');
    form.noValidate = true;
    form.append(el('h2', undefined, title), el('p', 'meta', text));
    const field = (label: string, id: string) => {
      const i = el('input');
      i.type = 'password';
      i.id = id;
      i.autocomplete = 'new-password';
      i.spellcheck = false;
      const l = el('label', 'field-label', label);
      l.htmlFor = id;
      const w = el('div', 'field');
      w.append(l, i);
      form.append(w);
      return i;
    };
    const p1 = field('Passwort', 'backup-pass');
    const p2 = opts.confirm ? field('Passwort wiederholen', 'backup-pass-2') : null;
    const shown = el('p', 'meta passphrase-shown');
    if (opts.suggest) {
      form.append(
        button('Sicheres Passwort vorschlagen', 'ghost small', () => {
          const s = suggestion();
          p1.value = s;
          if (p2) p2.value = s;
          shown.textContent = `Vorschlag: ${s} – bitte notieren oder im Passwortmanager speichern.`;
        }),
        shown,
      );
    }
    const show = el('label', 'check');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.addEventListener('change', () => {
      p1.type = cb.checked ? 'text' : 'password';
      if (p2) p2.type = p1.type;
    });
    show.append(cb, el('span', 'field-label', 'Passwort anzeigen'));
    form.append(show);
    const err = el('div', 'form-error');
    err.setAttribute('role', 'alert');
    const actions = el('div', 'form-actions');
    const ok = el('button', 'primary', 'Weiter');
    ok.type = 'submit';
    actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => finish(null)), ok);
    form.append(err, actions);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (opts.confirm && p1.value.length < MIN_LEN) return void (err.textContent = `Mindestens ${MIN_LEN} Zeichen`);
      if (p2 && p1.value !== p2.value) return void (err.textContent = 'Die beiden Eingaben stimmen nicht überein');
      if (!p1.value) return void (err.textContent = 'Bitte Passwort eingeben');
      finish(p1.value);
    });
    d.append(form);
    d.showModal();
    p1.focus();
  });
}

/** Schlüssel einfügen oder aus Datei laden (Zeile mit AGE-SECRET-KEY-1…). */
export function askKey(title: string, text: string): Promise<string | null> {
  return new Promise((resolve) => {
    const d = sheet();
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      d.close();
      resolve(v);
    };
    d.addEventListener('close', () => finish(null));
    const form = el('form', 'form');
    form.noValidate = true;
    form.append(el('h2', undefined, title), el('p', 'meta', text));
    const ta = el('textarea', 'key-input');
    ta.id = 'backup-key';
    ta.rows = 3;
    ta.spellcheck = false;
    ta.autocomplete = 'off';
    ta.placeholder = 'AGE-SECRET-KEY-1…';
    const l = el('label', 'field-label', 'Backup-Schlüssel');
    l.htmlFor = ta.id;
    const w = el('div', 'field');
    w.append(l, ta);
    form.append(w);
    form.append(
      button('Schlüsseldatei laden …', 'ghost small', async () => {
        const f = await pickFile('.txt,text/plain');
        if (!f || f.size > 64 * 1024) return;
        ta.value = extractKey(await f.text()) ?? '';
        if (!ta.value) err.textContent = 'In der Datei wurde kein Schlüssel gefunden';
      }),
    );
    const err = el('div', 'form-error');
    err.setAttribute('role', 'alert');
    const actions = el('div', 'form-actions');
    const ok = el('button', 'primary', 'Weiter');
    ok.type = 'submit';
    actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => finish(null)), ok);
    form.append(err, actions);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const k = extractKey(ta.value);
      if (!k) return void (err.textContent = 'Kein gültiger Schlüssel (beginnt mit AGE-SECRET-KEY-1, 74 Zeichen)');
      finish(k);
    });
    d.append(form);
    d.showModal();
    ta.focus();
  });
}

export function extractKey(text: string): string | null {
  return /AGE-SECRET-KEY-1[0-9A-Z]{58}/.exec(text.toUpperCase())?.[0] ?? null;
}

/** Backup erstellen und übergeben (fragt bei Passwortschutz nach dem Passwort). Liefert true bei Erfolg. */
export async function runBackup(api: ForgeApi): Promise<boolean> {
  const p = await api.backupProtection();
  let passphrase: string | undefined;
  if (p.kind === 'passphrase') {
    const pw = await askPassphrase('Backup mit Passwort', 'Das Backup wird mit diesem Passwort verschlüsselt. Ohne das Passwort lässt es sich nicht wiederherstellen.', { confirm: true });
    if (!pw) return false;
    passphrase = pw;
  }
  const r = await api.createBackup(passphrase ? { passphrase } : {});
  if (!r.ok) {
    toast(r.error.message, 'bad');
    return false;
  }
  const how = await deliver(r.value);
  toast(how === 'cancelled' ? 'Backup erstellt, aber nicht gespeichert' : `Backup gesichert${r.value.encrypted !== 'none' ? ' (verschlüsselt)' : ''}: ${r.value.fileName}`, how === 'cancelled' ? 'bad' : 'ok');
  return how !== 'cancelled';
}

/** Passwort für die Sicherung des bisherigen Stands vor einer Wiederherstellung (nur bei Passwortschutz). */
export async function preRestorePassphrase(api: ForgeApi): Promise<{ passphrase?: string } | null> {
  if ((await api.backupProtection()).kind !== 'passphrase') return {};
  const pw = await askPassphrase('Sicherung vor dem Wiederherstellen', 'Der bisherige Stand wird vorher als verschlüsseltes Backup gesichert. Bitte ein Passwort dafür wählen.', { confirm: true });
  return pw ? { passphrase: pw } : null;
}

const KEY_FILE = (identity: string, recipient: string, workspace: string) =>
  [
    '# CUONG OS Backup-Schlüssel (Format age) – SICHER AUFBEWAHREN',
    `# Arbeitsbereich: ${workspace.replace(/[\r\n]/g, ' ')}`,
    `# Erstellt: ${new Date().toISOString()}`,
    '# Ohne diesen Schlüssel lassen sich die verschlüsselten Backups NICHT öffnen – auch nicht von CUONG OS.',
    '# Entschlüsseln ohne CUONG OS (z. B. mit https://age-encryption.org):',
    '#   age -d -i forge-backup-schluessel.txt backup.forgebackup.age > backup.forgebackup',
    `# Öffentlicher Teil: ${recipient}`,
    identity,
    '',
  ].join('\n');

/** Bereich „Backup-Verschlüsselung“ unter „Daten & Sicherung“. */
export function protectionPanel(api: ForgeApi, workspaceName: string, onChange: () => Promise<void>): HTMLElement {
  const s = el('section', 'data-panel protection');
  s.dataset.role = 'backup-protection';
  s.append(el('h2', undefined, 'Backup-Verschlüsselung'));
  const state = el('p');
  const actions = el('div', 'diag-actions');
  s.append(state, actions);
  const render = (p: BackupProtectionSetting) => {
    s.dataset.mode = p.kind;
    state.textContent =
      p.kind === 'none'
        ? 'Aus – Backups sind unverschlüsselt. Wer eine Backup-Datei findet, kann sie lesen.'
        : p.kind === 'passphrase'
          ? 'Mit Passwort – bei jedem Backup wird ein Passwort abgefragt. CUONG OS speichert es nicht.'
          : `Mit Schlüssel – Backups werden ohne Eingabe verschlüsselt. Öffentlicher Teil: ${p.recipient.slice(0, 12)}…${p.recipient.slice(-6)}`;
    actions.replaceChildren(
      ...(p.kind !== 'passphrase' ? [button('Passwort verwenden', 'ghost', () => setupPassphrase())] : []),
      ...(p.kind !== 'key' ? [button('Schlüssel verwenden', 'ghost', () => setupKey())] : [button('Neuen Schlüssel erzeugen', 'ghost', () => setupKey())]),
      ...(p.kind !== 'none' ? [button('Verschlüsselung ausschalten', 'ghost danger', () => turnOff())] : []),
    );
  };
  const refresh = async () => render(await api.backupProtection());

  async function setupPassphrase() {
    const pw = await askPassphrase('Backups mit Passwort verschlüsseln', 'Ab jetzt fragt CUONG OS bei jedem Backup nach einem Passwort. Vergessene Passwörter lassen sich nicht wiederherstellen – das Backup ist dann verloren.', { confirm: true, suggest: true });
    if (!pw) return;
    const r = await api.setBackupProtection({ kind: 'passphrase', passphrase: pw, repeat: pw });
    toast(r.ok ? 'Backups werden ab jetzt mit Passwort verschlüsselt' : r.error.message, r.ok ? 'ok' : 'bad');
    await refresh();
    await onChange();
  }

  async function setupKey() {
    const key = await api.newBackupKey();
    const d = sheet();
    const form = el('form', 'form');
    form.noValidate = true;
    form.append(
      el('h2', undefined, 'Backup-Schlüssel aufbewahren'),
      el('p', 'meta', 'Schritt 1: Diesen Schlüssel sicher aufbewahren – als Datei (z. B. in iCloud Drive oder auf einem USB-Stick), im Passwortmanager oder ausgedruckt. CUONG OS behält ihn NICHT; ohne ihn lassen sich die Backups nicht öffnen.'),
    );
    const shown = el('textarea', 'key-input');
    shown.readOnly = true;
    shown.rows = 2;
    shown.value = key.identity;
    shown.setAttribute('aria-label', 'Neuer Backup-Schlüssel');
    form.append(shown);
    const save = el('div', 'diag-actions');
    save.append(
      button('Als Datei speichern', 'primary small', () => download({ bytes: new TextEncoder().encode(KEY_FILE(key.identity, key.recipient, workspaceName)), fileName: 'forge-backup-schluessel.txt', mime: 'text/plain' })),
      button('Kopieren', 'ghost small', async () => {
        try {
          await navigator.clipboard.writeText(key.identity);
          toast('Schlüssel kopiert');
        } catch {
          shown.select();
        }
      }),
    );
    form.append(save, el('p', 'meta', 'Schritt 2 (Probe): Den aufbewahrten Schlüssel hier wieder einfügen oder die gespeicherte Datei laden. Erst dann wird die Verschlüsselung eingeschaltet.'));
    const probe = el('textarea', 'key-input');
    probe.rows = 2;
    probe.spellcheck = false;
    probe.placeholder = 'AGE-SECRET-KEY-1…';
    probe.setAttribute('aria-label', 'Schlüssel zur Probe');
    form.append(
      probe,
      button('Schlüsseldatei laden …', 'ghost small', async () => {
        const f = await pickFile('.txt,text/plain');
        if (f && f.size <= 64 * 1024) probe.value = extractKey(await f.text()) ?? '';
      }),
    );
    const err = el('div', 'form-error');
    err.setAttribute('role', 'alert');
    const actions = el('div', 'form-actions');
    const ok = el('button', 'primary', 'Verschlüsselung einschalten');
    ok.type = 'submit';
    actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => d.close()), ok);
    form.append(err, actions);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const k = extractKey(probe.value);
      if (!k) return void (err.textContent = 'Bitte den aufbewahrten Schlüssel einfügen (Probe)');
      if (k !== key.identity) return void (err.textContent = 'Das ist nicht der eben erzeugte Schlüssel – bitte den richtigen aufbewahrten Schlüssel einfügen');
      const r = await api.setBackupProtection({ kind: 'key', identity: k });
      if (!r.ok) return void (err.textContent = r.error.message);
      d.close();
      toast('Backups werden ab jetzt mit Ihrem Schlüssel verschlüsselt');
      await refresh();
      await onChange();
    });
    d.append(form);
    d.showModal();
  }

  async function turnOff() {
    const r = await api.setBackupProtection({ kind: 'none' });
    toast(r.ok ? 'Backup-Verschlüsselung ausgeschaltet – neue Backups sind unverschlüsselt' : r.error.message, r.ok ? 'ok' : 'bad');
    await refresh();
    await onChange();
  }

  void refresh();
  return s;
}
