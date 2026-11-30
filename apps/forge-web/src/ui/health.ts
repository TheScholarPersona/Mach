/**
 * Systemzustand (Stufe E4): Bewertung kommt aus dem Kern (assessHealth); hier Browser-Fakten sammeln und zeigen.
 * Status immer mit Symbol UND Text (nicht nur Farbe).
 */
import type { BrowserFacts, HealthItem } from '@forge/app-service';
import type { ForgeApi, InitInfo } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { deliver } from './files.ts';

export const STATUS_TEXT: Record<HealthItem['status'], { icon: string; label: string }> = {
  ok: { icon: '✓', label: 'In Ordnung' },
  warn: { icon: '!', label: 'Hinweis' },
  bad: { icon: '✗', label: 'Handlung nötig' },
  info: { icon: 'i', label: 'Info' },
};

export async function browserFacts(info: InitInfo, selfTestFailures: string[]): Promise<BrowserFacts> {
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
  return { opfs: info.persistent, persisted, usage, quota, selfTestFailures };
}

export interface HealthNav {
  openStudio(appId: string): void;
  openSettings(): void;
}

/** Ganze Seite „Systemzustand“. */
export async function renderHealthPage(root: HTMLElement, api: ForgeApi, info: InitInfo, selfTestFailures: string[], nav: HealthNav): Promise<void> {
  const page = el('div', 'health');
  const head = el('header', 'health-head');
  head.append(el('h1', 'page-title', 'Systemzustand'));
  const summary = el('p', 'health-summary');
  summary.setAttribute('role', 'status');
  head.append(summary);
  const list = el('ul', 'health-list');
  const refresh = button('Erneut prüfen', 'ghost', () => void load());
  head.append(refresh);
  page.append(head, list);
  root.replaceChildren(page);

  const act = async (i: HealthItem) => {
    switch (i.action) {
      case 'backup': {
        const f = await api.createBackup();
        const r = await deliver(f);
        toast(r === 'cancelled' ? 'Backup erstellt, aber nicht gespeichert' : `Backup gesichert: ${f.fileName}`, r === 'cancelled' ? 'bad' : 'ok');
        break;
      }
      case 'persist': {
        const ok = await navigator.storage?.persist?.();
        toast(ok ? 'Dauerhafter Speicher gewährt' : 'Nicht gewährt – auf iPhone/iPad: Teilen → „Zum Home-Bildschirm“', ok ? 'ok' : 'bad');
        break;
      }
      case 'reindex':
        toast(`Suchindex für ${await api.rebuildSearch()} Tabellen neu aufgebaut`);
        break;
      case 'gc': {
        const r = await api.collectGarbage();
        toast(r.ok ? `${r.value.files} ungenutzte Dateien entfernt (${(r.value.bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB)` : r.error.message, r.ok ? 'ok' : 'bad');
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
  const ACTION_LABEL: Record<string, string> = { backup: 'Backup jetzt erstellen', persist: 'Speicher schützen', reindex: 'Suchindex neu aufbauen', gc: 'Ungenutzte Dateien entfernen', open_studio: 'Im Studio öffnen', restore_hint: 'Zu „Daten & Sicherung“' };

  const load = async () => {
    refresh.disabled = true;
    const h = await api.systemHealth(await browserFacts(info, selfTestFailures));
    refresh.disabled = false;
    const n = h.items.filter((i) => i.status === 'warn' || i.status === 'bad').length;
    summary.className = `health-summary s-${h.overall}`;
    summary.replaceChildren(el('span', `health-icon s-${h.overall}`, STATUS_TEXT[h.overall].icon), document.createTextNode(h.overall === 'ok' ? ' Alles in Ordnung.' : ` ${n} ${n === 1 ? 'Punkt braucht' : 'Punkte brauchen'} Aufmerksamkeit.`));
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
        if (i.action) li.append(button(ACTION_LABEL[i.action] ?? 'Beheben', i.status === 'bad' ? 'primary small' : 'ghost small', () => act(i)));
        return li;
      }),
    );
    page.dataset.overall = h.overall;
  };
  await load();
}

/** Kurzfassung für Nexus. */
export async function healthSummaryCard(api: ForgeApi, info: InitInfo, selfTestFailures: string[], open: () => void): Promise<HTMLElement> {
  const h = await api.systemHealth(await browserFacts(info, selfTestFailures));
  const n = h.items.filter((i) => i.status === 'warn' || i.status === 'bad');
  const card = el('section', `nexus-card health-card s-${h.overall}`);
  card.dataset.role = 'health-summary';
  const title = el('h2');
  title.append(el('span', `health-icon s-${h.overall}`, STATUS_TEXT[h.overall].icon), document.createTextNode(' Systemzustand'));
  card.append(title, el('p', 'meta', h.overall === 'ok' ? 'Alles in Ordnung.' : n.map((i) => i.title).join(' · ')));
  card.append(button('Details', 'ghost small', open));
  return card;
}
