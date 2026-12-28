/**
 * Kalender über alle Apps (ADR-0089): Monatsraster mit den Einträgen aller Kalenderquellen,
 * Tagesliste für den gewählten Tag (auf dem iPhone die eigentliche Ansicht), Filter nach App
 * und „Kalender anpassen“ (eigene Quellen mit Beginn und optionalem Ende; ohne Auswahl gelten die Aufgabenquellen).
 * Nur lesen und öffnen – Bearbeiten geschieht im Eintrag. Texte nur über textContent.
 */
import type { CalendarEvent, CalendarOverview, CalendarSource } from '@forge/app-service';
import type { FieldDef } from '@forge/definition';
import { calendarMonth } from '@forge/view-model';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { dialog } from './exchange.ts';
import { __ } from './i18n.ts';
import type { NexusTarget } from './nexus.ts';
import { monthLabel } from './views.ts';
import { pageHead } from './motif.ts';

const LOCALE = 'de-DE';
const APP_KEY = 'cuong-os.calendar.app';
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const CHIPS_PER_DAY = 3;
// Synthetische Felder für das Monatsraster: Beginn und Ende kommen als lokale Tage vom Dienst.
const START = { id: 's', type: 'date' } as unknown as FieldDef;
const END = { id: 'e', type: 'date' } as unknown as FieldDef;

/** Gewählter Monat und Tag bleiben bis zum Neuladen erhalten. */
let shown: { y: number; m: number; day: string } | null = null;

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

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function renderCalendarPage(root: HTMLElement, api: ForgeApi, open: (t: NexusTarget) => void): Promise<void> {
  const page = el('div', 'timeline-page calendar-page');
  page.dataset.role = 'calendar-page';
  const head = pageHead('timeline-head');
  head.append(
    el('p', 'eyebrow', __('Arbeitsbereich · Kalender')),
    el('h1', 'page-title', __('Kalender')),
    el('p', 'muted', __('Termine und fällige Einträge aus allen Apps in einem Monat.')),
  );
  const tools = el('div', 'timeline-filters');
  const body = el('div', 'calx-body');
  page.append(head, tools, body);
  root.replaceChildren(page);

  if (!shown) {
    const t = localToday();
    shown = { y: +t.slice(0, 4), m: +t.slice(5, 7), day: t };
  }

  const paint = async (): Promise<void> => {
    const cur = shown!;
    const probe = calendarMonth(cur.y, cur.m, [], START, END, '');
    const r = await api.calendarEvents(probe.first, probe.last);
    tools.replaceChildren();
    body.replaceChildren();
    const customize = button(__('Kalender anpassen'), 'ghost small', () => void openCalendarCustomize(api, paint));
    customize.dataset.role = 'calendar-customize';
    if (!r.ok) {
      body.append(el('p', 'meta', r.error.message));
      return;
    }
    const o: CalendarOverview = r.value;
    if (!o.sources.length) {
      body.append(el('p', 'meta', __('Noch keine Kalenderquellen. Wählen Sie Tabellen mit Datumsfeld – etwa Termine, Aufgaben oder Projekte –, dann erscheinen ihre Einträge hier.')), customize);
      return;
    }

    // Filter nach App
    const apps = [...new Map(o.sources.map((s) => [s.appId, s.appName])).entries()];
    let appFilter = loadApp();
    if (!apps.some(([id]) => id === appFilter)) appFilter = '';
    if (apps.length > 1) {
      const sel = el('select');
      sel.setAttribute('aria-label', __('App'));
      sel.dataset.role = 'calendar-app';
      sel.append(new Option(__('Alle Apps'), ''));
      for (const [id, name] of apps) sel.append(new Option(name, id, false, id === appFilter));
      sel.addEventListener('change', () => {
        saveApp(sel.value);
        void paint();
      });
      tools.append(sel);
    }
    tools.append(customize);
    if (o.derived) tools.append(el('p', 'meta calx-hint', __('Es gelten die Aufgabenquellen – unter „Kalender anpassen“ lassen sich eigene Tabellen und ein Ende-Feld wählen.')));

    const events = o.events.filter((e) => !appFilter || e.appId === appFilter);
    const byKey = new Map(events.map((e) => [key(e), e] as const));
    const { weeks } = calendarMonth(
      cur.y,
      cur.m,
      events.map((e) => ({ id: key(e), version: 0, values: { s: e.start, e: e.end } })),
      START,
      END,
      o.today,
    );

    const wrap = el('div', 'calendar calx');
    const bar = el('div', 'cal-bar');
    const step = (delta: -1 | 0 | 1) => {
      if (delta === 0) {
        const t = localToday();
        shown = { y: +t.slice(0, 4), m: +t.slice(5, 7), day: t };
      } else {
        const m0 = cur.m - 1 + delta;
        const y = cur.y + Math.floor(m0 / 12);
        const m = ((m0 % 12) + 12) % 12 + 1;
        shown = { y, m, day: `${y}-${String(m).padStart(2, '0')}-01` };
      }
      void paint();
    };
    const title = el('h2', 'cal-title', monthLabel(cur.y, cur.m));
    title.dataset.role = 'calendar-month';
    bar.append(button('◀', 'ghost small', () => step(-1), __('Vorheriger Monat')), title, button('▶', 'ghost small', () => step(1), __('Nächster Monat')), button(__('Heute'), 'ghost small', () => step(0)));
    const todayBtn = bar.lastElementChild as HTMLElement;
    todayBtn.dataset.role = 'calendar-today';
    bar.children[0]!.setAttribute('data-role', 'calendar-prev');
    bar.children[2]!.setAttribute('data-role', 'calendar-next');

    const grid = el('div', 'cal-grid');
    grid.setAttribute('role', 'grid');
    for (const d of WEEKDAYS) grid.append(el('div', 'cal-wd', d));
    for (const week of weeks)
      for (const day of week) {
        const list = day.records.map((x) => byKey.get(x.id)!);
        const cell = el('div', `cal-day${day.inMonth ? '' : ' out'}${day.isToday ? ' today' : ''}${day.day === cur.day ? ' selected' : ''}`);
        cell.dataset.day = day.day;
        cell.setAttribute('role', 'gridcell');
        const num = button(String(+day.day.slice(8, 10)), 'cal-num', () => {
          shown = { ...cur, day: day.day };
          void paint();
        }, __('{date} anzeigen ({n} Einträge)', { date: dayText(day.day, o.today), n: list.length }));
        num.dataset.role = 'calendar-day';
        cell.append(num);
        for (const ev of list.slice(0, CHIPS_PER_DAY)) {
          const chip = el('button', `cal-entry${ev.done ? ' done' : ''}`, `${ev.time && ev.start === day.day ? `${ev.time} ` : ''}${ev.label}`);
          chip.type = 'button';
          chip.dataset.role = 'calendar-entry';
          chip.dataset.recordId = ev.recordId;
          chip.title = `${ev.label} · ${ev.tableName} · ${ev.appName}`;
          chip.addEventListener('click', () => open(target(ev)));
          cell.append(chip);
        }
        if (list.length > CHIPS_PER_DAY) cell.append(el('div', 'cal-more', __('+{n} weitere', { n: list.length - CHIPS_PER_DAY })));
        // Schmale Bildschirme: Punkte statt Einträgen, die Liste steht darunter
        if (list.length) {
          const dots = el('div', 'calx-dots');
          dots.setAttribute('aria-hidden', 'true');
          for (let i = 0; i < Math.min(list.length, 4); i++) dots.append(el('span'));
          cell.append(dots);
        }
        grid.append(cell);
      }
    wrap.append(bar, grid);
    body.append(wrap);

    // Tagesliste
    const sel = cur.day;
    const dayEvents = events.filter((e) => e.start <= sel && e.end >= sel);
    const panel = el('section', 'calx-day');
    panel.dataset.role = 'calendar-day-panel';
    panel.dataset.day = sel;
    panel.append(el('h2', undefined, dayText(sel, o.today)));
    if (!dayEvents.length) panel.append(el('p', 'meta', __('Keine Einträge an diesem Tag.')));
    else {
      const ul = el('ul', 'due-list');
      for (const ev of dayEvents) {
        const li = el('li', `due-item${ev.done ? ' done' : ''}`);
        li.dataset.role = 'calendar-item';
        li.dataset.recordId = ev.recordId;
        const b = el('button', 'recent');
        b.type = 'button';
        const when = ev.start !== ev.end ? `${short(ev.start)} – ${short(ev.end)}` : ev.time;
        const meta = [when, ev.done ? __('erledigt') : null, ev.tableName, ev.appName].filter(Boolean).join(' · ');
        b.append(el('span', 'recent-title', ev.label), el('span', 'recent-meta', meta));
        b.addEventListener('click', () => open(target(ev)));
        li.append(b);
        ul.append(li);
      }
      panel.append(ul);
    }
    body.append(panel);
    if (o.truncated) body.append(el('p', 'meta', __('Es gibt weitere Einträge in diesem Monat – nur die ersten werden gezeigt.')));
  };

  await paint();
}

const key = (e: CalendarEvent): string => `${e.appId}:${e.tableId}:${e.recordId}`;
const target = (e: CalendarEvent): NexusTarget => ({ appId: e.appId, tableId: e.tableId, recordId: e.recordId });
const short = (day: string): string => new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: '2-digit' }).format(new Date(`${day}T12:00:00`));
function dayText(day: string, today: string): string {
  const d = new Date(`${day}T12:00:00`);
  const text = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }) }).format(d);
  return day === today ? `${__('Heute')}, ${text}` : text;
}

/** Kalenderquellen wählen: Tabelle, Beginn, optional Ende. „Wie Aufgabenquellen“ setzt die eigene Wahl zurück. */
export async function openCalendarCustomize(api: ForgeApi, onSaved: () => Promise<void>): Promise<void> {
  const [candidates, current] = await Promise.all([api.dueCandidates(), api.calendarSources()]);
  const { d, form } = dialog('calendar-customize-dialog');
  form.append(el('h2', undefined, __('Kalender anpassen')));
  const set = el('fieldset', 'form-section');
  set.append(el('legend', undefined, __('Kalenderquellen')));
  set.append(el('p', 'meta', current.derived ? __('Zurzeit gelten die Aufgabenquellen. Mit „Speichern“ wird die Auswahl unten zur eigenen Kalenderauswahl.') : __('Einträge erscheinen am Tag ihres Beginns – mit Ende-Feld an jedem Tag bis zum Ende.')));
  const rows: { read: () => CalendarSource | null }[] = [];
  if (!candidates.length) set.append(el('p', 'meta', __('Keine Tabelle mit Datumsfeld vorhanden.')));
  for (const app of candidates)
    for (const t of app.tables) {
      const chosen = current.sources.find((s) => s.appId === app.appId && s.tableId === t.tableId);
      const row = el('div', 'customize-due');
      row.dataset.tableId = t.tableId;
      const lab = el('label', 'check');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = !!chosen;
      cb.dataset.role = 'calendar-source';
      lab.append(cb, document.createTextNode(` ${t.name} · ${app.name}`));
      const startSel = el('select');
      startSel.setAttribute('aria-label', __('Beginn für {table}', { table: t.name }));
      startSel.dataset.role = 'calendar-start';
      const first = chosen?.startFieldId ?? t.suggestion.dateFieldId;
      for (const f of t.dateFields) startSel.append(new Option(f.label, f.id, false, f.id === first));
      const endSel = el('select');
      endSel.setAttribute('aria-label', __('Ende für {table}', { table: t.name }));
      endSel.dataset.role = 'calendar-end';
      endSel.append(new Option(__('– ohne Ende –'), ''));
      for (const f of t.dateFields) endSel.append(new Option(f.label, f.id, false, f.id === chosen?.endFieldId));
      const sync = () => {
        startSel.disabled = endSel.disabled = !cb.checked;
      };
      cb.addEventListener('change', sync);
      sync();
      const fields = el('div', 'customize-due-fields');
      fields.append(startSel, endSel);
      row.append(lab, fields);
      set.append(row);
      rows.push({
        read: () => (cb.checked ? { appId: app.appId, tableId: t.tableId, startFieldId: startSel.value, ...(endSel.value && endSel.value !== startSel.value ? { endFieldId: endSel.value } : {}) } : null),
      });
    }
  form.append(set);

  const bar = el('div', 'actions');
  const done = async (calendar: CalendarSource[] | undefined, msg: string) => {
    const r = await api.updateNexusSettings({ calendar });
    if (!r.ok) return void toast(r.error.message, 'bad');
    d.close();
    toast(msg);
    await onSaved();
  };
  const reset = button(__('Wie Aufgabenquellen'), 'ghost', () => done(undefined, __('Kalender folgt den Aufgabenquellen')), __('Eigene Auswahl verwerfen – der Kalender zeigt die Aufgabenquellen'));
  reset.dataset.role = 'calendar-reset';
  reset.disabled = current.derived;
  const save = button(__('Speichern'), 'primary', () => done(rows.map((r) => r.read()).filter((x): x is CalendarSource => !!x), __('Kalender angepasst')));
  save.dataset.role = 'calendar-customize-save';
  bar.append(reset, button(__('Abbrechen'), 'ghost', () => d.close()), save);
  form.append(bar);
  d.showModal();
}
