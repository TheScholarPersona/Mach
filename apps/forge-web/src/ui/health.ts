/**
 * Systemzustand (Stufe E4): Bewertung kommt aus dem Kern (assessHealth); hier Browser-Fakten sammeln und zeigen.
 * Status immer mit Symbol UND Text (nicht nur Farbe).
 */
import type { BrowserFacts, HealthItem } from '@forge/app-service';
import type { ForgeApi, InitInfo } from '../worker/protocol.ts';
import { OPEN_RECORD_EVENT } from './markdown.ts';
import { button, el, toast } from './dom.ts';
import { runBackup } from './backup.ts';
import { __ } from './i18n.ts';
import { offlineState } from './offline.ts';
import { pageHead } from './motif.ts';
import { serverStatus } from './server.ts';

export const STATUS_TEXT: Record<HealthItem['status'], { icon: string; label: string }> = {
  ok: { icon: '✓', label: __('In Ordnung') },
  warn: { icon: '!', label: __('Hinweis') },
  bad: { icon: '✗', label: __('Handlung nötig') },
  info: { icon: 'i', label: __('Info') },
};

export async function browserFacts(info: InitInfo, selfTestFailures: string[]): Promise<BrowserFacts> {
  // Anwendungsserver (ADR-0113): Speicher dieses Browsers spielt keine Rolle
  if (info.server) return { opfs: true, persisted: null, usage: null, quota: null, selfTestFailures, server: { autoBackup: (await serverStatus()).autoBackup ?? { lastAt: null, error: null } } };
  let persisted: boolean | null = null;
  let usage: number | null = null;
  let quota: number | null = null;
  try {
    if (navigator.storage?.persisted) persisted = await navigator.storage.persisted();
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      usage = e.usage ?? null;
      quota = e.quota ?? null;
    }
  } catch {
    /* nicht verfügbar */
  }
  return { opfs: info.persistent, persisted, usage, quota, selfTestFailures, offline: await offlineState() };
}

export interface HealthNav {
  openStudio(appId: string): void;
  openSettings(): void;
}

/** Ganze Seite „Systemzustand“. */
export async function renderHealthPage(root: HTMLElement, api: ForgeApi, info: InitInfo, selfTestFailures: string[], nav: HealthNav): Promise<void> {
  const page = el('div', 'health');
  const head = pageHead('health-head');
  head.append(el('p', 'eyebrow', __('System')), el('h1', 'page-title', __('Systemzustand')));
  const summary = el('p', 'health-summary');
  summary.setAttribute('role', 'status');
  head.append(summary);
  const list = el('ul', 'health-list');
  const refresh = button(__('Erneut prüfen'), 'ghost', () => void load());
  head.append(refresh);
  page.append(head, list, brokenLinksSection(api));
  root.replaceChildren(page);

  const act = async (i: HealthItem) => {
    switch (i.action) {
      case 'backup': {
        await runBackup(api);
        break;
      }
      case 'persist': {
        const ok = await navigator.storage?.persist?.();
        toast(ok ? __('Dauerhafter Speicher gewährt') : __('Nicht gewährt – auf iPhone/iPad: Teilen → „Zum Home-Bildschirm“'), ok ? 'ok' : 'bad');
        break;
      }
      case 'reindex':
        toast(__('Suchindex für {n} Tabellen neu aufgebaut', { n: await api.rebuildSearch() }));
        break;
      case 'gc': {
        const r = await api.collectGarbage();
        toast(r.ok ? __('{n} ungenutzte Dateien entfernt ({mb} MB)', { n: r.value.files, mb: (r.value.bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 }) }) : r.error.message, r.ok ? 'ok' : 'bad');
        break;
      }
      case 'open_studio':
        if (i.target) nav.openStudio(i.target);
        return;
      case 'restore_hint':
        nav.openSettings();
        return;
    }
    await load();
  };
  const ACTION_LABEL: Record<string, string> = { backup: __('Backup jetzt erstellen'), persist: __('Speicher schützen'), reindex: __('Suchindex neu aufbauen'), gc: __('Ungenutzte Dateien entfernen'), open_studio: __('Im Studio öffnen'), restore_hint: __('Zu „Daten & Sicherung“') };

  const load = async () => {
    refresh.disabled = true;
    const h = await api.systemHealth(await browserFacts(info, selfTestFailures));
    refresh.disabled = false;
    const n = h.items.filter((i) => i.status === 'warn' || i.status === 'bad').length;
    summary.className = `health-summary s-${h.overall}`;
    summary.replaceChildren(el('span', `health-icon s-${h.overall}`, STATUS_TEXT[h.overall].icon), document.createTextNode(h.overall === 'ok' ? __(' Alles in Ordnung.') : n === 1 ? __(' 1 Punkt braucht Aufmerksamkeit.') : __(' {n} Punkte brauchen Aufmerksamkeit.', { n })));
    list.replaceChildren(
      ...h.items.map((i) => {
        const li = el('li', `health-item s-${i.status}`);
        li.dataset.healthId = i.id;
        const badge = el('span', `health-icon s-${i.status}`, STATUS_TEXT[i.status].icon);
        badge.setAttribute('aria-hidden', 'true');
        const text = el('div', 'health-text');
        const title = el('div', 'health-title');
        title.append(el('strong', undefined, i.title), el('span', `health-label s-${i.status}`, STATUS_TEXT[i.status].label));
        text.append(title, el('p', undefined, i.detail));
        li.append(badge, text);
        if (i.action) li.append(button(ACTION_LABEL[i.action] ?? __('Beheben'), i.status === 'bad' ? 'primary small' : 'ghost small', () => act(i)));
        return li;
      }),
    );
    page.dataset.overall = h.overall;
  };
  await load();
}

type Health = Awaited<ReturnType<ForgeApi['systemHealth']>>;
/** Letzter Stand für die Startseite; die Prüfung kostet bei großen Datenbanken rund eine halbe Sekunde. */
let lastHealth: Health | null = null;

/** Kurzfassung für Nexus: sofort da mit dem letzten Stand, geprüft wird danach (ADR-0107). */
export function healthSummaryCard(api: ForgeApi, info: InitInfo, selfTestFailures: string[], open: () => void): HTMLElement {
  const card = el('section', 'nexus-card health-card');
  card.dataset.role = 'health-summary';
  const title = el('h2');
  const text = el('p', 'meta', __('Prüfe …'));
  const show = (h: Health) => {
    card.className = `nexus-card health-card s-${h.overall}`;
    title.replaceChildren(el('span', `health-icon s-${h.overall}`, STATUS_TEXT[h.overall].icon), document.createTextNode(__(' Systemzustand')));
    text.textContent = h.overall === 'ok' ? __('Alles in Ordnung.') : h.items.filter((i) => i.status === 'warn' || i.status === 'bad').map((i) => i.title).join(' · ');
  };
  title.append(document.createTextNode(__(' Systemzustand').trim()));
  if (lastHealth) show(lastHealth);
  card.append(title, text, button(__('Details'), 'ghost small', open));
  setTimeout(async () => {
    if (!card.isConnected) return; // schon weitergeklickt
    lastHealth = await api.systemHealth(await browserFacts(info, selfTestFailures));
    show(lastHealth);
  }, 250);
  return card;
}

/** Ungültige Verweise im Markdown (ADR-0094): auf Knopfdruck prüfen, Treffer mit „Öffnen“. */
function brokenLinksSection(api: ForgeApi): HTMLElement {
  const box = el('section', 'health-links');
  box.dataset.role = 'broken-links';
  const out = el('div');
  const check = button(__('Verweise prüfen'), 'ghost', async () => {
    check.disabled = true;
    out.replaceChildren(el('p', 'meta', __('Prüfe …')));
    const r = await api.wikiBrokenLinks();
    check.disabled = false;
    if (!r.links.length) return void out.replaceChildren(el('p', 'meta', __('Keine ungültigen Verweise ({n} Einträge geprüft).', { n: r.scanned })));
    const ul = el('ul', 'broken-links');
    for (const l of r.links) {
      const li = el('li');
      li.dataset.recordId = l.recordId;
      const open = button(__('Öffnen'), 'ghost small', () => document.dispatchEvent(new CustomEvent(OPEN_RECORD_EVENT, { detail: { appId: l.appId, tableId: l.tableId, recordId: l.recordId } })));
      li.append(el('span', undefined, `[[${l.target}]]`), el('span', 'meta', ` ${__('in')} „${l.label || __('(ohne Titel)')}“ · ${l.appName} › ${l.tableName}`), open);
      ul.append(li);
    }
    out.replaceChildren(el('p', undefined, r.links.length === 1 ? __('1 Verweis zeigt auf ein Ziel, das es nicht gibt.') : __('{n} Verweise zeigen auf Ziele, die es nicht gibt.', { n: r.links.length })), ul, ...(r.truncated ? [el('p', 'meta', __('Nicht alles geprüft – sehr viele Einträge oder Treffer.'))] : []));
  });
  check.dataset.role = 'broken-links-check';
  box.append(el('h2', undefined, __('Verweise im Markdown')), el('p', 'meta', __('Findet [[…]]-Verweise in Markdown-Feldern aller Apps, deren Ziel fehlt – z. B. nach Umbenennen oder Löschen.')), check, out);
  return box;
}
