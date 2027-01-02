/**
 * Apple Kalender, Erinnerungen und Kontakte (ADR-0106): Abschnitt unter „Integrationen“ und der regelmäßige Abgleich im Hintergrund.
 * Auf dem Anwendungsserver gleicht dieser selbst ab (ADR-0115); die Seite zeigt dann nur neue Ergebnisse.
 * Gelesen und geschrieben wird über das Hilfsprogramm auf dem Mac (cuong-os-apple.mjs); geplant wird im Dienst (Worker).
 */
import { APPLE_DEFAULT_URL, appleFieldsProblem, suggestAppleFields, type AppleDirection, type AppleKind, type AppleLink, type AppleLinkReport, type AppleLists, type AppleReport, type AppleSettingsView } from '@forge/app-service';
import type { AppDefinition } from '@forge/definition';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, confirmBox, el, toast } from './dom.ts';
import { __ } from './i18n.ts';
import { SERVER_MODE } from './server.ts';

const APPLE_INTERVAL_MS = 5 * 60_000;
/** Server-Betrieb: So oft fragt die Seite nach einem neuen Ergebnis. */
const WATCH_INTERVAL_MS = 60_000;

const directionText = (d: AppleDirection): string => (d === 'both' ? __('beide Richtungen') : d === 'import' ? __('nur von Apple hierher') : __('nur von hier zu Apple'));

function reportLine(l: AppleLinkReport): string {
  const part = (label: string, c: number, u: number, d: number) => __('{side}: {c} neu, {u} geändert, {d} gelöscht', { side: label, c, u, d });
  return `${l.listTitle} – ${part(__('hier'), l.createdHere, l.updatedHere, l.deletedHere)} · ${part(__('bei Apple'), l.createdThere, l.updatedThere, l.deletedThere)}`;
}

const changes = (r: AppleReport): number => r.links.reduce((n, l) => n + l.createdHere + l.updatedHere + l.deletedHere + l.createdThere + l.updatedThere + l.deletedThere, 0);
const changesHere = (r: AppleReport): number => r.links.reduce((n, l) => n + l.createdHere + l.updatedHere + l.deletedHere, 0);

function reportBox(r: AppleReport, onConfirm: () => Promise<void>): HTMLElement {
  const box = el('div', 'apple-report');
  box.dataset.role = 'apple-report';
  const when = new Date(r.at).toLocaleString('de-DE');
  box.append(el('h3', undefined, r.executed ? __('Letzter Abgleich: {when}', { when }) : __('Vorschau: {when} – noch nichts geändert', { when })));
  if (r.confirmDeletes) {
    const n = el('div', 'notice-box');
    n.dataset.role = 'apple-confirm';
    n.append(
      el('p', undefined, __('Ungewöhnlich viele Löschungen: {here} hier und {there} bei Apple. Der Abgleich wartet auf deine Bestätigung.', { here: r.confirmDeletes.here, there: r.confirmDeletes.there })),
      button(__('Löschungen ausführen'), 'danger small', onConfirm),
    );
    box.append(n);
  }
  const ul = el('ul', 'apple-lines');
  for (const l of r.links) {
    const li = el('li', undefined, reportLine(l));
    if (l.readOnly) li.append(el('p', 'meta', __('{n} hier geändert, bei Apple aber nur lesbar (Serien, Termine mit Teilnehmern)', { n: l.readOnly })));
    for (const p of l.problems) li.append(el('p', 'form-error', p));
    ul.append(li);
  }
  box.append(ul);
  if (r.conflicts.length) {
    const c = el('ul', 'apple-lines');
    c.dataset.role = 'apple-conflicts';
    for (const x of r.conflicts) {
      const lost = x.lost === null || x.lost === '' ? __('(leer)') : x.lost === true ? __('ja') : x.lost === false ? __('nein') : x.lost;
      c.append(el('li', undefined, x.kept === 'apple' ? __('„{title}“, {field}: Apple war später – überschrieben wurde „{lost}“', { title: x.title, field: x.field, lost }) : __('„{title}“, {field}: CUONG OS war später – überschrieben wurde „{lost}“', { title: x.title, field: x.field, lost })));
    }
    box.append(el('h3', undefined, __('Auf beiden Seiten geändert')), c);
  }
  return box;
}

/** Abschnitt „Apple Kalender, Erinnerungen & Kontakte“ für die Seite „Integrationen“. */
export async function renderApplePanel(panel: HTMLElement, api: ForgeApi, onApps: () => void): Promise<void> {
  const defs = (await Promise.all((await api.listApps()).map((a) => api.getDefinition(a.id)))).filter((d): d is AppDefinition => !!d);
  let lists: AppleLists | null = null;
  let preview: AppleReport | null = null;

  const target = (l: AppleLink): string => {
    const d = defs.find((x) => x.app.id === l.appId);
    const t = d?.tables.find((x) => x.id === l.tableId);
    return d && t ? `${d.app.name} · ${t.name}` : __('Kalender & Erinnerungen');
  };

  async function run(opts: { dryRun?: boolean; confirmDeletes?: boolean }): Promise<void> {
    const r = await api.appleSync(opts);
    if (!r.ok) toast(r.error.message, 'bad');
    else if (opts.dryRun) preview = r.value;
    else {
      preview = null;
      seen = r.value.at;
      toast(r.value.confirmDeletes ? __('Bitte die Löschungen bestätigen') : changes(r.value) ? __('Abgeglichen: {n} Änderungen', { n: changes(r.value) }) : __('Abgeglichen – nichts Neues'), r.value.confirmDeletes ? 'bad' : 'ok');
    }
    render(await api.appleSettings());
  }

  async function loadLists(): Promise<void> {
    const r = await api.appleLists();
    if (!r.ok) toast(r.error.message, 'bad');
    lists = r.ok ? r.value : null;
  }

  function listsBox(s: AppleSettingsView): HTMLElement {
    const box = el('div', 'apple-lists');
    box.dataset.role = 'apple-lists';
    const known = new Set(s.links.map((l) => `${l.kind}|${l.listId}`));
    const heading: Record<AppleKind, string> = { event: __('Kalender'), reminder: __('Erinnerungslisten'), contact: __('Adressbücher') };
    for (const kind of ['event', 'reminder', 'contact'] as const) {
      const links = s.links.filter((l) => l.kind === kind);
      const free = (lists?.[kind] ?? []).filter((x) => !known.has(`${kind}|${x.id}`));
      if (!links.length && !lists) continue;
      box.append(el('h3', undefined, heading[kind]));
      if (lists && lists.access[kind] !== 'full') box.append(el('p', 'form-error', __('macOS erlaubt den Zugriff noch nicht: Systemeinstellungen → Datenschutz & Sicherheit, dann das Hilfsprogramm neu starten.')));
      const ul = el('ul', 'apple-links');
      for (const l of links) {
        const li = el('li');
        li.dataset.list = l.listTitle;
        const text = el('div');
        text.append(el('strong', undefined, l.listTitle), el('p', 'meta', `→ ${target(l)} · ${directionText(l.direction)}`));
        li.append(
          text,
          button(__('Trennen'), 'ghost small', async () => {
            if (!(await confirmBox(__('„{name}“ trennen?', { name: l.listTitle }), __('Die Einträge bleiben hier und bei Apple bestehen, werden aber nicht mehr abgeglichen.'), __('Trennen')))) return;
            const r = await api.disconnectApple(l.id);
            if (!r.ok) return void toast(r.error.message, 'bad');
            render(r.value);
          }),
        );
        ul.append(li);
      }
      for (const x of free) ul.append(freeRow(kind, x, s.links));
      box.append(ul);
    }
    return box;
  }

  function freeRow(kind: AppleKind, x: AppleLists['event'][number], links: readonly AppleLink[]): HTMLElement {
    const li = el('li');
    li.dataset.list = x.title;
    const text = el('div');
    text.append(el('strong', undefined, x.title), el('p', 'meta', x.writable ? __('nicht verbunden') : __('nicht verbunden, nur lesbar')));
    const into = el('select');
    into.setAttribute('aria-label', __('Ziel für „{name}“', { name: x.title }));
    into.append(Object.assign(el('option', undefined, kind === 'contact' ? __('App „Kontakte“') : __('App „Kalender & Erinnerungen“')), { value: '' }));
    for (const d of defs) {
      for (const t of d.tables) {
        const f = suggestAppleFields(kind, t);
        const taken = links.some((l) => l.tableId === t.id && (l.kind !== kind || !f?.list));
        if (f && !taken && !appleFieldsProblem(kind, f, t) && !(f.list && /^(kalender_erinnerungen|kontakte)/.test(d.app.key))) into.append(Object.assign(el('option', undefined, `${d.app.name} · ${t.name}`), { value: `${d.app.id}|${t.id}` }));
      }
    }
    const dir = el('select');
    dir.setAttribute('aria-label', __('Richtung für „{name}“', { name: x.title }));
    for (const d of x.writable ? (['both', 'import', 'export'] as const) : (['import'] as const)) dir.append(Object.assign(el('option', undefined, directionText(d)), { value: d }));
    li.append(
      text, into, dir,
      button(__('Verbinden'), 'small', async () => {
        const [appId, tableId] = into.value.split('|');
        const r = await api.connectApple({ kind, listId: x.id, direction: dir.value as AppleDirection, ...(tableId ? { appId: appId!, tableId } : {}) });
        if (!r.ok) return void toast(r.error.message, 'bad');
        for (const l of r.value.links) if (!defs.some((d) => d.app.id === l.appId)) {
          const d = await api.getDefinition(l.appId);
          if (d) defs.push(d);
        }
        toast(__('„{name}“ verbunden', { name: x.title }));
        onApps();
        render(r.value);
      }),
    );
    return li;
  }

  // Das Formular entsteht nur einmal. Gefüllt wird es am Anfang und nach dem Speichern, nie nach einem Abgleich: Der kann enden, während jemand tippt.
  const form = el('form', 'rest-form');
  const input = (label: string, type = 'text') => {
    const i = Object.assign(el('input'), { type });
    i.setAttribute('aria-label', label);
    return i;
  };
  const url = input(__('Adresse des Apple-Hilfsprogramms'));
  url.placeholder = APPLE_DEFAULT_URL;
  const token = input(__('Schlüssel des Apple-Hilfsprogramms'), 'password');
  token.autocomplete = 'off';
  const enabled = input(__('Abgleich mit Apple eingeschaltet'), 'checkbox');
  const labeled = (label: string, i: HTMLElement) => {
    const w = el('label', 'field');
    w.append(el('span', 'field-label', label), i);
    return w;
  };
  const grid = el('div', 'form-grid');
  grid.append(labeled(__('Adresse des Apple-Hilfsprogramms'), url), labeled(__('Schlüssel des Apple-Hilfsprogramms'), token));
  const on = el('label', 'check');
  on.append(enabled, el('span', 'field-label', SERVER_MODE ? __('Eingeschaltet (der Server gleicht alle fünf Minuten ab)') : __('Eingeschaltet (alle fünf Minuten abgleichen, solange CUONG OS offen ist)')));
  const save = el('button', 'primary', __('Speichern'));
  save.type = 'submit';
  save.dataset.role = 'apple-save';
  const load = button(__('Kalender und Listen laden'), 'ghost', async () => {
    await loadLists();
    render(await api.appleSettings());
  });
  load.dataset.role = 'apple-load';
  const actions = el('div', 'form-actions');
  actions.append(load, save);
  form.append(grid, on, actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await api.setAppleSettings({ url: url.value.trim(), ...(token.value.trim() ? { token: token.value.trim() } : {}), enabled: enabled.checked });
    if (!r.ok) return void toast(r.error.message, 'bad');
    toast(r.value.enabled ? __('Abgleich mit Apple gespeichert') : __('Abgleich mit Apple ausgeschaltet'));
    fill(r.value);
    if (r.value.enabled) await loadLists();
    restartAppleLoop(api);
    render(r.value);
  });

  function fill(s: AppleSettingsView): void {
    url.value = s.url;
    token.value = '';
    token.placeholder = s.hasToken ? __('gespeichert – leer lassen zum Behalten') : __('steht beim Start im Fenster des Hilfsprogramms');
    enabled.checked = s.enabled || !s.hasToken;
    load.disabled = !s.hasToken;
  }

  /** Zeichnet alles unterhalb des Formulars neu. */
  function render(s: AppleSettingsView): void {
    while (form.nextSibling) form.nextSibling.remove();
    if (s.lastError) panel.append(el('p', 'form-error', s.lastError));
    if (s.links.length || lists) panel.append(listsBox(s));
    if (s.links.length) {
      const look = button(__('Vorschau'), 'ghost', () => run({ dryRun: true }));
      look.dataset.role = 'apple-preview';
      const now = button(__('Jetzt abgleichen'), 'primary', () => run({}));
      now.dataset.role = 'apple-now';
      now.disabled = !s.enabled;
      const row = el('div', 'form-actions');
      row.append(look, now);
      panel.append(row);
    }
    const shown = preview ?? s.lastReport;
    if (shown) panel.append(reportBox(shown, async () => {
      const c = shown.confirmDeletes!;
      if (await confirmBox(__('Löschungen ausführen?'), __('{here} Einträge gehen hier in den Papierkorb, {there} werden bei Apple gelöscht.', { here: c.here, there: c.there }), __('Löschungen ausführen'))) await run({ confirmDeletes: true });
    }));
  }

  const s = await api.appleSettings();
  fill(s);
  panel.replaceChildren(
    el('h2', undefined, __('Apple Kalender, Erinnerungen & Kontakte')),
    el('p', 'muted', __('Gleicht Termine, Erinnerungen und Kontakte in beide Richtungen ab. Ein Browser darf sie nicht selbst lesen – das übernimmt das Hilfsprogramm cuong-os-apple.mjs auf dem Mac. Die Daten bleiben auf deinem Rechner.')),
    el('p', 'muted', __('Im Terminal „node cuong-os-apple.mjs“ starten, Zugriff erlauben, Adresse und Schlüssel hier eintragen. Änderungen vom iPhone kommen über iCloud auf den Mac und von dort hierher.')),
    form,
  );
  render(s);
}

/** Befehl „Mit Apple abgleichen“: ein Durchgang mit Meldung; liefert die Zahl der Änderungen in CUONG OS. */
export async function runAppleNow(api: ForgeApi): Promise<number> {
  const r = await api.appleSync();
  if (!r.ok) {
    toast(r.error.message, 'bad');
    return 0;
  }
  seen = r.value.at;
  const problem = r.value.links.flatMap((l) => l.problems)[0];
  if (r.value.confirmDeletes) toast(__('Abgleich mit Apple wartet auf Bestätigung – siehe Integrationen'), 'bad');
  else if (problem) toast(problem, 'bad');
  else toast(changes(r.value) ? __('Abgeglichen: {n} Änderungen', { n: changes(r.value) }) : __('Abgeglichen – nichts Neues'));
  return changesHere(r.value);
}

// ---------- Abgleich im Hintergrund ----------

let timer: ReturnType<typeof setInterval> | null = null;
let listening = false;
let lastRun = 0;
let appliedCb: (n: number) => void = () => {};
let waitingCb: () => void = () => {};
let waitingShown = false;
/** Zeitpunkt des zuletzt hier gezeigten Ergebnisses (Server-Betrieb); undefined = noch keines gelesen. */
let seen: string | undefined;

/** Startet (oder beendet) den regelmäßigen Abgleich gemäß den Einstellungen. */
export function restartAppleLoop(api: ForgeApi, onApplied?: (n: number) => void, onWaiting?: () => void): void {
  if (onApplied) appliedCb = onApplied;
  if (onWaiting) waitingCb = onWaiting;
  if (timer) clearInterval(timer);
  timer = null;
  void api.appleSettings().then((s) => {
    if (!s.enabled || !s.hasToken) return;
    const run = SERVER_MODE ? watchServer : runOnce;
    timer = setInterval(() => void run(api), SERVER_MODE ? WATCH_INTERVAL_MS : APPLE_INTERVAL_MS);
    void run(api);
    if (listening) return;
    listening = true;
    // Zurück im Fenster: gleich abgleichen, aber höchstens einmal je Minute
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && timer && Date.now() - lastRun > 60_000 && void run(api));
  });
}

async function runOnce(api: ForgeApi): Promise<void> {
  if (document.visibilityState === 'hidden') return;
  lastRun = Date.now();
  if (!(await api.appleSettings()).links.length) return;
  const r = await api.appleSync();
  if (r.ok) announce(r.value); // Fehler stehen unter „Integrationen“; kein Hinweis bei jedem Versuch (z. B. Mac nicht erreichbar)
}

async function watchServer(api: ForgeApi): Promise<void> {
  if (document.visibilityState === 'hidden') return;
  lastRun = Date.now();
  const r = (await api.appleSettings()).lastReport;
  if (!r || r.at === seen) return;
  // Beim Start zeigt die Seite den Stand dieses Ergebnisses schon
  announce(seen === undefined ? { ...r, links: [] } : r);
  seen = r.at;
}

function announce(r: AppleReport): void {
  if (changesHere(r) && r.executed) appliedCb(changesHere(r));
  if (r.confirmDeletes && !waitingShown) waitingCb();
  waitingShown = !!r.confirmDeletes;
}
