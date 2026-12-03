/**
 * Zeitstrahl (Stufe G2, ADR-0031): was wann angelegt, geändert, gelöscht oder veröffentlicht wurde – über alle Apps.
 * Dazu der Verlauf eines Eintrags mit Werten vorher/nachher. Alles aus dem Journal, nur lesend.
 */
import type { RecordHistory, TimelineItem } from '@forge/app-service';
import { groupTimeline, type MergedEntry } from '@forge/view-model';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el } from './dom.ts';
import type { NexusTarget } from './nexus.ts';

type Kind = TimelineItem['kind'];
const VERB: Record<Kind, string> = {
  'record.insert': 'Angelegt',
  'record.update': 'Geändert',
  'record.delete': 'In den Papierkorb',
  'record.restore': 'Wiederhergestellt',
  'record.purge': 'Endgültig gelöscht',
  'definition.publish': 'Veröffentlicht',
};
const ICON: Record<Kind, string> = { 'record.insert': '+', 'record.update': '✎', 'record.delete': '🗑', 'record.restore': '↺', 'record.purge': '✕', 'definition.publish': '⇪' };

const FILTERS: { label: string; kinds?: Kind[] }[] = [
  { label: 'Alle Änderungen' },
  { label: 'Angelegt', kinds: ['record.insert'] },
  { label: 'Geändert', kinds: ['record.update'] },
  { label: 'Gelöscht und wiederhergestellt', kinds: ['record.delete', 'record.restore', 'record.purge'] },
  { label: 'Veröffentlichungen', kinds: ['definition.publish'] },
];

const time = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });

export async function renderTimelinePage(root: HTMLElement, api: ForgeApi, open: (t: NexusTarget) => void, openStudio: (appId: string) => void): Promise<void> {
  const page = el('div', 'timeline-page');
  const head = el('header', 'timeline-head');
  head.append(el('p', 'eyebrow', 'Arbeitsbereich · Journal'), el('h1', 'page-title', 'Zeitstrahl'), el('p', 'muted', 'Was wann angelegt, geändert oder gelöscht wurde – aus dem Journal, über alle Apps.'));
  const filters = el('div', 'timeline-filters');
  const appSel = el('select');
  appSel.setAttribute('aria-label', 'App');
  appSel.dataset.role = 'timeline-app';
  const all = el('option', undefined, 'Alle Apps');
  all.value = '';
  appSel.append(all);
  for (const a of await api.listApps()) {
    const o = el('option', undefined, a.name);
    o.value = a.id;
    appSel.append(o);
  }
  const kindSel = el('select');
  kindSel.setAttribute('aria-label', 'Art der Änderung');
  kindSel.dataset.role = 'timeline-kind';
  FILTERS.forEach((f, i) => {
    const o = el('option', undefined, f.label);
    o.value = String(i);
    kindSel.append(o);
  });
  filters.append(appSel, kindSel);
  head.append(filters);
  const list = el('div', 'timeline');
  list.setAttribute('aria-live', 'polite');
  const more = button('Ältere anzeigen', 'ghost', () => void load(false));
  more.dataset.role = 'timeline-more';
  page.append(head, list, more);
  root.replaceChildren(page);

  let items: TimelineItem[] = [];
  let next: number | null = null;
  let seq = 0;

  async function load(reset: boolean) {
    const my = ++seq;
    if (reset) {
      items = [];
      next = null;
    }
    const f = FILTERS[Number(kindSel.value)]!;
    const r = await api.timeline({ ...(appSel.value ? { appId: appSel.value } : {}), ...(f.kinds ? { kinds: f.kinds } : {}), ...(!reset && next !== null ? { before: next } : {}), limit: 80 });
    if (my !== seq) return;
    items = reset ? r.items : [...items, ...r.items];
    next = r.next;
    draw();
  }

  function draw() {
    more.hidden = next === null;
    if (!items.length) return void list.replaceChildren(el('p', 'empty', 'Keine Einträge für diese Auswahl.'));
    const days = groupTimeline(items, Date.now(), new Date().getTimezoneOffset());
    list.replaceChildren(
      ...days.map((d) => {
        const sec = el('section', 'timeline-day');
        sec.dataset.day = d.key;
        sec.append(el('h2', 'timeline-date', d.label));
        const ul = el('ul', 'timeline-list');
        for (const e of d.entries) ul.append(entry(e));
        sec.append(ul);
        return sec;
      }),
    );
  }

  function entry(e: MergedEntry<TimelineItem>): HTMLElement {
    const li = el('li', `timeline-item k-${e.kind.split('.')[1]}`);
    li.dataset.kind = e.kind;
    const icon = el('span', 'timeline-icon', ICON[e.kind]);
    icon.setAttribute('aria-hidden', 'true');
    const body = el('div', 'timeline-body');
    const line = el('div', 'timeline-line');
    const verb = el('span', 'timeline-verb', e.kind === 'definition.publish' ? `${VERB[e.kind]} – Revision ${e.revision ?? '?'}` : e.count > 1 ? `${VERB[e.kind]} (${e.count}×)` : VERB[e.kind]);
    line.append(verb, ' ');
    if (e.kind === 'definition.publish') {
      line.append(button(e.appName, 'link-button', () => openStudio(e.appId)));
    } else if (e.recordId && e.tableId) {
      const t = e.title ?? '(ohne Namen)';
      if (e.state === 'alive') line.append(button(t, 'link-button', () => open({ appId: e.appId, tableId: e.tableId!, recordId: e.recordId! })));
      else line.append(el('span', 'timeline-title', `${t} ${e.state === 'trash' ? '(im Papierkorb)' : '(endgültig gelöscht)'}`));
    }
    const meta = el('div', 'meta', [e.kind === 'definition.publish' ? null : e.appName, e.tableName, e.count > 1 ? `${time(e.firstAt)}–${time(e.at)}` : time(e.at)].filter(Boolean).join(' · '));
    body.append(line, meta);
    if (e.kind === 'record.update' && e.fields.length) body.append(el('div', 'timeline-fields', e.fields.map((f) => f.label).join(', ')));
    li.append(icon, body);
    return li;
  }

  appSel.addEventListener('change', () => void load(true));
  kindSel.addEventListener('change', () => void load(true));
  await load(true);
}

/** Verlauf eines Eintrags: jede Änderung mit Feld, vorher, nachher. */
export async function openRecordHistory(api: ForgeApi, appId: string, tableId: string, recordId: string): Promise<void> {
  const h: RecordHistory = await api.recordHistory(appId, tableId, recordId);
  const d = el('dialog', 'sheet history');
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  const box = el('div', 'form');
  box.append(el('h2', undefined, `Verlauf · ${h.title}`));
  if (h.state === 'trash') box.append(el('p', 'meta', 'Dieser Eintrag liegt im Papierkorb.'));
  const ul = el('ol', 'history-list');
  for (const e of h.entries) {
    const li = el('li', 'history-entry');
    li.dataset.kind = e.kind;
    const when = new Date(e.at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
    li.append(el('div', 'history-head', `${VERB[e.kind]} · ${when}${e.actor && e.actor !== 'user:local' ? ` · ${e.actor}` : ''}`));
    if (e.changes.length) {
      const table = el('table', 'history-changes');
      const thead = el('thead');
      const hr = el('tr');
      hr.append(el('th', undefined, 'Feld'), ...(e.kind === 'record.update' ? [el('th', undefined, 'vorher')] : []), el('th', undefined, e.kind === 'record.update' ? 'nachher' : 'Wert'));
      thead.append(hr);
      const tb = el('tbody');
      for (const c of e.changes) {
        const tr = el('tr');
        tr.append(el('th', undefined, c.label));
        if (e.kind === 'record.update') tr.append(el('td', 'before', c.before || '—'));
        tr.append(el('td', 'after', c.after || '—'));
        tb.append(tr);
      }
      table.append(thead, tb);
      li.append(table);
    }
    ul.append(li);
  }
  if (!h.entries.length) box.append(el('p', 'muted', 'Kein Verlauf vorhanden.'));
  box.append(ul);
  const actions = el('div', 'form-actions');
  actions.append(el('span', 'spacer'), button('Schließen', 'primary', () => d.close()));
  box.append(actions);
  d.append(box);
  d.showModal();
}
