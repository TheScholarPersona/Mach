/**
 * Nexus-Startseite (Stufe E2): Suche über alle Apps, zuletzt bearbeitete Einträge, Apps mit Kennzahlen.
 * Trefferauszüge kommen mit Steuerzeichen-Markierung aus dem Kern und werden als Textknoten + <mark> gezeichnet (kein innerHTML).
 */
import type { NexusOverview } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { onboardingComplete, onboardingSteps, type OnboardingAction, type OnboardingStep } from '@forge/view-model';
import type { InitInfo } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { runBackup } from './backup.ts';
import { healthSummaryCard } from './health.ts';
import { icon, withIcon, type IconName } from './icons.ts';
import { __, lang } from './i18n.ts';

const ONBOARDING_LABEL: Record<OnboardingAction, string> = { open_app: __('App öffnen'), new_app: __('Neue App …'), backup: __('Backup erstellen'), persist: __('Speicher schützen'), home_screen: __('So geht’s') };

export interface NexusTarget {
  part?: string;
  appId: string;
  tableId?: string;
  recordId?: string;
  dashboardId?: string;
  /** Befehlsmenü (ADR-0084): Formular für einen neuen Eintrag öffnen, optional mit Titel. */
  create?: { title?: string };
}

const HIT_START = '\u0002';
const HIT_END = '\u0003';
const LOCALE = 'de-DE';

/** Auszug mit Markierungen → Textknoten und <mark>. */
export function snippetNode(snippet: string): HTMLElement {
  const p = el('span', 'snippet');
  const parts = snippet.split(HIT_START);
  p.append(document.createTextNode(parts[0] ?? ''));
  for (const part of parts.slice(1)) {
    const [hit, rest] = part.split(HIT_END);
    p.append(el('mark', undefined, hit ?? ''), document.createTextNode(rest ?? ''));
  }
  return p;
}

// Relative Zeit folgt der Sprache (Wortlaut); Datum bleibt deutsch formatiert (ADR-0068)
const rtf = new Intl.RelativeTimeFormat(lang() === 'en' ? 'en-GB' : LOCALE, { numeric: 'auto' });
export function relativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return __('noch keine Änderungen');
  const diff = (Date.parse(iso) - now) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return __('gerade eben');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 30 * 86_400) return rtf.format(Math.round(diff / 86_400), 'day');
  return new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' }).format(new Date(iso));
}

const KIND_LABEL: Record<string, string> = { 'record.insert': __('angelegt'), 'record.update': __('geändert'), 'record.restore': __('wiederhergestellt') };

/** Texte der Einrichtungsschritte (Schritte selbst aus @forge/view-model, dort deutsch). */
const STEP_TEXT: Record<string, { title: string; hint: string }> = {
  record: { title: __('Ersten Eintrag anlegen'), hint: __('Legen Sie in Ihrer App den ersten Eintrag an.') },
  app: { title: __('Eigene App anlegen'), hint: __('Über „Neue App“: leer beginnen oder eine Vorlage wählen (Aufgaben, Haushaltsbuch …).') },
  backup: { title: __('Backup erstellen'), hint: __('Ihre Daten liegen nur in diesem Browser. Ein Backup sichert sie als Datei – auf dem iPhone über „In Dateien sichern“.') },
  home: { title: __('Zum Home-Bildschirm hinzufügen'), hint: __('In Safari: Teilen → „Zum Home-Bildschirm“. So bleibt CUONG OS wie eine App erreichbar und der Speicher geschützt.') },
  persist: { title: __('Speicher schützen'), hint: __('Erlaubt dem Browser nicht, die Daten bei Platzmangel automatisch zu löschen.') },
};

export interface NexusContext {
  info: InitInfo;
  selfTestFailures: string[];
  onboardingDismissed: boolean;
  lastBackupAt: string | null;
  openHealth(): void;
  newApp(): void;
  /** Neue App mit KI entwerfen (ADR-0078). */
  newAiApp(): void;
  importHtml(): Promise<void>;
  openPage(kind: 'timeline' | 'mind' | 'health' | 'settings'): void;
  /** Nach Änderungen, die die Seitenleiste betreffen (Backup-Status). */
  refresh(): Promise<void>;
}

export async function startNexus(root: HTMLElement, api: ForgeApi, open: (t: NexusTarget) => void, ctx: NexusContext): Promise<void> {
  const page = el('div', 'nexus');
  const overview: NexusOverview = await api.nexus(12);
  const totalRecords = overview.apps.reduce((n, a) => n + a.tables.reduce((m, t) => m + t.count, 0), 0);

  // Kopfbereich wie in Studio 3.0 (Stufe U1): Leitsatz, Kennzeichen des Arbeitsbereichs, Suche über alle Apps
  const head = el('header', 'nexus-head nexus-hero');
  const chips = el('div', 'hero-chips');
  chips.append(
    el('span', 'hero-chip', __('Einzelplatz · lokal')),
    el('span', `hero-chip ${ctx.info.persistent ? 'ok' : 'warn'}`, ctx.info.persistent ? __('SQLite · OPFS dauerhaft') : __('Nur Arbeitsspeicher')),
    el('span', 'hero-chip', (overview.apps.length === 1 ? __('1 App') : __('{n} Apps', { n: overview.apps.length.toLocaleString(LOCALE) }))),
    el('span', 'hero-chip', (totalRecords === 1 ? __('1 Eintrag') : __('{n} Einträge', { n: totalRecords.toLocaleString(LOCALE) }))),
  );
  const searchLabel = el('label', 'hero-label', __('Suche über alle Apps · lokal'));
  searchLabel.htmlFor = 'nexus-search';
  const searchRow = el('div', 'hero-search');
  const search = el('input', 'search nexus-search');
  search.id = 'nexus-search';
  search.type = 'search';
  search.placeholder = __('Einträge, Notizen, Dokumente …');
  search.setAttribute('aria-label', __('In allen Apps suchen'));
  searchRow.append(icon('search', 'icon hero-search-icon'), search);
  const results = el('div', 'nexus-results');
  results.setAttribute('aria-live', 'polite');
  head.append(
    el('p', 'eyebrow', __('CUONG OS · Persönlicher Arbeitsbereich')),
    el('h1', 'hero-title', __('Dein persönliches Command Center.')),
    el('p', 'hero-sub', __('Daten erfassen, verknüpfen, auswerten – alles lokal in diesem Browser.')),
    chips,
    searchLabel,
    searchRow,
    results,
  );
  page.append(head);

  // Schnellaktionen
  const quick = el('nav', 'quick-actions');
  quick.setAttribute('aria-label', __('Schnellaktionen'));
  const act = (label: string, name: IconName, cls: string, run: () => unknown) => withIcon(button(label, cls, run), name);
  quick.append(
    act(__('Neue App'), 'plus', 'primary', () => ctx.newApp()),
    Object.assign(act(__('Neue App mit KI'), 'bolt', 'ghost', () => ctx.newAiApp()), { title: __('Die App in eigenen Worten beschreiben – die KI entwirft, CUONG OS prüft') }),
    act('HTML einlesen', 'upload', 'ghost', () => ctx.importHtml()),
    act(__('Zeitstrahl'), 'timeline', 'ghost', () => ctx.openPage('timeline')),
    act(__('Mind'), 'mind', 'ghost', () => ctx.openPage('mind')),
    act(__('Systemzustand'), 'health', 'ghost', () => ctx.openPage('health')),
    act(__('Daten & Sicherung'), 'data', 'ghost', () => ctx.openPage('settings')),
  );
  page.append(quick);

  const appName = new Map(overview.apps.map((a) => [a.appId, a.name] as const));
  const tableName = new Map(overview.apps.flatMap((a) => a.tables.map((t) => [t.tableId, t.name] as const)));

  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const text = search.value.trim();
      const my = ++seq;
      if (!text) return void results.replaceChildren();
      const hits = await api.searchAll(text, 5);
      if (my !== seq) return;
      if (!hits.length) return void results.replaceChildren(el('p', 'meta', __('Keine Treffer.')));
      const list = el('ul', 'hit-list');
      for (const h of hits) {
        const li = el('li');
        const b = el('button', 'hit');
        b.type = 'button';
        b.dataset.recordId = h.recordId;
        const top = el('span', 'hit-top');
        top.append(el('strong', undefined, h.title), el('span', 'hit-where', `${tableName.get(h.tableId) ?? ''} · ${appName.get(h.appId) ?? ''}`));
        b.append(top, snippetNode(h.snippet));
        b.addEventListener('click', () => open({ appId: h.appId, tableId: h.tableId, recordId: h.recordId }));
        li.append(b);
        list.append(li);
      }
      results.replaceChildren(list);
    }, 150);
  });

  function onboardingCard(steps: OnboardingStep[]): HTMLElement {
    const card = el('section', 'nexus-card onboarding');
    card.dataset.role = 'onboarding';
    const head = el('div', 'onboarding-head');
    const done = steps.filter((x) => x.done).length;
    head.append(el('h2', undefined, __('Erste Schritte ({done} von {total})', { done, total: steps.length })), button(__('Ausblenden'), 'ghost small', async () => {
      await api.setOnboardingDismissed(true);
      card.remove();
      toast(__('Erste Schritte ausgeblendet – wieder einblendbar unter „Systemzustand“'));
    }));
    const ol = el('ol', 'onboarding-steps');
    for (const st of steps) {
      const li = el('li', st.done ? 'done' : '');
      li.dataset.step = st.id;
      const mark = el('span', 'step-mark', st.done ? '✓' : String(steps.indexOf(st) + 1));
      mark.setAttribute('aria-hidden', 'true');
      const body = el('div', 'step-body');
      body.append(el('strong', undefined, (STEP_TEXT[st.id]?.title ?? st.title) + (st.done ? __(' – erledigt') : '')), el('p', 'meta', STEP_TEXT[st.id]?.hint ?? st.hint));
      li.append(mark, body);
      if (!st.done) li.append(button(ONBOARDING_LABEL[st.action], 'ghost small', () => runStep(st)));
      ol.append(li);
    }
    card.append(head, ol);
    return card;
  }

  async function runStep(st: OnboardingStep): Promise<void> {
    switch (st.action) {
      case 'open_app': {
        const first = overview.apps[0];
        if (first) open({ appId: first.appId });
        return;
      }
      case 'new_app':
        return ctx.newApp();
      case 'backup': {
        await runBackup(api);
        return ctx.refresh();
      }
      case 'persist': {
        const ok = await navigator.storage?.persist?.();
        toast(ok ? __('Speicher geschützt') : __('Nicht gewährt – der Browser entscheidet selbst (z. B. nach häufiger Nutzung)'), ok ? 'ok' : 'bad');
        return ctx.refresh();
      }
      case 'home_screen':
        return void toast(__('In Safari unten auf „Teilen“ tippen und „Zum Home-Bildschirm“ wählen.'));
    }
  }

  // Einrichtungshilfe (Stufe E4) – hakt sich selbst ab, ausblendbar (im Arbeitsbereich gemerkt)
  if (!ctx.onboardingDismissed) {
    const persisted = await (navigator.storage?.persisted?.() ?? Promise.resolve(null)).catch(() => null);
    const touch = matchMedia('(pointer: coarse)').matches;
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    const steps = onboardingSteps({ records: totalRecords, apps: overview.apps.length, lastBackupAt: ctx.lastBackupAt, persisted, touch, standalone });
    if (!onboardingComplete(steps)) page.append(onboardingCard(steps));
  }
  const health = await healthSummaryCard(api, ctx.info, ctx.selfTestFailures, ctx.openHealth);

  const cols = el('div', 'nexus-cols');
  // Zuletzt bearbeitet
  const recent = el('section', 'nexus-card');
  recent.append(el('h2', undefined, __('Zuletzt bearbeitet')));
  if (!overview.recent.length) recent.append(el('p', 'meta', __('Noch keine Einträge.')));
  else {
    const ul = el('ul', 'recent-list');
    for (const r of overview.recent) {
      const li = el('li');
      const b = el('button', 'recent');
      b.type = 'button';
      b.dataset.recordId = r.recordId;
      b.append(el('span', 'recent-title', r.title), el('span', 'recent-meta', `${tableName.get(r.tableId) ?? ''} · ${appName.get(r.appId) ?? ''} · ${KIND_LABEL[r.lastKind] ?? __('geändert')} ${relativeTime(r.updatedAt)}`));
      b.addEventListener('click', () => open({ appId: r.appId, tableId: r.tableId, recordId: r.recordId }));
      li.append(b);
      ul.append(li);
    }
    recent.append(ul);
  }
  // Apps
  const apps = el('section', 'nexus-card');
  apps.append(el('h2', undefined, __('Apps')));
  if (!overview.apps.length) apps.append(el('p', 'meta', __('Noch keine Apps. Unter „Neue App“ können Sie eine Vorlage auswählen oder leer beginnen.')));
  for (const a of overview.apps) {
    const card = el('article', 'app-card');
    card.dataset.appId = a.appId;
    const h = el('div', 'app-card-head');
    const title = el('h3');
    title.append(withIcon(button(a.name, 'link app-open', () => open({ appId: a.appId })), 'app'));
    if (a.hasDraft) title.append(el('span', 'tag', __('Entwurf')));
    h.append(title, el('span', 'meta', __('Letzte Änderung: {when}', { when: relativeTime(a.lastChangeAt) })));
    // Kennzahl-Kacheln je Tabelle (Klick öffnet die Tabelle)
    const stats = el('dl', 'app-stats');
    for (const t of a.tables) {
      const tile = el('div', 'stat-tile');
      const dd = el('dd');
      dd.append(button(t.count.toLocaleString(LOCALE), 'link stat', () => open({ appId: a.appId, tableId: t.tableId }), __('{name} öffnen', { name: t.name })));
      tile.append(el('dt', undefined, t.name), dd);
      stats.append(tile);
    }
    card.append(h, stats);
    if (a.dashboards.length) {
      const ds = el('div', 'app-dash');
      for (const d of a.dashboards) ds.append(withIcon(button(d.name, 'ghost small', () => open({ appId: a.appId, dashboardId: d.id })), 'dashboard'));
      card.append(ds);
    }
    apps.append(card);
  }
  // Zwei Spalten wie in Studio 3.0: Apps mit Kennzahlen links, Systemzustand und Verlauf rechts
  const right = el('div', 'nexus-side');
  right.append(health, recent);
  cols.append(apps, right);
  page.append(cols);
  root.replaceChildren(page);
  search.focus();
}
