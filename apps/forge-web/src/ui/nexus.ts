/**
 * Nexus-Startseite (Stufe E2): Suche über alle Apps, zuletzt bearbeitete Einträge, Apps mit Kennzahlen.
 * Trefferauszüge kommen mit Steuerzeichen-Markierung aus dem Kern und werden als Textknoten + <mark> gezeichnet (kein innerHTML).
 */
import { SERVER_MODE } from './server.ts';
import type { DueItem, NexusCardId, NexusOverview, NexusSettings } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { dueGroups, onboardingComplete, onboardingSteps, type OnboardingAction, type OnboardingStep } from '@forge/view-model';
import type { InitInfo } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { runBackup } from './backup.ts';
import { healthSummaryCard } from './health.ts';
import { icon, withIcon, type IconName } from './icons.ts';
import { __, lang } from './i18n.ts';
import { favoriteTarget } from './favorites.ts';
import { openNexusCustomize } from './nexus-customize.ts';
import { skyline } from './skyline.ts';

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
/** Die Startseite ist eine Übersicht: je Gruppe nur die ersten Einträge (ADR-0109). */
const DUE_PER_GROUP = 6;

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
  backup: { title: __('Backup erstellen'), hint: SERVER_MODE ? __('Ihre Daten liegen zentral auf dem Server. Ein Backup sichert sie zusätzlich als Datei an einem anderen Ort.') : __('Ihre Daten liegen nur in diesem Browser. Ein Backup sichert sie als Datei – auf dem iPhone über „In Dateien sichern“.') },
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
  openPage(kind: 'timeline' | 'mind' | 'health' | 'settings' | 'tasks' | 'calendar'): void;
  /** Nach Änderungen, die die Seitenleiste betreffen (Backup-Status). */
  refresh(): Promise<void>;
  /** Hinweise gelesen (ADR-0085): Glocke in der Kopfzeile nachführen. */
  noticesChanged?(): Promise<void>;
}

export async function startNexus(root: HTMLElement, api: ForgeApi, open: (t: NexusTarget) => void, ctx: NexusContext): Promise<void> {
  const page = el('div', 'nexus');
  const overview: NexusOverview = await api.nexus(12);
  const totalRecords = overview.apps.reduce((n, a) => n + a.tables.reduce((m, t) => m + t.count, 0), 0);

  // Kopf: der Tag als Stadt (ADR-0116), auf dem Wasser die Suche über alle Apps
  const head = el('header', 'nexus-head nexus-hero');
  // Kennzahlen des Arbeitsbereichs als ruhige Leiste unter dem Kopf
  const facts = el('dl', 'hero-facts');
  const fact = (label: string, value: string, cls = '') => {
    const d = el('div', `hero-fact ${cls}`.trim());
    d.append(el('dt', undefined, label), el('dd', undefined, value));
    facts.append(d);
  };
  fact(__('Apps'), overview.apps.length.toLocaleString(LOCALE), 'figure');
  fact(__('Einträge'), totalRecords.toLocaleString(LOCALE), 'figure');
  fact(__('Speicher'), ctx.info.server ? __('SQLite · Server') : ctx.info.persistent ? __('SQLite · OPFS dauerhaft') : __('Nur Arbeitsspeicher'), ctx.info.persistent ? 'ok' : 'warn');
  fact(__('Betrieb'), ctx.info.server ? __('Server · zentral') : __('Einzelplatz · lokal'));
  // Suche über alle Apps: steht in der Bedienung unter der Stadt, Treffer öffnen sich darüber
  const searchRow = el('div', 'sky-search');
  const search = el('input', 'search nexus-search');
  search.id = 'nexus-search';
  search.type = 'search';
  search.placeholder = __('In allen Apps suchen');
  search.setAttribute('aria-label', __('In allen Apps suchen'));
  const results = el('div', 'nexus-results');
  results.setAttribute('aria-live', 'polite');
  searchRow.append(icon('search'), search, results);
  const leave = (to: EventTarget | null) => void (results.hidden = !searchRow.contains(to as Node | null));
  page.addEventListener('pointerdown', (e) => leave(e.target));
  searchRow.addEventListener('focusin', (e) => leave(e.target));
  searchRow.addEventListener('focusout', (e) => e.relatedTarget && leave(e.relatedTarget));
  searchRow.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || results.hidden || !results.hasChildNodes()) return;
    e.preventDefault();
    search.focus();
    results.hidden = true;
  });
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
    Object.assign(act(__('Startseite anpassen'), 'edit', 'ghost', () => customize()), { title: __('Karten ein- und ausblenden, Reihenfolge und Tabellen für „Fällig“ wählen') }),
  );
  quick.lastElementChild?.setAttribute('data-role', 'nexus-customize');
  const settings: NexusSettings = await api.nexusSettings();
  const rerender = () => startNexus(root, api, open, ctx);
  const customize = () => openNexusCustomize(api, settings, rerender);
  let paintDue = async (): Promise<void> => {};
  const city = await skyline({ api, open, page: (kind) => ctx.openPage(kind), customize, changed: () => paintDue() }, searchRow);
  head.append(city.element, facts);
  page.append(head, quick);

  const appName = new Map(overview.apps.map((a) => [a.appId, a.name] as const));
  const tableName = new Map(overview.apps.flatMap((a) => a.tables.map((t) => [t.tableId, t.name] as const)));

  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      results.hidden = false;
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

  function cardHead(card: HTMLElement, title: string, ...extra: HTMLElement[]): void {
    const h = el('div', 'card-head');
    h.append(el('h2', undefined, title), ...extra);
    card.append(h);
  }

  async function favoritesCard(): Promise<HTMLElement> {
    const card = el('section', 'nexus-card');
    card.dataset.card = 'favorites';
    cardHead(card, __('Favoriten'));
    const favs = await api.favorites();
    if (!favs.length) {
      card.append(el('p', 'meta', __('Noch keine Favoriten. Mit dem Stern bei einem Eintrag, einer Tabelle oder einem Dashboard merken.')));
      return card;
    }
    const ul = el('ul', 'recent-list fav-list');
    for (const f of favs) {
      const li = el('li', 'fav-item');
      const b = el('button', 'recent');
      b.type = 'button';
      b.dataset.role = 'favorite';
      b.dataset.key = f.key;
      const kind = f.kind === 'record' ? __('Eintrag') : f.kind === 'table' ? __('Tabelle') : __('Dashboard');
      b.append(el('span', 'recent-title', f.label), el('span', 'recent-meta', `${kind} · ${f.detail}`));
      b.addEventListener('click', () => open(favoriteTarget(f)));
      const rm = button('×', 'ghost small fav-remove', async () => {
        const r = await api.toggleFavorite(f);
        if (!r.ok) return void toast(r.error.message, 'bad');
        li.remove();
        toast(__('Favorit entfernt'));
      }, __('Favorit entfernen: {what}', { what: f.label }));
      li.append(b, rm);
      ul.append(li);
    }
    card.append(ul);
    return card;
  }

  async function dueCard(): Promise<HTMLElement> {
    const card = el('section', 'nexus-card due-card');
    card.dataset.card = 'due';
    const body = el('div', 'due-body');
    const all = button(__('Alle Aufgaben'), 'ghost small', () => ctx.openPage('tasks'));
    all.dataset.role = 'due-all-tasks';
    cardHead(card, __('Fällig'), all, button(__('Anpassen'), 'ghost small', () => customize()));
    card.append(body);
    const paint = async () => {
      const due = await api.dueItems();
      body.replaceChildren();
      if (!due.sources) {
        body.append(el('p', 'meta', __('Wählen Sie unter „Anpassen“, welche Tabellen mit Datum hier erscheinen – etwa Aufgaben mit Fälligkeit.')));
        return;
      }
      if (!due.items.length) {
        body.append(el('p', 'meta', __('Nichts fällig in den nächsten {n} Tagen.', { n: due.days })));
        return;
      }
      const title: Record<DueItem['bucket'], string> = { overdue: __('Überfällig'), today: __('Heute'), soon: __('Nächste {n} Tage', { n: due.days }) };
      const groups = dueGroups(due.items, ['overdue', 'today', 'soon'], DUE_PER_GROUP);
      for (const { bucket, total, items } of groups) {
        // Die Abfrage liefert nach Tag sortiert: Ist sie begrenzt, fehlt der Rest in der letzten Gruppe
        const count = `${total}${due.truncated && bucket === groups.at(-1)?.bucket ? '+' : ''}`;
        const sec = el('div', `due-group due-${bucket}`);
        sec.append(el('h3', undefined, `${title[bucket]} (${count})`));
        const ul = el('ul', 'due-list');
        for (const it of items) ul.append(dueRow(it, async () => void (await Promise.all([paint(), city.refresh()]))));
        sec.append(ul);
        if (items.length < total) sec.append(button(__('Alle in den Aufgaben zeigen'), 'ghost small due-more', () => ctx.openPage('tasks')));
        body.append(sec);
      }
      if (due.truncated) body.append(el('p', 'meta', __('Es sind weitere Einträge fällig – nur die ersten werden gezeigt.')));
    };
    await paint();
    paintDue = paint;
    return card;
  }

  function dueRow(it: DueItem, repaint: () => Promise<void>): HTMLElement {
    const li = el('li', 'due-item');
    li.dataset.role = 'due-item';
    li.dataset.recordId = it.recordId;
    if (it.canComplete) {
      const tick = button('', 'ghost small due-tick', async () => {
        tick.disabled = true;
        const r = await api.completeDue(it.appId, it.tableId, it.recordId);
        if (!r.ok) {
          tick.disabled = false;
          return void toast(r.error.message, 'bad');
        }
        await repaint();
        toast(__('„{title}“ erledigt', { title: it.label }), 'ok', {
          label: __('Rückgängig'),
          run: async () => {
            const u = await api.undo(r.value.txId);
            if (!u.ok) return void toast(u.error.message, 'bad');
            await repaint();
          },
        });
      }, __('Erledigt: {title}', { title: it.label }));
      tick.dataset.role = 'due-complete';
      tick.append(icon('check'));
      li.append(tick);
    }
    const b = el('button', 'recent');
    b.type = 'button';
    const date = new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${it.day}T12:00:00`));
    b.append(el('span', 'recent-title', it.label), el('span', 'recent-meta', `${date} · ${it.tableName} · ${it.appName}`));
    b.addEventListener('click', () => open({ appId: it.appId, tableId: it.tableId, recordId: it.recordId }));
    li.append(b);
    return li;
  }

  async function noticesCard(): Promise<HTMLElement | null> {
    const unread = (await api.automationNotices()).filter((n) => !n.read);
    if (!unread.length) return null;
    const card = el('section', 'nexus-card');
    card.dataset.card = 'notices';
    const readAll = button(__('Alle gelesen'), 'ghost small', async () => {
      await api.markNoticesRead(unread.map((n) => n.id));
      card.remove();
      await ctx.noticesChanged?.();
    });
    readAll.dataset.role = 'nexus-notices-read';
    cardHead(card, __('Neue Hinweise ({n})', { n: unread.length }), readAll);
    const ul = el('ul', 'recent-list');
    for (const n of unread.slice(0, 6)) {
      const li = el('li');
      const b = el('button', 'recent');
      b.type = 'button';
      b.dataset.role = 'nexus-notice';
      b.append(el('span', 'recent-title', n.message), el('span', 'recent-meta', `${appName.get(n.appId) ?? ''} · ${n.name}${n.label ? ` · „${n.label}“` : ''} · ${relativeTime(n.at)}`));
      b.addEventListener('click', async () => {
        await api.markNoticesRead([n.id]);
        await ctx.noticesChanged?.();
        open({ appId: n.appId, tableId: n.tableId, ...(n.recordId ? { recordId: n.recordId } : {}) });
      });
      li.append(b);
      ul.append(li);
    }
    card.append(ul);
    if (unread.length > 6) card.append(el('p', 'meta', __('und {n} weitere unter „Hinweise“ oben', { n: unread.length - 6 })));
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
    const persisted = ctx.info.server ? true : await (navigator.storage?.persisted?.() ?? Promise.resolve(null)).catch(() => null);
    const touch = matchMedia('(pointer: coarse)').matches;
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    const steps = onboardingSteps({ records: totalRecords, apps: overview.apps.length, lastBackupAt: ctx.lastBackupAt, persisted, touch, standalone });
    if (!onboardingComplete(steps)) page.append(onboardingCard(steps));
  }
  const health = healthSummaryCard(api, ctx.info, ctx.selfTestFailures, ctx.openHealth);

  // Zuletzt bearbeitet
  const recent = el('section', 'nexus-card');
  recent.dataset.card = 'recent';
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
  apps.dataset.card = 'apps';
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
  health.dataset.card = 'health';
  // Persönliche Karten (ADR-0085)
  const cards: Record<NexusCardId, HTMLElement | null> = {
    favorites: await favoritesCard(),
    due: await dueCard(),
    notices: await noticesCard(),
    health,
    recent,
    apps,
  };
  // Zwei Spalten wie in Studio 3.0: breite Karten (Fällig, Apps) links, schmale rechts – je Spalte in der gewählten Reihenfolge
  const WIDE: ReadonlySet<NexusCardId> = new Set(['due', 'apps']);
  const cols = el('div', 'nexus-cols');
  const left = el('div', 'nexus-main');
  const right = el('div', 'nexus-side');
  for (const id of settings.cards.order) {
    const c = cards[id];
    if (!c || settings.cards.hidden.includes(id)) continue;
    (WIDE.has(id) ? left : right).append(c);
  }
  cols.append(left, right);
  page.append(cols);
  root.replaceChildren(page);
  search.focus({ preventScroll: true });
}
