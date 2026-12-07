/**
 * Ansichten der Runtime (Stufe C): Galerie, Kanban, Kalender, Zeitleiste.
 * Nur Darstellung – Gruppierung, Raster und Layout kommen aus @forge/view-model; Änderungen laufen über Callbacks (Commands).
 */
import type { FieldDef } from '@forge/definition';
import type { RecordData } from '@forge/data-engine';
import { calendarMonth, canDrag, daysBetween, kanbanColumns, neighbourColumn, recordGraph, timelineLayout, timelineMonths, type KanbanColumn } from '@forge/view-model';
import { button, el } from './dom.ts';
import { __ } from './i18n.ts';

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
  /** Datum per Ziehen ändern (Stufe V1): Beginn und Ende um ganze Tage verschieben. */
  moveDates?(r: RecordData, startDays: number, endDays: number): void;
}

/**
 * Ziehen mit Zeiger (Maus, Stift, Finger) – ab 6 px Bewegung; ein Klick bleibt ein Klick.
 * `onMove` erhält die Verschiebung in Pixeln, `onDrop` das Element unter dem Zeiger.
 */
function pointerDrag(node: HTMLElement, h: { onMove?(dx: number, dy: number): void; onDrop(dx: number, dy: number, target: Element | null): void; onCancel?(): void }): void {
  node.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let dragging = false;
    // Zeiger sofort binden: schmale Ziele (Balken ab 6 px) verliert er sonst vor Beginn des Ziehens
    node.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0;
      const dy = ev.clientY - y0;
      if (!dragging && Math.hypot(dx, dy) < 6) return;
      if (!dragging) {
        dragging = true;
        node.classList.add('dragging');
      }
      h.onMove?.(dx, dy);
    };
    const up = (ev: PointerEvent) => {
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', cancel);
      if (!dragging) return;
      node.classList.remove('dragging');
      dragEndedAt = Date.now();
      h.onDrop(ev.clientX - x0, ev.clientY - y0, document.elementFromPoint(ev.clientX, ev.clientY));
    };
    const cancel = () => {
      node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up);
      node.removeEventListener('pointercancel', cancel);
      node.classList.remove('dragging');
      h.onCancel?.();
    };
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', cancel);
  });
}

/** Tastatur: Alt + Pfeil verschiebt um Tage (← → ein Tag, ↑ ↓ eine Woche). */
function keyShift(node: HTMLElement, run: (days: number) => void): void {
  node.addEventListener('keydown', (e) => {
    if (!e.altKey) return;
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (d === undefined) return;
    e.preventDefault();
    run(d);
  });
}

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const monthLabel = (y: number, m: number) => `${MONTHS[m - 1]} ${y}`;

/** Zeitpunkt des letzten Ziehens: der Klick direkt danach öffnet nichts (der Browser schickt ihn an einen gemeinsamen Vorfahren). */
let dragEndedAt = 0;

function activate(node: HTMLElement, fn: () => void): void {
  node.tabIndex = 0;
  if (!node.hasAttribute('role')) node.setAttribute('role', 'button');
  node.addEventListener('click', () => {
    if (Date.now() - dragEndedAt < 400) return;
    fn();
  });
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
  c.append(el('h3', 'card-title', ctx.text(ctx.primary, r) || __('(ohne Namen)')));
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
  board.setAttribute('aria-label', __('Kanban nach {field}', { field: group.label }));
  const byId = new Map(ctx.records.map((r) => [r.id, r] as const));
  for (const col of cols) {
    const lane = el('section', 'lane');
    lane.dataset.key = col.key ?? '';
    if (col.color) lane.dataset.color = col.color;
    const head = el('header', 'lane-head');
    head.append(el('h3', undefined, col.label), el('span', 'lane-count', String(col.records.length)));
    head.append(button('+', 'ghost small', () => ctx.create({ [group.id]: col.key }), __('Neu in „{col}“', { col: col.label })));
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
        const b = button('◀', 'ghost small', () => undefined, __('Nach „{col}“ verschieben', { col: left.label }));
        b.addEventListener('click', stop(() => move(r, left)));
        nav.append(b);
      }
      if (right) {
        const b = button('▶', 'ghost small', () => undefined, __('Nach „{col}“ verschieben', { col: right.label }));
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
    button('◀', 'ghost small', () => nav(-1), __('Vorheriger Monat')),
    el('h3', 'cal-title', monthLabel(y, m)),
    button('▶', 'ghost small', () => nav(1), __('Nächster Monat')),
    button(__('Heute'), 'ghost small', () => nav(0)),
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
      const num = button(String(+day.day.slice(8, 10)), 'cal-num', () => ctx.create({ [start.id]: start.type === 'date' ? day.day : `${day.day}T09:00:00.000Z` }), __('Neu am {date}', { date: day.day }));
      cell.append(num);
      for (const r0 of day.records.slice(0, 4)) {
        const r = byId.get(r0.id)!;
        const chip = el('div', 'cal-entry', ctx.text(ctx.primary, r) || __('(ohne Namen)'));
        chip.dataset.recordId = r.id;
        activate(chip, () => ctx.open(r));
        // Ziehen auf einen anderen Tag verschiebt den Eintrag (Beginn und Ende gleich weit)
        if (ctx.moveDates && canDrag(start, end, r)) {
          const moveDates = ctx.moveDates;
          chip.classList.add('draggable');
          chip.title = __('Ziehen oder Alt + Pfeiltasten zum Verschieben');
          pointerDrag(chip, {
            onDrop: (_dx, _dy, target) => {
              const to = target?.closest<HTMLElement>('.cal-day')?.dataset.day;
              if (to && to !== day.day) moveDates(r, daysBetween(day.day, to), daysBetween(day.day, to));
            },
          });
          keyShift(chip, (d) => moveDates(r, d, d));
        }
        cell.append(chip);
      }
      if (day.records.length > 4) cell.append(el('div', 'cal-more', __('+{n} weitere', { n: day.records.length - 4 })));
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
    button('◀', 'ghost small', () => nav(-1), __('Früher')),
    el('h3', 'cal-title', `${from.split('-').reverse().join('.')} – ${to.split('-').reverse().join('.')}`),
    button('▶', 'ghost small', () => nav(1), __('Später')),
    button(__('Heute'), 'ghost small', () => nav(0)),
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
    const label = el('span', 'tl-label', ctx.text(ctx.primary, r) || __('(ohne Namen)'));
    const track = el('div', 'tl-track');
    const b = el('div', `tl-bar${it.clippedStart ? ' cut-start' : ''}${it.clippedEnd ? ' cut-end' : ''}`);
    b.style.left = `${it.left}%`;
    b.style.width = `max(${it.width}%, 6px)`;
    b.title = `${it.start}${it.end !== it.start ? ` – ${it.end}` : ''}`;
    b.dataset.recordId = r.id;
    track.append(b);
    row.append(label, track);
    activate(row, () => ctx.open(r));
    // Balken ziehen verschiebt den Eintrag, der Griff am Ende ändert nur das Ende (Stufe V1)
    if (ctx.moveDates && canDrag(start, end, r)) {
      const moveDates = ctx.moveDates;
      const days = (dx: number) => Math.round((dx / Math.max(1, track.getBoundingClientRect().width)) * span);
      b.classList.add('draggable');
      b.title += __(' · ziehen zum Verschieben');
      pointerDrag(b, {
        onMove: (dx) => {
          b.style.transform = `translateX(${dx}px)`;
        },
        onDrop: (dx) => {
          b.style.transform = '';
          const d = days(dx);
          if (d) moveDates(r, d, d);
        },
        onCancel: () => {
          b.style.transform = '';
        },
      });
      if (end && typeof r.values[end.id] === 'string' && !it.clippedEnd) {
        const grip = el('span', 'tl-grip');
        grip.title = __('Ziehen ändert das Ende');
        grip.addEventListener('pointerdown', (e) => e.stopPropagation());
        const w0 = () => b.getBoundingClientRect().width;
        let base = 0;
        grip.addEventListener('pointerdown', () => {
          base = w0();
        });
        pointerDrag(grip, {
          onMove: (dx) => {
            b.style.width = `${Math.max(6, base + dx)}px`;
          },
          onDrop: (dx) => {
            const d = days(dx);
            if (d) moveDates(r, 0, d);
            else b.style.width = `max(${it.width}%, 6px)`;
          },
          onCancel: () => {
            b.style.width = `max(${it.width}%, 6px)`;
          },
        });
        b.append(grip);
      }
      keyShift(row, (d) => moveDates(r, d, d));
    }
    rows.append(row);
  }
  if (!items.length) rows.append(el('p', 'empty', __('Keine Einträge in diesem Zeitraum.')));
  wrap.append(bar, scale, rows);
  return wrap;
}

// ---------------- Graph (Stufe V1) ----------------

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

export interface GraphReference {
  field: FieldDef;
  targetTableId: string;
}

/** Graph einer Tabelle: Einträge und ihre Verknüpfungen; Einträge der Tabelle öffnen per Klick oder Enter. */
export function renderGraph(ctx: ViewContext, references: GraphReference[], ownTableId: string, labels: Record<string, Record<string, string>>, tableName: (id: string) => string): HTMLElement {
  const SIZE = 1000;
  const g = recordGraph({ records: ctx.records, primary: ctx.primary, references, ownTableId, labels, title: (r) => ctx.text(ctx.primary, r as RecordData), size: SIZE });
  const wrap = el('div', 'record-graph');
  if (!g.nodes.length) {
    wrap.append(el('p', 'empty', __('Keine Einträge.')));
    return wrap;
  }
  if (!references.length) wrap.append(el('p', 'meta', __('Diese Tabelle hat keine Verknüpfungsfelder – es werden nur die Einträge gezeigt.')));
  // Rahmen eng um die Knoten legen
  const pad = 70;
  const xs = g.points.map((p) => p.x);
  const ys = g.points.map((p) => p.y);
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const w = Math.max(...xs) - minX + pad;
  const h = Math.max(...ys) - minY + pad;
  const root = svg('svg', { viewBox: `${minX} ${minY} ${w} ${h}`, class: 'rg-svg', role: 'img', 'aria-label': __('Graph mit {nodes} Knoten und {edges} Verbindungen', { nodes: g.nodes.length, edges: g.edges.length }) });
  const byId = new Map(ctx.records.map((r) => [r.id, r] as const));
  const lines = svg('g', { class: 'rg-edges' });
  for (const e of g.edges) {
    const a = g.points[e.from]!;
    const b = g.points[e.to]!;
    const line = svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'rg-edge' });
    line.append(svg('title', {}, `${g.nodes[e.from]!.label} → ${g.nodes[e.to]!.label} (${e.label})`));
    lines.append(line);
  }
  const nodes = svg('g', { class: 'rg-nodes' });
  g.nodes.forEach((n, i) => {
    const p = g.points[i]!;
    const node = svg('g', { class: `rg-node${n.own ? ' own' : ' other'}`, transform: `translate(${p.x} ${p.y})` });
    node.dataset.recordId = n.id;
    node.append(svg('circle', { r: n.own ? 12 : 9 }), svg('text', { y: 30, 'text-anchor': 'middle' }, n.label.length > 28 ? `${n.label.slice(0, 27)}…` : n.label));
    node.append(svg('title', {}, n.own ? n.label : `${n.label} · ${tableName(n.tableId ?? '')}`));
    const r = n.own ? byId.get(n.id) : undefined;
    if (r) {
      node.setAttribute('tabindex', '0');
      node.setAttribute('role', 'button');
      node.setAttribute('aria-label', __('{name} öffnen', { name: n.label }));
      node.addEventListener('click', () => ctx.open(r));
      node.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ctx.open(r);
        }
      });
    }
    nodes.append(node);
  });
  root.append(lines, nodes);
  const legend = el('p', 'rg-legend');
  legend.append(el('span', 'rg-dot own'), document.createTextNode(__(' Einträge dieser Tabelle  ')), el('span', 'rg-dot other'), document.createTextNode(__(' verknüpfte Einträge anderer Tabellen')));
  wrap.append(root, legend);
  return wrap;
}
