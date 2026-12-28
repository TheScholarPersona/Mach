/**
 * Synchronisation zwischen Geräten (ADR-0082): Bereich unter „Daten & Sicherung“ und der regelmäßige Durchgang im Hintergrund.
 * Der Durchgang selbst läuft im Worker (Dienst, HTTP-Port, Netz-Freigaben); hier nur Einstellungen, Zustand und Takt.
 */
import type { SyncConflictView, SyncSettingsView } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { __ } from './i18n.ts';

/** Abstand der Durchgänge im Hintergrund. */
const SYNC_INTERVAL_MS = 30_000;

const show = (v: unknown): string => (v === null || v === undefined || v === '' ? __('(leer)') : typeof v === 'string' ? v : Array.isArray(v) ? v.map(String).join(', ') : JSON.stringify(v));

function conflictText(c: SyncConflictView): string {
  const where = [c.appName, c.tableName, c.fieldLabel].filter(Boolean).join(' · ');
  switch (c.kind) {
    case 'field':
      return __('{where}: behalten „{kept}“, überschrieben „{lost}“', { where: where || __('Unbekanntes Feld'), kept: show(c.kept), lost: show(c.lost) });
    case 'definition_fork':
      return __('{where}: Die App wurde auf zwei Geräten gleichzeitig geändert. Die Änderung des anderen Geräts wurde nicht übernommen.', { where: where || __('App') });
    case 'definition_key':
      return __('Eine App des anderen Geräts hat denselben Schlüssel wie eine App hier und wurde nicht übernommen.');
    default:
      return __('{where}: Die Strukturänderung des anderen Geräts ließ sich nicht übernehmen ({detail}).', { where: where || __('App'), detail: String(c.detail.message ?? c.kind) });
  }
}

function statusText(s: SyncSettingsView): string {
  const parts = [
    s.lastSyncAt ? __('Zuletzt synchronisiert: {date}', { date: new Date(s.lastSyncAt).toLocaleString('de-DE') }) : __('Noch nicht synchronisiert'),
    __('Noch hochzuladen: {n}', { n: s.counts.outgoing }),
    __('Wartend: {n}', { n: s.counts.pending }),
    __('Offene Konflikte: {n}', { n: s.counts.conflicts }),
  ];
  return parts.join(' · ');
}

/**
 * Bereich „Synchronisation“ unter „Daten & Sicherung“. Das Formular wird nur am Anfang und nach dem Speichern gefüllt:
 * Ein Durchgang kann enden, während jemand tippt. `onApplied` läuft nach jedem Durchgang (Seitenleiste).
 */
export async function syncPanel(api: ForgeApi, onApplied: () => Promise<void>): Promise<HTMLElement> {
  const panel = el('section', 'data-panel');
  panel.dataset.role = 'sync-panel';
  panel.append(
    el('h2', undefined, __('Synchronisation zwischen Geräten')),
    el('p', 'muted', __('Gleicht diese Datenbank über einen eigenen Sync-Server (cuong-os-sync.mjs, z. B. auf einem Mac mini im Tailscale-Netz) mit anderen Geräten ab. Synchronisiert werden Apps, Einträge und Dateien; HTML-Apps, Vorlagen und Einstellungen bleiben auf dem Gerät.')),
    el('p', 'muted', __('Auf einem weiteren Gerät am besten eine neue, leere Datenbank anlegen und dort denselben Server und Raum eintragen. Die Adresse des Servers muss unter „Integrationen → Netz-Freigaben“ stehen.')),
  );
  const form = el('form', 'rest-form');
  const input = (label: string, type = 'text') => {
    const i = Object.assign(el('input'), { type });
    i.setAttribute('aria-label', label);
    return i;
  };
  const url = input(__('Adresse des Sync-Servers'));
  url.placeholder = 'http://localhost:8788';
  const space = input(__('Raum'));
  space.placeholder = __('z. B. familie');
  const token = input(__('Zugangsschlüssel'), 'password');
  token.autocomplete = 'off';
  const enabled = input(__('Synchronisation eingeschaltet'), 'checkbox');
  const autos = input(__('Zeitgesteuerte Automationen auf diesem Gerät ausführen'), 'checkbox');
  // Beim ersten Einrichten entscheidet der Dienst (Gerät ohne Apps tritt bei → aus), sofern das Häkchen nicht bewusst gesetzt wurde
  let autosTouched = false;
  autos.addEventListener('change', () => (autosTouched = true));
  const labeled = (label: string, i: HTMLElement) => {
    const w = el('label', 'field');
    w.append(el('span', 'field-label', label), i);
    return w;
  };
  const check = (i: HTMLElement, label: string) => {
    const w = el('label', 'check');
    w.append(i, el('span', 'field-label', label));
    return w;
  };
  const grid = el('div', 'form-grid');
  grid.append(labeled(__('Adresse des Sync-Servers'), url), labeled(__('Raum'), space), labeled(__('Zugangsschlüssel'), token));
  const status = el('p', 'meta');
  status.dataset.role = 'sync-status';
  status.setAttribute('aria-live', 'polite');
  const error = el('p', 'form-error');
  const device = el('p', 'meta');
  let running = false;

  const save = el('button', 'primary', __('Speichern'));
  save.type = 'submit';
  save.dataset.role = 'sync-save';
  const now = button(__('Jetzt synchronisieren'), 'ghost', async () => {
    running = now.disabled = true;
    status.textContent = __('Synchronisiere …');
    const r = await api.syncNow();
    running = false;
    if (!r.ok) {
      toast(r.error.message, 'bad');
    } else {
      toast(
        r.value.pulled || r.value.pushed
          ? __('Synchronisiert: {up} hochgeladen, {down} übernommen', { up: r.value.pushed, down: r.value.applied })
          : __('Synchronisiert – nichts Neues'),
      );
    }
    await refresh();
    await onApplied();
  });
  now.dataset.role = 'sync-now';
  const actions = el('div', 'form-actions');
  actions.append(now, save);
  form.append(grid, check(enabled, __('Eingeschaltet (alle 30 Sekunden und beim Öffnen abgleichen)')), check(autos, __('Zeitgesteuerte Automationen auf diesem Gerät ausführen (nur auf einem Gerät einschalten)')), actions, status, error, device);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await api.setSyncSettings({ url: url.value.trim(), space: space.value.trim(), ...(token.value.trim() ? { token: token.value.trim() } : {}), enabled: enabled.checked, ...(autosTouched ? { runsAutomations: autos.checked } : {}) });
    if (!r.ok) return void toast(r.error.message, 'bad');
    fill(r.value);
    toast(r.value.enabled ? __('Synchronisation gespeichert') : __('Synchronisation ausgeschaltet'));
    restartSyncLoop(api);
    await refresh();
  });
  panel.append(form);

  function fill(s: SyncSettingsView): void {
    url.value = s.url;
    space.value = s.space;
    token.value = '';
    token.placeholder = s.hasToken ? __('gespeichert – leer lassen zum Behalten') : __('vom Sync-Server beim Start ausgegeben');
    enabled.checked = s.enabled;
    autos.checked = s.runsAutomations;
    autosTouched = !!s.url;
  }

  /** Frischt Zustand und Konflikte auf; das Formular bleibt, wie es ist. */
  async function refresh(): Promise<void> {
    const [s, conflicts] = await Promise.all([api.syncSettings(), api.syncConflicts()]);
    if (!running) status.textContent = statusText(s);
    error.textContent = s.lastError ?? '';
    error.hidden = !s.lastError;
    device.textContent = __('Dieses Gerät: {id}', { id: s.deviceId });
    now.disabled = running || !s.enabled;
    while (form.nextSibling) form.nextSibling.remove();
    if (conflicts.length) panel.append(conflictBox(conflicts));
  }

  // Konflikte: der unterlegene Wert bleibt hier sichtbar, bis er als erledigt markiert ist
  function conflictBox(conflicts: readonly SyncConflictView[]): HTMLElement {
    const box = el('div', 'sync-conflicts');
    box.dataset.role = 'sync-conflicts';
    box.append(el('h3', undefined, __('Konflikte')), el('p', 'muted', __('Wurde dasselbe Feld auf zwei Geräten geändert, gilt die spätere Änderung. Der überschriebene Wert steht hier – „Diesen Wert übernehmen“ schreibt ihn als neue Änderung zurück (rückgängig machbar, wird an alle Geräte gesendet).')));
    const ul = el('ul', 'sync-conflict-list');
    for (const c of conflicts) {
      const li = el('li');
      li.append(
        el('span', undefined, conflictText(c)),
        el('span', 'meta', ` ${new Date(c.createdAt).toLocaleString('de-DE')} `),
        ...(c.kind === 'field'
          ? [
              button(__('Diesen Wert übernehmen'), 'ghost', async () => {
                const r = await api.adoptSyncConflict(c.id);
                if (!r.ok) toast(r.error.message, 'bad');
                else toast(__('Wert übernommen – wird beim nächsten Abgleich an die anderen Geräte gesendet'));
                await refresh();
              }),
            ]
          : []),
        button(__('Erledigt'), 'ghost', async () => {
          const r = await api.resolveSyncConflict(c.id);
          if (!r.ok) toast(r.error.message, 'bad');
          await refresh();
        }),
      );
      ul.append(li);
    }
    box.append(ul);
    return box;
  }

  fill(await api.syncSettings());
  await refresh();
  return panel;
}

// ---------- Durchgang im Hintergrund ----------

let timer: ReturnType<typeof setInterval> | null = null;
let listening = false;
let lastConflicts = 0;

/** Startet (oder beendet) den regelmäßigen Abgleich gemäß den Einstellungen. `onApplied` erhält die Zahl übernommener Änderungen. */
export function restartSyncLoop(api: ForgeApi, onApplied?: (n: number) => void, onConflicts?: () => void): void {
  if (onApplied) appliedCb = onApplied;
  if (onConflicts) conflictCb = onConflicts;
  if (timer) clearInterval(timer);
  timer = null;
  void api.syncSettings().then((s) => {
    if (!s.enabled) return;
    lastConflicts = s.counts.conflicts;
    const tick = () => void runOnce(api);
    timer = setInterval(tick, SYNC_INTERVAL_MS);
    tick();
    if (!listening) {
      listening = true;
      window.addEventListener('online', () => timer && void runOnce(api));
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && timer && void runOnce(api));
    }
  });
}

let appliedCb: (n: number) => void = () => {};
let conflictCb: () => void = () => {};

async function runOnce(api: ForgeApi): Promise<void> {
  if (document.visibilityState === 'hidden') return;
  const r = await api.syncNow();
  if (!r.ok) return; // Fehler stehen unter „Daten & Sicherung“; kein Hinweis bei jedem Versuch (z. B. unterwegs ohne Netz)
  if (r.value.applied) appliedCb(r.value.applied);
  const s = await api.syncSettings();
  if (s.counts.conflicts > lastConflicts) conflictCb();
  lastConflicts = s.counts.conflicts;
}
