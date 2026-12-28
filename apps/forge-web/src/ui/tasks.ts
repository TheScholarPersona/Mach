/**
 * Aufgaben zentral (ADR-0088): alle offenen Einträge der Aufgabenquellen aus allen Apps an einem Ort –
 * überfällig, heute, diese Woche, später, ohne Datum. Abhaken mit Rückgängig, „+ Aufgabe“ mit Datum, Filter nach App.
 * Texte nur über textContent.
 */
import type { TaskBucket, TaskItem, TaskOverview } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { __ } from './i18n.ts';
import { icon } from './icons.ts';
import type { NexusTarget } from './nexus.ts';
import { openNexusCustomize } from './nexus-customize.ts';
import { pageHead } from './motif.ts';

const LOCALE = 'de-DE';
const APP_KEY = 'cuong-os.tasks.app';

function loadApp(): string {
  try {
    return localStorage.getItem(APP_KEY) ?? '';
  } catch {
    return '';
  }
}
function saveApp(v: string): void {
  try {
    localStorage.setItem(APP_KEY, v);
  } catch {
    /* privater Modus: Filter gilt nur bis zum Neuladen */
  }
}

export async function renderTasksPage(root: HTMLElement, api: ForgeApi, open: (t: NexusTarget) => void): Promise<void> {
  const page = el('div', 'timeline-page tasks-page');
  page.dataset.role = 'tasks-page';
  const head = pageHead('timeline-head');
  head.append(
    el('p', 'eyebrow', __('Arbeitsbereich · Aufgaben')),
    el('h1', 'page-title', __('Aufgaben')),
    el('p', 'muted', __('Alle offenen Einträge der Aufgabenquellen aus allen Apps – mit und ohne Datum.')),
  );
  const tools = el('div', 'timeline-filters');
  const body = el('div', 'tasks-body');
  page.append(head, tools, body);
  root.replaceChildren(page);

  const GROUPS: [TaskBucket, string][] = [
    ['overdue', __('Überfällig')],
    ['today', __('Heute')],
    ['week', __('Nächste 7 Tage')],
    ['later', __('Später')],
    ['none', __('Ohne Datum')],
  ];

  let overview: TaskOverview;
  const sourceKey = (appId: string, tableId: string) => `${appId}:${tableId}`;

  const paint = async (): Promise<void> => {
    overview = await api.tasks();
    tools.replaceChildren();
    body.replaceChildren();
    const chooseSources = button(__('Aufgabenquellen wählen'), 'ghost small', async () => openNexusCustomize(api, await api.nexusSettings(), paint));
    chooseSources.dataset.role = 'tasks-sources';
    if (!overview.sources.length) {
      body.append(el('p', 'meta', __('Noch keine Aufgabenquellen. Wählen Sie Tabellen mit Fälligkeitsdatum – etwa Aufgaben oder Erinnerungen –, dann erscheinen ihre offenen Einträge hier und unter „Fällig“ auf der Startseite.')), chooseSources);
      return;
    }

    // Neue Aufgabe
    const quick = overview.sources.filter((s) => s.quick);
    if (quick.length) {
      const form = el('form', 'tasks-add');
      form.noValidate = true;
      const title = el('input');
      title.type = 'text';
      title.placeholder = __('Neue Aufgabe …');
      title.setAttribute('aria-label', __('Titel der neuen Aufgabe'));
      title.dataset.role = 'task-title';
      const src = el('select');
      src.setAttribute('aria-label', __('Tabelle'));
      src.dataset.role = 'task-source';
      for (const s of quick) {
        const o = el('option', undefined, quick.length > 1 ? `${s.tableName} · ${s.appName}` : s.tableName);
        o.value = sourceKey(s.appId, s.tableId);
        src.append(o);
      }
      if (quick.length === 1) src.hidden = true;
      const date = el('input');
      date.type = 'date';
      date.setAttribute('aria-label', __('Fällig am (optional)'));
      date.dataset.role = 'task-date';
      const add = el('button', 'primary small');
      add.type = 'submit';
      add.dataset.role = 'task-add';
      add.append(icon('plus'), el('span', undefined, __('Aufgabe')));
      form.append(title, src, date, add);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const s = quick.find((x) => sourceKey(x.appId, x.tableId) === src.value)!;
        add.disabled = true;
        const r = await api.addTask(s.appId, s.tableId, title.value, date.value || null);
        add.disabled = false;
        if (!r.ok) return void toast(r.error.message, 'bad');
        const label = title.value.trim();
        await paint();
        (body.parentElement?.querySelector('[data-role="task-title"]') as HTMLInputElement | null)?.focus();
        toast(__('„{title}“ angelegt', { title: label }), 'ok', {
          label: __('Rückgängig'),
          run: async () => {
            const u = await api.undo(r.value.txId);
            if (!u.ok) return void toast(u.error.message, 'bad');
            await paint();
          },
        });
      });
      tools.append(form);
    }

    // Filter nach App
    const apps = [...new Map(overview.sources.map((s) => [s.appId, s.appName])).entries()];
    let appFilter = loadApp();
    if (!apps.some(([id]) => id === appFilter)) appFilter = '';
    if (apps.length > 1) {
      const sel = el('select');
      sel.setAttribute('aria-label', __('App'));
      sel.dataset.role = 'tasks-app';
      const all = el('option', undefined, __('Alle Apps'));
      all.value = '';
      sel.append(all);
      for (const [id, name] of apps) {
        const o = el('option', undefined, name);
        o.value = id;
        o.selected = id === appFilter;
        sel.append(o);
      }
      sel.addEventListener('change', () => {
        saveApp(sel.value);
        void paint();
      });
      tools.append(sel);
    }
    tools.append(chooseSources);

    const items = overview.items.filter((i) => !appFilter || i.appId === appFilter);
    if (!items.length) {
      body.append(el('p', 'meta', __('Keine offenen Aufgaben – alles erledigt.')));
      return;
    }
    for (const [bucket, label] of GROUPS) {
      const list = items.filter((i) => i.bucket === bucket);
      if (!list.length) continue;
      const sec = el('section', `due-group due-${bucket === 'week' ? 'soon' : bucket} tasks-group`);
      sec.dataset.bucket = bucket;
      sec.append(el('h2', undefined, `${label} (${list.length})`));
      const ul = el('ul', 'due-list');
      for (const it of list) ul.append(row(it));
      sec.append(ul);
      body.append(sec);
    }
    if (overview.truncated) body.append(el('p', 'meta', __('Es gibt weitere offene Einträge – nur die ersten werden gezeigt.')));
  };

  const dayText = (day: string): string => {
    const d = new Date(`${day}T12:00:00`);
    const sameYear = day.slice(0, 4) === overview.today.slice(0, 4);
    return new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: '2-digit', month: '2-digit', ...(sameYear ? {} : { year: 'numeric' }) }).format(d);
  };

  function row(it: TaskItem): HTMLElement {
    const li = el('li', 'due-item');
    li.dataset.role = 'task-item';
    li.dataset.recordId = it.recordId;
    if (it.canComplete) {
      const tick = button('', 'ghost small due-tick', async () => {
        tick.disabled = true;
        const r = await api.completeDue(it.appId, it.tableId, it.recordId);
        if (!r.ok) {
          tick.disabled = false;
          return void toast(r.error.message, 'bad');
        }
        await paint();
        toast(__('„{title}“ erledigt', { title: it.label }), 'ok', {
          label: __('Rückgängig'),
          run: async () => {
            const u = await api.undo(r.value.txId);
            if (!u.ok) return void toast(u.error.message, 'bad');
            await paint();
          },
        });
      }, __('Erledigt: {title}', { title: it.label }));
      tick.dataset.role = 'task-complete';
      tick.append(icon('check'));
      li.append(tick);
    }
    const b = el('button', 'recent');
    b.type = 'button';
    const meta = [it.day ? dayText(it.day) : null, it.tableName, it.appName].filter(Boolean).join(' · ');
    b.append(el('span', 'recent-title', it.label), el('span', 'recent-meta', meta));
    b.addEventListener('click', () => open({ appId: it.appId, tableId: it.tableId, recordId: it.recordId }));
    li.append(b);
    return li;
  }

  await paint();
}
