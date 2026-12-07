/**
 * Beziehungsdesigner (Stufe A): Tabellen als Karten, Verknüpfungen als Pfeile (SVG über DOM-APIs, kein innerHTML).
 * Rein darstellend; Bearbeitung erfolgt über den Felddialog („Verknüpfung“).
 */
import type { AppDefinition } from '@forge/definition';
import { fieldTypeLabel } from './labels.ts';
import { __ } from './i18n.ts';

const NS = 'http://www.w3.org/2000/svg';

/** Anzeigereihenfolge: Primärfeld, dann Verknüpfungen (damit Pfeile am Feld beginnen), dann übrige Felder. */
const shown = (t: AppDefinition['tables'][number]) => {
  const live = t.fields.filter((f) => !f.archived);
  const rank = (f: (typeof live)[number]) => (f.id === t.primaryFieldId ? 0 : f.type === 'reference' ? 1 : 2);
  return [...live].sort((a, b) => rank(a) - rank(b));
};
const W = 230;
const HEAD = 38;
const ROW = 22;
const MAX_ROWS = 8;
const GAP_X = 110;
const GAP_Y = 60;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

export function relationGraph(def: AppDefinition, onSelect: (tableId: string) => void, selected?: string): HTMLElement {
  const tables = def.tables.filter((t) => !t.archived);
  const cols = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(tables.length))));
  const heights = tables.map((t) => HEAD + Math.min(t.fields.filter((f) => !f.archived).length, MAX_ROWS) * ROW + (t.fields.length > MAX_ROWS ? ROW : 0) + 8);
  const rowH: number[] = [];
  tables.forEach((_, i) => {
    const r = Math.floor(i / cols);
    rowH[r] = Math.max(rowH[r] ?? 0, heights[i]!);
  });
  const pos = new Map<string, { x: number; y: number; h: number; fieldY: Map<string, number> }>();
  tables.forEach((t, i) => {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x = 20 + c * (W + GAP_X);
    const y = 20 + rowH.slice(0, r).reduce((a, b) => a + b + GAP_Y, 0);
    const fieldY = new Map<string, number>();
    shown(t).slice(0, MAX_ROWS).forEach((f, k) => fieldY.set(f.id, y + HEAD + k * ROW + ROW / 2));
    pos.set(t.id, { x, y, h: heights[i]!, fieldY });
  });
  const width = 40 + cols * W + (cols - 1) * GAP_X;
  const height = 40 + rowH.reduce((a, b) => a + b + GAP_Y, 0) - GAP_Y;

  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, width, height, role: 'img', class: 'rel-graph' });
  root.setAttribute('aria-label', __('Beziehungen: {t} Tabellen, {r} Verknüpfungen', { t: tables.length, r: (def.relations ?? []).length }));
  const defs = svg('defs', {});
  const marker = svg('marker', { id: 'rel-arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 8, markerHeight: 8, orient: 'auto-start-reverse' });
  marker.append(svg('path', { d: 'M 0 0 L 10 5 L 0 10 z', class: 'rel-arrow-head' }));
  defs.append(marker);
  root.append(defs);

  // Kanten zuerst (unter den Karten)
  for (const r of def.relations ?? []) {
    const a = pos.get(r.from.tableId);
    const b = pos.get(r.to.tableId);
    if (!a || !b) continue;
    const y1 = a.fieldY.get(r.from.fieldId) ?? a.y + HEAD / 2;
    let path: string;
    if (r.from.tableId === r.to.tableId) {
      const x = a.x + W;
      path = `M ${x} ${y1} C ${x + 60} ${y1}, ${x + 60} ${a.y + 12}, ${x} ${a.y + 12}`;
    } else {
      const toRight = b.x > a.x;
      const x1 = toRight || b.x === a.x ? a.x + W : a.x;
      const x2 = toRight ? b.x : b.x === a.x ? b.x + W : b.x + W;
      const y2 = b.y + HEAD / 2;
      const dx = b.x === a.x ? 70 : Math.max(40, Math.abs(x2 - x1) / 2);
      const c1 = x1 + (x1 === a.x ? -dx : dx);
      const c2 = x2 + (x2 === b.x ? -dx : dx);
      path = `M ${x1} ${y1} C ${c1} ${y1}, ${c2} ${y2}, ${x2} ${y2}`;
    }
    const e = svg('path', { d: path, class: `rel-edge ${r.onDelete ?? 'restrict'}`, 'marker-end': 'url(#rel-arrow)' });
    const title = svg('title', {}, `${def.tables.find((t) => t.id === r.from.tableId)?.name} → ${def.tables.find((t) => t.id === r.to.tableId)?.name} · ${r.onDelete === 'cascade' ? __('beim Löschen: mitlöschen') : r.onDelete === 'set_null' ? __('beim Löschen: leeren') : __('beim Löschen: blockieren')}`);
    e.append(title);
    root.append(e);
  }

  for (const t of tables) {
    const p = pos.get(t.id)!;
    const g = svg('g', { class: `rel-card${t.id === selected ? ' selected' : ''}`, tabindex: 0, role: 'button' });
    g.setAttribute('aria-label', __('Tabelle {name} öffnen', { name: t.name }));
    g.append(svg('rect', { x: p.x, y: p.y, width: W, height: p.h, rx: 10, class: 'rel-box' }));
    g.append(svg('rect', { x: p.x, y: p.y, width: W, height: HEAD - 6, rx: 10, class: 'rel-head' }));
    g.append(svg('text', { x: p.x + 12, y: p.y + 21, class: 'rel-title' }, t.name.length > 26 ? `${t.name.slice(0, 25)}…` : t.name));
    const fields = shown(t);
    fields.slice(0, MAX_ROWS).forEach((f) => {
      const y = p.fieldY.get(f.id)! + 4;
      const isRef = f.type === 'reference';
      g.append(svg('text', { x: p.x + 12, y, class: `rel-field${isRef ? ' ref' : ''}${f.id === t.primaryFieldId ? ' primary' : ''}` }, f.label.length > 20 ? `${f.label.slice(0, 19)}…` : f.label));
      g.append(svg('text', { x: p.x + W - 12, y, class: 'rel-type', 'text-anchor': 'end' }, isRef ? '↗' : fieldTypeLabel(f.type)));
    });
    if (fields.length > MAX_ROWS) g.append(svg('text', { x: p.x + 12, y: p.y + HEAD + MAX_ROWS * ROW + 14, class: 'rel-more' }, __('+ {n} weitere Felder', { n: fields.length - MAX_ROWS })));
    g.addEventListener('click', () => onSelect(t.id));
    g.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onSelect(t.id);
      }
    });
    root.append(g);
  }

  const wrap = document.createElement('div');
  wrap.className = 'rel-graph-wrap';
  const legend = document.createElement('p');
  legend.className = 'meta';
  legend.textContent = __('{t} Tabellen · {r} Verknüpfungen · Pfeil = verweist auf · gestrichelt = beim Löschen mitlöschen · Klick öffnet die Tabelle', { t: tables.length, r: (def.relations ?? []).length });
  wrap.append(root, legend);
  return wrap;
}
