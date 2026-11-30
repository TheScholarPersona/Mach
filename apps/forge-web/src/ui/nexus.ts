/**
 * Nexus-Startseite (Stufe E2): Suche über alle Apps, zuletzt bearbeitete Einträge, Apps mit Kennzahlen.
 * Trefferauszüge kommen mit Steuerzeichen-Markierung aus dem Kern und werden als Textknoten + <mark> gezeichnet (kein innerHTML).
 */
import type { NexusOverview } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { onboardingComplete, onboardingSteps, type OnboardingAction, type OnboardingStep } from '@forge/view-model';
import type { InitInfo } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { deliver } from './files.ts';
import { healthSummaryCard } from './health.ts';

const ONBOARDING_LABEL: Record<OnboardingAction, string> = { open_app: 'Beispiel öffnen', new_app: 'Neue App …', backup: 'Backup erstellen', persist: 'Speicher schützen', home_screen: 'So geht’s' };

export interface NexusTarget {
  appId: string;
  tableId?: string;
  recordId?: string;
  dashboardId?: string;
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

const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });
export function relativeTime(iso: string | null, now = Date.now()): string {
  if (!iso) return 'noch keine Änderungen';
  const diff = (Date.parse(iso) - now) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return 'gerade eben';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 30 * 86_400) return rtf.format(Math.round(diff / 86_400), 'day');
  return new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium' }).format(new Date(iso));
}

const KIND_LABEL: Record<string, string> = { 'record.insert': 'angelegt', 'record.update': 'geändert', 'record.restore': 'wiederhergestellt' };

export interface NexusContext {
  info: InitInfo;
  selfTestFailures: string[];
  onboardingDismissed: boolean;
  lastBackupAt: string | null;
  openHealth(): void;
  newApp(): void;
  /** Nach Änderungen, die die Seitenleiste betreffen (Backup-Status). */
  refresh(): Promise<void>;
}

export async function startNexus(root: HTMLElement, api: ForgeApi, open: (t: NexusTarget) => void, ctx: NexusContext): Promise<void> {
  const page = el('div', 'nexus');
  const head = el('header', 'nexus-head');
  head.append(el('h1', 'page-title', 'Nexus'), el('p', 'muted', 'Alle Apps und Daten auf einen Blick.'));

  // Suche über alle Apps
  const search = el('input', 'search nexus-search');
  search.type = 'search';
  search.placeholder = 'In allen Apps suchen …';
  search.setAttribute('aria-label', 'In allen Apps suchen');
  const results = el('div', 'nexus-results');
  results.setAttribute('aria-live', 'polite');
  head.append(search, results);
  page.append(head);

  const overview: NexusOverview = await api.nexus(12);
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
      if (!hits.length) return void results.replaceChildren(el('p', 'meta', 'Keine Treffer.'));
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
    head.append(el('h2', undefined, `Erste Schritte (${done} von ${steps.length})`), button('Ausblenden', 'ghost small', async () => {
      await api.setOnboardingDismissed(true);
      card.remove();
      toast('Erste Schritte ausgeblendet – wieder einblendbar unter „Systemzustand“');
    }));
    const ol = el('ol', 'onboarding-steps');
    for (const st of steps) {
      const li = el('li', st.done ? 'done' : '');
      li.dataset.step = st.id;
      const mark = el('span', 'step-mark', st.done ? '✓' : String(steps.indexOf(st) + 1));
      mark.setAttribute('aria-hidden', 'true');
      const body = el('div', 'step-body');
      body.append(el('strong', undefined, `${st.title}${st.done ? ' – erledigt' : ''}`), el('p', 'meta', st.hint));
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
        const f = await api.createBackup();
        const r = await deliver(f);
        toast(r === 'cancelled' ? 'Backup erstellt, aber nicht gespeichert' : `Backup gesichert: ${f.fileName}`, r === 'cancelled' ? 'bad' : 'ok');
        return ctx.refresh();
      }
      case 'persist': {
        const ok = await navigator.storage?.persist?.();
        toast(ok ? 'Speicher geschützt' : 'Nicht gewährt – der Browser entscheidet selbst (z. B. nach häufiger Nutzung)', ok ? 'ok' : 'bad');
        return ctx.refresh();
      }
      case 'home_screen':
        return void toast('In Safari unten auf „Teilen“ tippen und „Zum Home-Bildschirm“ wählen.');
    }
  }

  // Einrichtungshilfe (Stufe E4) – hakt sich selbst ab, ausblendbar (im Arbeitsbereich gemerkt)
  if (!ctx.onboardingDismissed) {
    const persisted = await (navigator.storage?.persisted?.() ?? Promise.resolve(null)).catch(() => null);
    const touch = matchMedia('(pointer: coarse)').matches;
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    const records = overview.apps.reduce((n, a) => n + a.tables.reduce((m, t) => m + t.count, 0), 0);
    const steps = onboardingSteps({ records, apps: overview.apps.length, lastBackupAt: ctx.lastBackupAt, persisted, touch, standalone });
    if (!onboardingComplete(steps)) page.append(onboardingCard(steps));
  }
  page.append(await healthSummaryCard(api, ctx.info, ctx.selfTestFailures, ctx.openHealth));

  const cols = el('div', 'nexus-cols');
  // Zuletzt bearbeitet
  const recent = el('section', 'nexus-card');
  recent.append(el('h2', undefined, 'Zuletzt bearbeitet'));
  if (!overview.recent.length) recent.append(el('p', 'meta', 'Noch keine Einträge.'));
  else {
    const ul = el('ul', 'recent-list');
    for (const r of overview.recent) {
      const li = el('li');
      const b = el('button', 'recent');
      b.type = 'button';
      b.dataset.recordId = r.recordId;
      b.append(el('span', 'recent-title', r.title), el('span', 'recent-meta', `${tableName.get(r.tableId) ?? ''} · ${appName.get(r.appId) ?? ''} · ${KIND_LABEL[r.lastKind] ?? 'geändert'} ${relativeTime(r.updatedAt)}`));
      b.addEventListener('click', () => open({ appId: r.appId, tableId: r.tableId, recordId: r.recordId }));
      li.append(b);
      ul.append(li);
    }
    recent.append(ul);
  }
  // Apps
  const apps = el('section', 'nexus-card');
  apps.append(el('h2', undefined, 'Apps'));
  for (const a of overview.apps) {
    const card = el('article', 'app-card');
    card.dataset.appId = a.appId;
    const h = el('h3');
    h.append(button(a.name, 'link', () => open({ appId: a.appId })));
    if (a.hasDraft) h.append(el('span', 'tag', 'Entwurf'));
    const stats = el('dl', 'app-stats');
    for (const t of a.tables) {
      const dd = el('dd');
      dd.append(button(t.count.toLocaleString(LOCALE), 'link stat', () => open({ appId: a.appId, tableId: t.tableId }), `${t.name} öffnen`));
      stats.append(el('dt', undefined, t.name), dd);
    }
    card.append(h, stats, el('p', 'meta', `Letzte Änderung: ${relativeTime(a.lastChangeAt)}`));
    if (a.dashboards.length) {
      const ds = el('div', 'app-dash');
      for (const d of a.dashboards) ds.append(button(`◧ ${d.name}`, 'ghost small', () => open({ appId: a.appId, dashboardId: d.id })));
      card.append(ds);
    }
    apps.append(card);
  }
  cols.append(recent, apps);
  page.append(cols);
  root.replaceChildren(page);
  search.focus();
}
