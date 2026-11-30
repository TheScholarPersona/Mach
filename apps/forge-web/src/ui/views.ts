/**
 * Ansichten der Runtime (Stufe C): Galerie, Kanban, Kalender, Zeitleiste.
 * Nur Darstellung – Gruppierung, Raster und Layout kommen aus @forge/view-model; Änderungen laufen über Callbacks (Commands).
 */
import type { FieldDef } from '@forge/definition';
import type { RecordData } from '@forge/data-engine';
import { calendarMonth, kanbanColumns, neighbourColumn, timelineLayout, timelineMonths, type KanbanColumn } from '@forge/view-model';
import { button, el } from './dom.ts';

export interface ViewContext {
  records: RecordData[];
  /** Angezeigte Felder (ohne Primärfeld, das ist der Kartentitel). */
  fields: FieldDef[];
  primary: FieldDef;
  /** Formatierter Wert (inkl. Verknüpfungsnamen und Formelfehlern). */
  text(f: FieldDef, r: RecordData): string;
  open(r: RecordData): void;
  create(prefill: Record<string, unknown>): void;
  /** Titelbild einer Karte (erstes Bild), falls vorhanden (Stufe F1b). */
  cover?(r: RecordData): HTMLElement | null;
}

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const monthLabel = (y: number, m: number) => `${MONTHS[m - 1]} ${y}`;

function activate(node: HTMLElement, fn: () => void): void {
  node.tabIndex = 0;
  node.addEventListener('click', fn);
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fn();
    }
  });
}

function card(ctx: ViewContext, r: RecordData, max = 4): HTMLElement {
  const c = el('article', 'card');
  c.dataset.recordId = r.id;
  const cover = ctx.cover?.(r);
  if (cover) c.append(cover);
  c.append(el('h3', 'card-title', ctx.text(ctx.primary, r) || '(ohne Namen)'));
  const dl = el('dl', 'card-fields');
  for (const f of ctx.fields.slice(0, max)) {
    const v = ctx.text(f, r);
    if (!v) continue;
    dl.append(el('dt', undefined, f.label), el('dd', undefined, v));
  }
  if (dl.childElementCount) c.append(dl);
  activate(c, () => ctx.open(r));
  return c;
}

// ---------------- Galerie ----------------

export function renderGallery(ctx: ViewContext): HTMLElement {
  const wrap = el('div', 'gallery');
  for (const r of ctx.records) wrap.append(card(ctx, r, 6));
  return wrap;
}

// ---------------- Kanban ----------------

export function renderKanban(ctx: ViewContext, group: FieldDef, move: (r: RecordData, to: KanbanColumn) => void): HTMLElement {
  const cols = kanbanColumns(group, ctx.records);
  const board = el('div', 'kanban');
  board.setAttribute('aria-label', `Kanban nach ${group.label}`);
  const byId = new Map(ctx.records.map((r) => [r.id, r] as const));
  for (const col of cols) {
    const lane = el('section', 'lane');
    lane.dataset.key = col.key ?? '';
    if (col.color) lane.dataset.color = col.color;
    const head = el('header', 'lane-head');
    head.append(el('h3', undefined, col.label), el('span', 'lane-count', String(col.records.length)));
    head.append(button('+', 'ghost small', () => ctx.create({ [group.id]: col.key }), `Neu in „${col.label}“`));
    const body = el('div', 'lane-body');
    for (const r of col.records as RecordData[]) {
      const c = card(ctx, r, 3);
      // Ziehen (Maus) …
      c.draggable = true;
      c.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('text/plain', r.id);
        c.classList.add('dragging');
      });
      c.addEventListener('dragend', () => c.classList.remove('dragging'));
      // … und Knöpfe (Tastatur, Touch)
      const nav = el('div', 'card-move');
      const left = neighbourColumn(cols, col.key, -1);
      const right = neighbourColumn(cols, col.key, 1);
      const stop = (fn: () => void) => (e?: Event) => {
        e?.stopPropagation();
        fn();
      };
      if (left) {
        const b = button('◀', 'ghost small', () => undefined, `Nach „${left.label}“ verschieben`);
        b.addEventListener('click', stop(() => move(r, left)));
        nav.append(b);
      }
      if (right) {
        const b = button('▶', 'ghost small', () => undefined, `Nach „${right.label}“ verschieben`);
        b.addEventListener('click', stop(() => move(r, right)));
        nav.append(b);
      }
      c.append(nav);
      body.append(c);
    }
    lane.addEventListener('dragover', (e) => {
      e.preventDefault();
      lane.classList.add('drop');
    });
    lane.addEventListener('dragleave', () => lane.classList.remove('drop'));
    lane.addEventListener('drop', (e) => {
      e.preventDefault();
      lane.classList.remove('drop');
      const r = byId.get(e.dataTransfer?.getData('text/plain') ?? '');
      if (r && (r.values[group.id] ?? null) !== col.key) move(r, col);
    });
    lane.append(head, body);
    board.append(lane);
  }
  return board;
}

// ---------------- Kalender ----------------

export function renderCalendar(ctx: ViewContext, start: FieldDef, end: FieldDef | undefined, y: number, m: number, today: string, nav: (delta: -1 | 0 | 1) => void): HTMLElement {
  const { weeks } = calendarMonth(y, m, ctx.records, start, end, today);
  const wrap = el('div', 'calendar');
  const bar = el('div', 'cal-bar');
  bar.append(
    button('◀', 'ghost small', () => nav(-1), 'Vorheriger Monat'),
    el('h3', 'cal-title', monthLabel(y, m)),
    button('▶', 'ghost small', () => nav(1), 'Nächster Monat'),
    button('Heute', 'ghost small', () => nav(0)),
  );
  const grid = el('div', 'cal-grid');
  grid.setAttribute('role', 'grid');
  for (const d of WEEKDAYS) grid.append(el('div', 'cal-wd', d));
  const byId = new Map(ctx.records.map((r) => [r.id, r] as const));
  for (const week of weeks)
    for (const day of week) {
      const cell = el('div', `cal-day${day.inMonth ? '' : ' out'}${day.isToday ? ' today' : ''}`);
      cell.dataset.day = day.day;
      cell.setAttribute('role', 'gridcell');
      const num = button(String(+day.day.slice(8, 10)), 'cal-num', () => ctx.create({ [start.id]: start.type === 'date' ? day.day : `${day.day}T09:00:00.000Z` }), `Neu am ${day.day}`);
      cell.append(num);
      for (const r0 of day.records.slice(0, 4)) {
        const r = byId.get(r0.id)!;
        const chip = el('div', 'cal-entry', ctx.text(ctx.primary, r) || '(ohne Namen)');
        chip.dataset.recordId = r.id;
        activate(chip, () => ctx.open(r));
        cell.append(chip);
      }
      if (day.records.length > 4) cell.append(el('div', 'cal-more', `+${day.records.length - 4} weitere`));
      grid.append(cell);
    }
  wrap.append(bar, grid);
  return wrap;
}

// ---------------- Zeitleiste ----------------

export function renderTimeline(ctx: ViewContext, start: FieldDef, end: FieldDef | undefined, from: string, to: string, today: string, nav: (delta: -1 | 0 | 1) => void): HTMLElement {
  const items = timelineLayout(ctx.records, start, end, from, to);
  const byId = new Map(ctx.records.map((r) => [r.id, r] as const));
  const wrap = el('div', 'timeline');
  const bar = el('div', 'cal-bar');
  bar.append(
    button('◀', 'ghost small', () => nav(-1), 'Früher'),
    el('h3', 'cal-title', `${from.split('-').reverse().join('.')} – ${to.split('-').reverse().join('.')}`),
    button('▶', 'ghost small', () => nav(1), 'Später'),
    button('Heute', 'ghost small', () => nav(0)),
  );
  const scale = el('div', 'tl-scale');
  const months = timelineMonths(from, to);
  for (const [i, mo] of months.entries()) {
    // Angeschnittener erster Monat: Beschriftung weglassen, wenn der nächste zu nah folgt
    if (months[i + 1] && months[i + 1]!.left - mo.left < 12) continue;
    const lab = el('span', 'tl-month', `${MONTHS[+mo.month.slice(5, 7) - 1]!.slice(0, 3)} ${mo.month.slice(0, 4)}`);
    lab.style.left = `${mo.left}%`;
    scale.append(lab);
  }
  const rows = el('div', 'tl-rows');
  const span = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (today >= from && today <= to) {
    const line = el('div', 'tl-today');
    // Spur beginnt bei 30 % (Beschriftung) und ist 70 % breit
    line.style.left = `calc(30% + ${((Date.parse(today) - Date.parse(from)) / 86_400_000 / span) * 70}%)`;
    rows.append(line);
  }
  for (const it of items) {
    const r = byId.get(it.record.id)!;
    const row = el('div', 'tl-row');
    const label = el('span', 'tl-label', ctx.text(ctx.primary, r) || '(ohne Namen)');
    const track = el('div', 'tl-track');
    const b = el('div', `tl-bar${it.clippedStart ? ' cut-start' : ''}${it.clippedEnd ? ' cut-end' : ''}`);
    b.style.left = `${it.left}%`;
    b.style.width = `max(${it.width}%, 6px)`;
    b.title = `${it.start}${it.end !== it.start ? ` – ${it.end}` : ''}`;
    b.dataset.recordId = r.id;
    track.append(b);
    row.append(label, track);
    activate(row, () => ctx.open(r));
    rows.append(row);
  }
  if (!items.length) rows.append(el('p', 'empty', 'Keine Einträge in diesem Zeitraum.'));
  wrap.append(bar, scale, rows);
  return wrap;
}
