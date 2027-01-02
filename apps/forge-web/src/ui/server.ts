/**
 * Betrieb über den Anwendungsserver (ADR-0113): Erkennen, Anmelden bzw. Einrichten, Verbindungshinweis und der Bereich
 * „Server“ unter „Daten & Sicherung“.
 */
import { SERVER_META, SERVER_PATHS, type ServerStatus } from '@forge/rpc';
import { button, el, toast } from './dom.ts';
import { __ } from './i18n.ts';
import { logoMark } from './icons.ts';
import type { HttpHooks } from '../rpc-http.ts';

/** Die Seite kommt vom Anwendungsserver (er setzt das Kennzeichen beim Ausliefern). */
export const SERVER_MODE = !!document.querySelector(`meta[name="${SERVER_META}"]`);

/** Antwort auf eine Anfrage außerhalb der RPC-Aufrufe; `T` = Angaben bei Erfolg. */
export type Answer<T = object> = ({ ok: true } & T) | { ok: false; error: { code: string; message: string } };

export async function serverStatus(): Promise<ServerStatus> {
  const r = await fetch(SERVER_PATHS.status, { cache: 'no-store', credentials: 'same-origin' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()) as ServerStatus;
}

export async function post<T = object>(path: string, body: unknown): Promise<Answer<T>> {
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', credentials: 'same-origin' });
    return (await r.json()) as Answer<T>;
  } catch {
    return { ok: false, error: { code: 'http.offline', message: __('Der Server ist nicht erreichbar.') } };
  }
}

function field(label: string, name: string, type: 'password' | 'text', autocomplete: string, help = ''): { root: HTMLElement; input: HTMLInputElement } {
  const root = el('label', 'field');
  const input = el('input');
  input.type = type;
  input.name = name;
  input.autocomplete = autocomplete as AutoFill;
  input.required = true;
  root.append(el('span', 'field-label', label), input);
  if (help) root.append(el('span', 'field-help', help));
  return { root, input };
}

/** Formular mit Fehlerzeile; `submit` liefert die Fehlermeldung oder null bei Erfolg. */
function passwordForm(title: string, intro: string, fields: HTMLElement[], label: string, submit: () => Promise<string | null>): HTMLFormElement {
  const form = el('form', 'form server-form');
  form.noValidate = true;
  const error = el('p', 'form-error');
  error.setAttribute('role', 'alert');
  const ok = el('button', 'primary', label);
  ok.type = 'submit';
  const actions = el('div', 'form-actions');
  actions.append(ok);
  form.append(el('h1', 'server-title', title), el('p', 'muted', intro), ...fields, error, actions);
  // Ohne https liest jeder im selben Netz mit – das gehört vor die Eingabe, nicht ins Handbuch
  if (!window.isSecureContext) form.insertBefore(el('p', 'notice-text', __('Diese Verbindung ist nicht verschlüsselt. Bitte nur in einem Netz verwenden, dem Sie vertrauen, oder den Server über https öffnen.')), fields[0]!);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (ok.disabled) return;
    ok.disabled = true;
    error.textContent = '';
    void submit().then((problem) => {
      ok.disabled = false;
      if (problem) error.textContent = problem;
    });
  });
  return form;
}

function loginForm(done: () => void): HTMLFormElement {
  const pw = field(__('Passwort'), 'password', 'password', 'current-password');
  const form = passwordForm(__('Anmelden'), __('Ihre Daten liegen zentral auf diesem Server.'), [pw.root], __('Anmelden'), async () => {
    const r = await post(SERVER_PATHS.login, { password: pw.input.value });
    if (r.ok) done();
    else pw.input.select();
    return r.ok ? null : r.error.message;
  });
  form.dataset.role = 'server-login';
  return form;
}

function setupForm(done: () => void): HTMLFormElement {
  const code = field(__('Einrichtungscode'), 'code', 'text', 'off', __('Steht im Fenster bzw. Protokoll des Servers.'));
  const pw = field(__('Neues Passwort'), 'password', 'password', 'new-password', __('Mindestens 10 Zeichen. Es gilt für alle Ihre Geräte.'));
  const again = field(__('Passwort wiederholen'), 'repeat', 'password', 'new-password');
  const form = passwordForm(__('Server einrichten'), __('Einmalig ein Passwort festlegen. Danach melden Sie sich auf jedem Gerät damit an.'), [code.root, pw.root, again.root], __('Einrichten und anmelden'), async () => {
    if (pw.input.value !== again.input.value) return __('Die beiden Passwörter stimmen nicht überein.');
    const r = await post(SERVER_PATHS.setup, { code: code.input.value, password: pw.input.value });
    if (r.ok) done();
    return r.ok ? null : r.error.message;
  });
  form.dataset.role = 'server-setup';
  return form;
}

/** Vor dem Start: wartet, bis dieses Gerät angemeldet ist. */
export async function ensureLogin(root: HTMLElement): Promise<void> {
  const s = await serverStatus();
  if (s.loggedIn) return;
  await new Promise<void>((resolve) => {
    const page = el('main', 'server-page');
    const brand = el('div', 'server-brand');
    brand.append(logoMark(), el('span', 'brand', 'CUONG OS'));
    const form = s.needsSetup ? setupForm(resolve) : loginForm(resolve);
    page.append(brand, form);
    root.replaceChildren(page);
    document.body.dataset.ready = 'login';
    form.querySelector('input')?.focus();
  });
  delete document.body.dataset.ready;
}

let banner: HTMLElement | null = null;
let probing = false;

/** Hinweis, solange der Server fehlt; verschwindet von selbst. */
function connection(ok: boolean): void {
  if (ok) {
    banner?.remove();
    banner = null;
    return;
  }
  if (!banner) {
    banner = el('div', 'server-banner', __('Server nicht erreichbar. Änderungen werden gerade nicht gespeichert – Eingaben bitte offen lassen.'));
    banner.setAttribute('role', 'alert');
    banner.dataset.role = 'server-offline';
    banner.popover = 'manual';
    document.body.append(banner);
  }
  // Oberste Ebene, damit der Hinweis auch vor einem offenen Dialog steht
  if (banner.matches(':popover-open')) banner.hidePopover();
  banner.showPopover();
  // Formulare sperren ihren Knopf bis zur Antwort. Die kommt hier nicht mehr – wieder freigeben, sonst wäre die Eingabe verloren.
  setTimeout(() => {
    for (const b of document.querySelectorAll<HTMLButtonElement>('dialog[open] button.primary:disabled')) b.disabled = false;
  });
  if (probing) return;
  probing = true;
  setTimeout(() => {
    probing = false;
    if (banner) serverStatus().then(() => connection(true), () => connection(false));
  }, 4_000);
}

export const httpHooks: HttpHooks = {
  connection,
  // Als Dialog über der Seite, damit offene Eingaben erhalten bleiben
  login: () =>
    new Promise<void>((resolve) => {
      const d = el('dialog', 'sheet');
      const form = loginForm(() => {
        d.close();
        d.remove();
        resolve();
      });
      d.append(form);
      d.addEventListener('cancel', (e) => e.preventDefault());
      document.body.append(d);
      d.showModal();
      form.querySelector('input')?.focus();
    }),
  switched: () => {
    if (document.querySelector('[data-role="database-switched"]')) return;
    const d = el('dialog', 'sheet');
    d.dataset.role = 'database-switched';
    const box = el('div', 'form');
    const actions = el('div', 'form-actions');
    actions.append(el('span', 'spacer'), button(__('Jetzt neu laden'), 'primary', () => location.reload()));
    box.append(el('h2', undefined, __('Andere Datenbank geöffnet')), el('p', undefined, __('Auf einem anderen Gerät wurde eine andere Datenbank geöffnet. Diese Seite zeigt noch die vorherige und muss neu laden.')), actions);
    d.append(box);
    d.addEventListener('cancel', (e) => e.preventDefault());
    document.body.append(d);
    d.showModal();
  },
};

/** Bereich „Server“ unter „Daten & Sicherung“. */
export async function serverPanel(): Promise<HTMLElement> {
  const s = el('section', 'data-panel');
  s.dataset.role = 'server-panel';
  const st = await serverStatus();
  const auto = st.autoBackup;
  s.append(
    el('h2', undefined, __('Server')),
    el('p', 'muted', __('Diese Seite kommt vom Anwendungsserver {address}. Alle angemeldeten Geräte arbeiten mit denselben Daten; wechseln Sie die Datenbank, gilt das für alle.', { address: location.host })),
    el(
      'p',
      auto?.error ? 'warn-text' : 'muted',
      auto?.error
        ? __('Tägliches Backup auf dem Server fehlgeschlagen: {reason}', { reason: auto.error })
        : auto?.lastAt
          ? __('Tägliches Backup auf dem Server: zuletzt {date}. Es liegt auf demselben Datenträger – bitte zusätzlich selbst ein Backup woanders ablegen.', { date: new Date(auto.lastAt).toLocaleString('de-DE') })
          : __('Tägliches Backup auf dem Server: noch keines. Das erste entsteht kurz nach dem Start.'),
    ),
  );
  const actions = el('div', 'diag-actions');
  const change = button(__('Passwort ändern …'), 'ghost', () => {
    const d = el('dialog', 'sheet');
    const close = () => {
      d.close();
      d.remove();
    };
    const old = field(__('Bisheriges Passwort'), 'current', 'password', 'current-password');
    const pw = field(__('Neues Passwort'), 'password', 'password', 'new-password', __('Mindestens 10 Zeichen. Es gilt für alle Ihre Geräte.'));
    const again = field(__('Passwort wiederholen'), 'repeat', 'password', 'new-password');
    const form = passwordForm(__('Passwort ändern'), __('Alle anderen Geräte werden dabei abgemeldet.'), [old.root, pw.root, again.root], __('Passwort ändern'), async () => {
      if (pw.input.value !== again.input.value) return __('Die beiden Passwörter stimmen nicht überein.');
      const r = await post(SERVER_PATHS.password, { current: old.input.value, next: pw.input.value });
      if (!r.ok) return r.error.message;
      close();
      toast(__('Passwort geändert; andere Geräte sind abgemeldet'));
      return null;
    });
    form.querySelector('.form-actions')!.prepend(button(__('Abbrechen'), 'ghost', close));
    d.addEventListener('cancel', () => d.remove());
    d.append(form);
    document.body.append(d);
    d.showModal();
  });
  change.dataset.role = 'server-password';
  const out = button(__('Abmelden'), 'ghost', async () => {
    const r = await post(SERVER_PATHS.logout, {});
    if (!r.ok) return toast(r.error.message, 'bad');
    location.reload();
  });
  out.dataset.role = 'server-logout';
  actions.append(change, out);
  s.append(actions);
  return s;
}
