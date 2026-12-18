/**
 * Planung (ADR-0096): Tag und Woche über Aufgaben- und Kalenderquellen. Fokus des Tages (höchstens drei), Termine,
 * Aufgaben je Tag, Überfälliges und Einträge ohne Datum zum Einplanen; Abhaken und Verschieben mit Rückgängig.
 * Texte nur über textContent.
 */
import type { CalendarEvent, PlanDay, PlanFocusItem, PlanOverview, TaskItem } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { __ } from './i18n.ts';
import { icon } from './icons.ts';
import type { NexusTarget } from './nexus.ts';
import { openNexusCustomize } from './nexus-customize.ts';

const LOCALE = 'de-DE';
const MODE_KEY = 'cuong-os.planning.mode';
const FOCUS_MAX = 3;

type Mode = 'day' | 'week';
/** Gewählte Ansicht und Tag bleiben bis zum Neuladen erhalten. */
let shown: { mode: Mode; day: string } | null = null;

function loadMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === 'week' ? 'week' : 'day';
  } catch {
    return 'day';
  }
}
function saveMode(m: Mode): void {
  try {
    localStorage.setItem(MODE_KEY, m);
  } catch {
    /* privater Modus */
  }
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function shift(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + n));
  return dt.toISOString().slice(0, 10);
}
function monday(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return shift(day, -((new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay() + 6) % 7));
}
const fmt = (day: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE, o).format(new Date(`${day}T12:00:00`));

export async function renderPlanningPage(root: HTMLElement, api: ForgeApi, open: (t: NexusTarget) => void): Promise<void> {
  const page = el('div', 'timeline-page planning-page');
  page.dataset.role = 'planning-page';
  const head = el('header', 'timeline-head');
  head.append(
    el('p', 'eyebrow', __('Arbeitsbereich · Planung')),
    el('h1', 'page-title', __('Planung')),
    el('p', 'muted', __('Tag und Woche aus allen Apps: Fokus, Termine und Aufgaben – einplanen, verschieben, abhaken.')),
  );
  const tools = el('div', 'timeline-filters plan-tools');
  const body = el('div', 'plan-body');
  page.append(head, tools, body);
  root.replaceChildren(page);
  if (!shown) shown = { mode: loadMode(), day: localToday() };

  let o: PlanOverview;

  const withUndo = async (message: string, txId: string): Promise<void> => {
    await paint();
    toast(message, 'ok', {
      label: __('Rückgängig'),
      run: async () => {
        const u = await api.undo(txId);
        if (!u.ok) return void toast(u.error.message, 'bad');
        await paint();
      },
    });
  };

  const move = async (it: TaskItem, day: string | null): Promise<void> => {
    const r = await api.rescheduleTask(it.appId, it.tableId, it.recordId, day);
    if (!r.ok) return void toast(r.error.message, 'bad');
    await withUndo(day ? __('„{title}“ auf {day} verschoben', { title: it.label, day: fmt(day, { weekday: 'short', day: '2-digit', month: '2-digit' }) }) : __('„{title}“ ohne Datum', { title: it.label }), r.value.txId);
  };

  const complete = async (x: { appId: string; tableId: string; recordId: string; label: string }): Promise<void> => {
    const r = await api.completeDue(x.appId, x.tableId, x.recordId);
    if (!r.ok) return void toast(r.error.message, 'bad');
    await withUndo(__('„{title}“ erledigt', { title: x.label }), r.value.txId);
  };

  const focusOf = (day: string): PlanFocusItem[] => o.days.find((d) => d.day === day)?.focus ?? [];
  const inFocus = (day: string, it: { appId: string; tableId: string; recordId: string }) => focusOf(day).some((f) => f.appId === it.appId && f.tableId === it.tableId && f.recordId === it.recordId);
  const setFocus = async (day: string, refs: { appId: string; tableId: string; recordId: string }[]): Promise<void> => {
    const r = await api.setPlanFocus(day, refs.map(({ appId, tableId, recordId }) => ({ appId, tableId, recordId })));
    if (!r.ok) return void toast(r.error.message, 'bad');
    await paint();
  };
  const toggleFocus = async (day: string, it: TaskItem): Promise<void> => {
    const cur = focusOf(day);
    if (inFocus(day, it)) return setFocus(day, cur.filter((f) => !(f.appId === it.appId && f.tableId === it.tableId && f.recordId === it.recordId)));
    if (cur.length >= FOCUS_MAX) return void toast(__('Höchstens drei Einträge im Fokus – erst einen entfernen'), 'bad');
    await setFocus(day, [...cur, it]);
  };

  const openBtn = (label: string, meta: string, t: NexusTarget): HTMLButtonElement => {
    const b = el('button', 'recent');
    b.type = 'button';
    b.append(el('span', 'recent-title', label), el('span', 'recent-meta', meta));
    b.addEventListener('click', () => open(t));
    return b;
  };

  /** Eine Aufgabe mit Abhaken, Fokus (nur Tagesansicht), „Morgen“ und Verschieben auf ein Datum. */
  function taskRow(it: TaskItem, day: string | null, opts: { focus?: boolean; tomorrow?: boolean; planHere?: string } = {}): HTMLElement {
    const li = el('li', 'due-item plan-item');
    li.dataset.role = 'plan-task';
    li.dataset.recordId = it.recordId;
    if (it.canComplete) {
      const tick = button('', 'ghost small due-tick', () => complete(it), __('Erledigt: {title}', { title: it.label }));
      tick.dataset.role = 'plan-complete';
      tick.append(icon('check'));
      li.append(tick);
    }
    const meta = [it.day && it.day !== day ? fmt(it.day, { weekday: 'short', day: '2-digit', month: '2-digit' }) : null, it.tableName, it.appName].filter(Boolean).join(' · ');
    li.append(openBtn(it.label, meta, { appId: it.appId, tableId: it.tableId, recordId: it.recordId }));
    const acts = el('div', 'plan-acts');
    if (opts.focus && day) {
      const on = inFocus(day, it);
      const star = button('', `ghost small plan-star${on ? ' on' : ''}`, () => toggleFocus(day, it), on ? __('Aus dem Fokus: {title}', { title: it.label }) : __('In den Fokus: {title}', { title: it.label }));
      star.dataset.role = 'plan-focus-toggle';
      star.setAttribute('aria-pressed', String(on));
      star.append(icon('star'));
      acts.append(star);
    }
    if (opts.planHere) {
      const here = button(opts.planHere === o.today ? __('Heute') : fmt(opts.planHere, { weekday: 'short' }), 'ghost small', () => move(it, opts.planHere!), __('„{title}“ auf {day} einplanen', { title: it.label, day: fmt(opts.planHere, { weekday: 'long', day: '2-digit', month: '2-digit' }) }));
      here.dataset.role = 'plan-here';
      acts.append(here);
    }
    if (opts.tomorrow && day) {
      const tm = button(__('Morgen'), 'ghost small', () => move(it, shift(day, 1)), __('„{title}“ auf den nächsten Tag', { title: it.label }));
      tm.dataset.role = 'plan-tomorrow';
      acts.append(tm);
    }
    const date = el('input');
    date.type = 'date';
    date.className = 'plan-date';
    date.value = it.day ?? '';
    date.dataset.role = 'plan-move';
    date.setAttribute('aria-label', __('Verschieben: {title}', { title: it.label }));
    date.addEventListener('change', () => void move(it, date.value || null));
    acts.append(date);
    li.append(acts);
    return li;
  }

  function eventRow(e: CalendarEvent): HTMLElement {
    const li = el('li', 'due-item plan-item plan-event');
    li.dataset.role = 'plan-event';
    li.append(el('span', 'plan-time', e.time ?? (e.start !== e.end ? __('mehrtägig') : __('ganztägig'))));
    li.append(openBtn(e.label, [e.tableName, e.appName].join(' · '), { appId: e.appId, tableId: e.tableId, recordId: e.recordId }));
    return li;
  }

  function focusRow(f: PlanFocusItem, day: string): HTMLElement {
    const li = el('li', `due-item plan-item plan-focus-item${f.done ? ' done' : ''}`);
    li.dataset.role = 'plan-focus-item';
    li.dataset.recordId = f.recordId;
    if (f.canComplete && !f.done) {
      const tick = button('', 'ghost small due-tick', () => complete(f), __('Erledigt: {title}', { title: f.label }));
      tick.dataset.role = 'plan-complete';
      tick.append(icon('check'));
      li.append(tick);
    } else if (f.done) li.append(el('span', 'plan-done-mark', '✓'));
    li.append(openBtn(f.label, [f.done ? __('erledigt') : null, f.tableName, f.appName].filter(Boolean).join(' · '), { appId: f.appId, tableId: f.tableId, recordId: f.recordId }));
    const rm = button('✕', 'ghost small', () => setFocus(day, focusOf(day).filter((x) => x !== f)), __('Aus dem Fokus: {title}', { title: f.label }));
    rm.dataset.role = 'plan-focus-remove';
    li.append(rm);
    return li;
  }

  const section = (role: string, title: string, items: HTMLElement[], empty?: string): HTMLElement | null => {
    if (!items.length && !empty) return null;
    const sec = el('section', 'due-group plan-section');
    sec.dataset.role = role;
    sec.append(el('h2', undefined, title));
    if (!items.length) sec.append(el('p', 'meta', empty!));
    else {
      const ul = el('ul', 'due-list');
      ul.append(...items);
      sec.append(ul);
    }
    return sec;
  };

  function quickAdd(day: string): HTMLElement | null {
    const quick = o.sources.filter((s) => s.quick);
    if (!quick.length) return null;
    const form = el('form', 'tasks-add');
    form.noValidate = true;
    const title = el('input');
    title.type = 'text';
    title.placeholder = __('Neue Aufgabe für diesen Tag …');
    title.setAttribute('aria-label', __('Titel der neuen Aufgabe'));
    title.dataset.role = 'plan-add-title';
    const src = el('select');
    src.setAttribute('aria-label', __('Tabelle'));
    for (const s of quick) {
      const opt = el('option', undefined, quick.length > 1 ? `${s.tableName} · ${s.appName}` : s.tableName);
      opt.value = `${s.appId}:${s.tableId}`;
      src.append(opt);
    }
    src.hidden = quick.length === 1;
    const add = el('button', 'primary small');
    add.type = 'submit';
    add.dataset.role = 'plan-add';
    add.append(icon('plus'), el('span', undefined, __('Aufgabe')));
    form.append(title, src, add);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const s = quick.find((x) => `${x.appId}:${x.tableId}` === src.value)!;
      add.disabled = true;
      const r = await api.addTask(s.appId, s.tableId, title.value, day);
      add.disabled = false;
      if (!r.ok) return void toast(r.error.message, 'bad');
      await withUndo(__('„{title}“ angelegt', { title: title.value.trim() }), r.value.txId);
      (page.querySelector('[data-role="plan-add-title"]') as HTMLInputElement | null)?.focus();
    });
    return form;
  }

  function dayView(d: PlanDay): HTMLElement {
    const wrap = el('div', 'plan-day');
    wrap.dataset.role = 'plan-day';
    const isToday = d.day === o.today;
    const parts = [
      section('plan-focus', __('Fokus ({n} von {max})', { n: d.focus.length, max: FOCUS_MAX }), d.focus.map((f) => focusRow(f, d.day)), __('Was zählt heute? Mit dem Stern an einer Aufgabe bis zu drei Einträge in den Fokus nehmen.')),
      section('plan-events', __('Termine'), d.events.map(eventRow)),
      isToday ? section('plan-overdue', __('Überfällig ({n})', { n: o.overdue.length }), o.overdue.map((it) => taskRow(it, d.day, { focus: true, planHere: d.day }))) : null,
      section('plan-tasks', __('Aufgaben ({n})', { n: d.tasks.length }), d.tasks.map((it) => taskRow(it, d.day, { focus: true, tomorrow: true })), __('Für diesen Tag ist nichts fällig.')),
      section('plan-unplanned', __('Ohne Datum ({n})', { n: o.unplanned.length }), o.unplanned.map((it) => taskRow(it, d.day, { focus: true, planHere: d.day }))),
    ];
    const add = quickAdd(d.day);
    if (add) wrap.append(add);
    for (const p of parts) if (p) wrap.append(p);
    return wrap;
  }

  function weekView(): HTMLElement {
    const wrap = el('div', 'plan-week-wrap');
    const grid = el('div', 'plan-week');
    grid.dataset.role = 'plan-week';
    for (const d of o.days) {
      const col = el('section', `plan-col${d.day === o.today ? ' today' : ''}`);
      col.dataset.day = d.day;
      const h = el('button', 'plan-col-head');
      h.type = 'button';
      h.dataset.role = 'plan-open-day';
      h.append(el('span', 'plan-wd', fmt(d.day, { weekday: 'short' })), el('span', 'plan-dm', fmt(d.day, { day: '2-digit', month: '2-digit' })));
      h.title = __('Tag öffnen');
      h.addEventListener('click', () => {
        shown = { mode: 'day', day: d.day };
        saveMode('day');
        void paint();
      });
      col.append(h);
      const ul = el('ul', 'due-list');
      for (const f of d.focus) {
        const li = el('li', `plan-chip focus${f.done ? ' done' : ''}`);
        li.append(icon('star'), el('span', undefined, f.label));
        ul.append(li);
      }
      for (const e of d.events) ul.append(eventRow(e));
      for (const it of d.tasks) ul.append(taskRow(it, d.day, { tomorrow: true }));
      if (!ul.children.length) ul.append(el('li', 'meta', '—'));
      col.append(ul);
      grid.append(col);
    }
    wrap.append(grid);
    if (o.today >= o.from && o.today <= o.to) {
      const s = section('plan-overdue', __('Überfällig ({n})', { n: o.overdue.length }), o.overdue.map((it) => taskRow(it, null, { planHere: o.today })));
      if (s) wrap.append(s);
    }
    const u = section('plan-unplanned', __('Ohne Datum ({n})', { n: o.unplanned.length }), o.unplanned.map((it) => taskRow(it, null)));
    if (u) wrap.append(u);
    return wrap;
  }

  async function paint(): Promise<void> {
    const cur = shown!;
    const from = cur.mode === 'week' ? monday(cur.day) : cur.day;
    const r = await api.planning(from, cur.mode === 'week' ? 7 : 1);
    tools.replaceChildren();
    body.replaceChildren();
    if (!r.ok) return void body.append(el('p', 'meta', r.error.message));
    o = r.value;

    const modes = el('div', 'segmented');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', __('Ansicht'));
    for (const [m, label] of [['day', __('Tag')], ['week', __('Woche')]] as const) {
      const b = button(label, `ghost small${cur.mode === m ? ' active' : ''}`, () => {
        shown = { ...cur, mode: m };
        saveMode(m);
        void paint();
      });
      b.dataset.role = `plan-mode-${m}`;
      b.setAttribute('aria-pressed', String(cur.mode === m));
      modes.append(b);
    }
    const step = cur.mode === 'week' ? 7 : 1;
    const prev = button('‹', 'ghost small', () => { shown = { ...cur, day: shift(cur.day, -step) }; void paint(); }, cur.mode === 'week' ? __('Vorige Woche') : __('Voriger Tag'));
    const next = button('›', 'ghost small', () => { shown = { ...cur, day: shift(cur.day, step) }; void paint(); }, cur.mode === 'week' ? __('Nächste Woche') : __('Nächster Tag'));
    const today = button(__('Heute'), 'ghost small', () => { shown = { ...cur, day: o.today }; void paint(); });
    prev.dataset.role = 'plan-prev';
    next.dataset.role = 'plan-next';
    today.dataset.role = 'plan-today';
    const label = cur.mode === 'week'
      ? __('Woche {from} – {to}', { from: fmt(o.from, { day: '2-digit', month: '2-digit' }), to: fmt(o.to, { day: '2-digit', month: '2-digit', year: 'numeric' }) })
      : fmt(o.from, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const title = el('strong', 'plan-range', label);
    title.dataset.role = 'plan-range';
    const sources = button(__('Aufgabenquellen wählen'), 'ghost small', async () => openNexusCustomize(api, await api.nexusSettings(), paint));
    sources.dataset.role = 'plan-sources';
    tools.append(modes, prev, today, next, title, sources);

    if (!o.sources.length && !o.days.some((d) => d.events.length)) {
      body.append(el('p', 'meta', __('Noch keine Aufgabenquellen. Wählen Sie Tabellen mit Fälligkeitsdatum – dann lassen sich ihre Einträge hier für Tag und Woche planen.')));
      return;
    }
    if (o.progress.planned) {
      const pr = el('p', 'plan-progress');
      pr.dataset.role = 'plan-progress';
      const meter = el('meter');
      meter.min = 0;
      meter.max = o.progress.planned;
      meter.value = o.progress.done;
      meter.setAttribute('aria-hidden', 'true');
      pr.append(el('span', undefined, cur.mode === 'week' ? __('Diese Woche erledigt: {done} von {planned}', o.progress) : __('Erledigt: {done} von {planned}', o.progress)), meter);
      body.append(pr);
    }
    body.append(cur.mode === 'week' ? weekView() : dayView(o.days[0]!));
    if (o.truncated) body.append(el('p', 'meta', __('Es gibt weitere Einträge – nur die ersten werden gezeigt.')));
  }

  await paint();
}
