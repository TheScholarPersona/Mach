/**
 * Dashboards in der Runtime (Stufe D3). Werte kommen fertig aus der Data Engine (exakt); hier nur Darstellung.
 * Gestaltung nach den Diagramm-Regeln des Projekts: dünne Marken, eine Achse, keine Diagrammbibliothek,
 * Hover-Tooltip, Tabellenansicht je Widget, Farbe folgt der Kategorie (nicht dem Rang).
 * Widget-Typ `donut` wird als Anteilsbalken (≤ 6 Teile) bzw. sortierte Balken gezeichnet – besser lesbar als ein Ring.
 */
import { fieldType, type CanonicalValue, type FieldSpec } from '@forge/field-types';
import type { AppDefinition, DashboardDef, DashboardFilterDef, PeriodPreset, WidgetDef } from '@forge/definition';
import type { WidgetData, WidgetGroup } from '@forge/data-engine';
import type { WidgetOutcome } from '@forge/app-service';
import { bucketLabel, fillBuckets, labelIndexes, niceScale, plotNumber, shares } from '@forge/view-model';
import { button, el } from './dom.ts';
import { __ } from './i18n.ts';

const LOCALE = 'de-DE';
const NS = 'http://www.w3.org/2000/svg';
const MAX_SEGMENTS = 6;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

const fmt = (v: CanonicalValue | null, spec: FieldSpec): string => (v === null ? '–' : fieldType(spec.type).format(v, spec, { locale: LOCALE }));
const compact = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
const tick = (n: number) => (Math.abs(n) >= 10_000 ? compact.format(n) : new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 }).format(n));

// ---------------- Tooltip (eines je Dashboard) ----------------

export function tooltip(host: HTMLElement): { show(x: number, y: number, title: string, value: string): void; hide(): void } {
  const tip = el('div', 'viz-tip');
  tip.setAttribute('role', 'status');
  tip.hidden = true;
  host.append(tip);
  return {
    show(x, y, title, value) {
      tip.replaceChildren(el('div', 'viz-tip-title', title), el('div', 'viz-tip-value', value));
      tip.hidden = false;
      const r = host.getBoundingClientRect();
      const w = tip.offsetWidth;
      tip.style.left = `${Math.min(Math.max(8, x - r.left - w / 2), r.width - w - 8)}px`;
      tip.style.top = `${Math.max(4, y - r.top - tip.offsetHeight - 12)}px`;
    },
    hide() {
      tip.hidden = true;
    },
  };
}
export type Tip = ReturnType<typeof tooltip>;

/** Hover und Tastaturfokus zeigen dasselbe Tooltip. */
function hover(node: Element, tip: Tip, title: string, value: string): void {
  const at = (e: { clientX: number; clientY: number }) => tip.show(e.clientX, e.clientY, title, value);
  node.addEventListener('pointerenter', (e) => at(e as PointerEvent));
  node.addEventListener('pointermove', (e) => at(e as PointerEvent));
  node.addEventListener('pointerleave', () => tip.hide());
  node.addEventListener('focus', () => {
    const r = (node as HTMLElement).getBoundingClientRect();
    at({ clientX: r.left + r.width / 2, clientY: r.top });
  });
  node.addEventListener('blur', () => tip.hide());
}

// ---------------- Formen ----------------

function kpi(d: WidgetData): HTMLElement {
  const box = el('div', 'kpi');
  const value = el('div', 'kpi-value', fmt(d.value, d.spec));
  value.style.setProperty('--len', String(Math.max(4, value.textContent.length))); // lange Beträge kleiner statt umbrochen
  box.append(value, el('div', 'kpi-sub', (d.count === 1 ? __('aus 1 Eintrag') : __('aus {n} Einträgen', { n: d.count.toLocaleString(LOCALE) }))));
  return box;
}

function table(d: WidgetData, groupLabel: string): HTMLElement {
  const t = el('table', 'viz-table');
  const head = el('tr');
  head.append(el('th', undefined, groupLabel), el('th', 'num', __('Wert')), el('th', 'num', __('Einträge')));
  t.append(el('thead'));
  t.tHead!.append(head);
  const body = el('tbody');
  for (const g of d.groups ?? []) {
    const tr = el('tr');
    tr.append(el('td', undefined, g.label), el('td', 'num', fmt(g.value, d.spec)), el('td', 'num', g.count.toLocaleString(LOCALE)));
    body.append(tr);
  }
  t.append(body);
  if (d.truncated) {
    const cap = el('caption', undefined, __('Weitere Gruppen ausgeblendet (Begrenzung des Widgets).'));
    t.prepend(cap);
  }
  return t;
}

/** Sortierte waagerechte Balken, eine Farbe; Wert an der Balkenspitze. */
function bars(d: WidgetData, tip: Tip): HTMLElement {
  const groups = d.groups ?? [];
  const nums = groups.map((g) => plotNumber(g.value, d.spec) ?? 0);
  const s = niceScale(nums);
  const list = el('div', 'hbars');
  groups.forEach((g, i) => {
    const row = el('div', 'hbar-row');
    const track = el('div', 'hbar-track');
    const bar = el('div', 'hbar');
    const v = nums[i]!;
    bar.style.width = `${(Math.max(0, v - Math.max(0, s.min)) / (s.max - Math.max(0, s.min))) * 100}%`;
    bar.tabIndex = 0;
    bar.setAttribute('aria-label', `${g.label}: ${fmt(g.value, d.spec)}`);
    hover(bar, tip, g.label, __('{value} · {n} Einträge', { value: fmt(g.value, d.spec), n: g.count.toLocaleString(LOCALE) }));
    track.append(bar, el('span', 'hbar-value', fmt(g.value, d.spec)));
    row.append(el('span', 'hbar-label', g.label), track);
    list.append(row);
  });
  return list;
}

/** Anteile: hoher Segmentbalken (≤ 6 Teile) mit Legende; Farbe nach Kategorie (stabile Reihenfolge der Schlüssel). */
function segments(d: WidgetData, tip: Tip, colorKeys: (string | null)[], status?: Map<string, string>): HTMLElement {
  const groups = (d.groups ?? []).filter((g) => (plotNumber(g.value, d.spec) ?? 0) > 0);
  const pct = shares(groups.map((g) => plotNumber(g.value, d.spec)));
  const slot = (k: string | null) => (k === null ? 'none' : (status?.get(k) ?? String((colorKeys.indexOf(k) % MAX_SEGMENTS) + 1)));
  const wrap = el('div', 'segviz');
  const bar = el('div', 'segbar');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', groups.map((g, i) => `${g.label} ${pct[i]} %`).join(', '));
  groups.forEach((g, i) => {
    const part = el('div', 'seg');
    part.dataset.slot = slot(g.key);
    part.style.flexGrow = String(plotNumber(g.value, d.spec) ?? 0);
    part.tabIndex = 0;
    const label = el('span', 'seg-label', `${pct[i]} %`);
    part.append(label);
    hover(part, tip, g.label, `${fmt(g.value, d.spec)} · ${pct[i]} %`);
    bar.append(part);
  });
  const legend = el('ul', 'seg-legend');
  groups.forEach((g) => {
    const li = el('li');
    const sw = el('span', 'swatch');
    sw.dataset.slot = slot(g.key);
    li.append(sw, el('span', undefined, g.label), el('span', 'seg-amount', fmt(g.value, d.spec)));
    legend.append(li);
  });
  wrap.append(bar, legend);
  // Beschriftung nur, wenn sie in den Block passt (nach dem Einfügen messen)
  requestAnimationFrame(() => {
    for (const part of bar.querySelectorAll<HTMLElement>('.seg')) {
      const l = part.querySelector<HTMLElement>('.seg-label')!;
      l.hidden = l.scrollWidth + 12 > part.clientWidth;
    }
  });
  return wrap;
}

/** Liniendiagramm mit Zeitachse, 2px-Linie, 10 %-Fläche, Fadenkreuz und Tooltip. Größe folgt dem Container. */
function line(d: WidgetData, w: WidgetDef, tip: Tip): HTMLElement {
  const zero: CanonicalValue | null = w.measure.fn === 'count' ? 0 : w.measure.fn === 'sum' ? (d.spec.type === 'integer' ? 0 : 0n) : null;
  const bucket = w.groupBy?.bucket ?? 'month';
  const pts = fillBuckets(d.groups ?? [], bucket, zero, (k) => bucketLabel(k, bucket, LOCALE));
  const host = el('div', 'linechart');
  const draw = () => {
    const W = Math.max(240, host.clientWidth);
    const H = 200;
    const m = { l: 44, r: 16, t: 12, b: 26 };
    const vals = pts.map((p) => plotNumber(p.value, d.spec));
    const s = niceScale(vals.filter((v): v is number => v !== null));
    const x = (i: number) => m.l + (pts.length <= 1 ? (W - m.l - m.r) / 2 : (i / (pts.length - 1)) * (W - m.l - m.r));
    const y = (v: number) => m.t + (1 - (v - s.min) / (s.max - s.min)) * (H - m.t - m.b);
    const root = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': __('{title}: Verlauf', { title: w.title }) });
    for (const t of s.ticks) {
      root.append(svg('line', { x1: m.l, x2: W - m.r, y1: y(t), y2: y(t), class: t === 0 ? 'axis' : 'grid' }));
      const lab = svg('text', { x: m.l - 6, y: y(t) + 4, 'text-anchor': 'end', class: 'tick' });
      lab.textContent = tick(t);
      root.append(lab);
    }
    for (const i of labelIndexes(pts.length, Math.max(2, Math.floor((W - m.l - m.r) / 80)))) {
      const lab = svg('text', { x: x(i), y: H - 6, 'text-anchor': i === 0 ? 'start' : i === pts.length - 1 ? 'end' : 'middle', class: 'tick' });
      lab.textContent = (d.groups ?? []).find((g) => g.key === pts[i]!.key)?.label ?? pts[i]!.label;
      root.append(lab);
    }
    // Linie in Abschnitten (Lücken bei fehlenden Werten)
    let path = '';
    let area = '';
    let run: [number, number][] = [];
    const flush = () => {
      if (!run.length) return;
      path += `M${run.map(([a, b]) => `${a},${b}`).join('L')}`;
      area += `M${run[0]![0]},${y(Math.max(0, s.min))}L${run.map(([a, b]) => `${a},${b}`).join('L')}L${run[run.length - 1]![0]},${y(Math.max(0, s.min))}Z`;
      run = [];
    };
    vals.forEach((v, i) => (v === null ? flush() : run.push([x(i), y(v)])));
    flush();
    root.append(svg('path', { d: area, class: 'area' }), svg('path', { d: path, class: 'line' }));
    // Endwert direkt beschriften
    const lastI = vals.map((v, i) => (v === null ? -1 : i)).filter((i) => i >= 0).pop();
    if (lastI !== undefined) {
      root.append(svg('circle', { cx: x(lastI), cy: y(vals[lastI]!), r: 4, class: 'dot' }));
    }
    const cross = svg('line', { y1: m.t, y2: H - m.b, class: 'cross', visibility: 'hidden' });
    const focus = svg('circle', { r: 4, class: 'dot', visibility: 'hidden' });
    root.append(cross, focus);
    const hit = svg('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, class: 'hit', tabindex: 0, role: 'img', 'aria-label': __('Verlauf – Pfeiltasten zeigen die einzelnen Werte') });
    const at = (i: number, cx: number, cy: number) => {
      const p = pts[i]!;
      const v = vals[i] ?? null;
      cross.setAttribute('x1', String(x(i)));
      cross.setAttribute('x2', String(x(i)));
      cross.setAttribute('visibility', 'visible');
      if (v !== null) {
        focus.setAttribute('cx', String(x(i)));
        focus.setAttribute('cy', String(y(v)));
        focus.setAttribute('visibility', 'visible');
      } else focus.setAttribute('visibility', 'hidden');
      const label = (d.groups ?? []).find((g) => g.key === p.key)?.label ?? p.label;
      tip.show(cx, cy, label, __('{value} · {n} Einträge', { value: fmt(p.value, d.spec), n: p.count.toLocaleString(LOCALE) }));
    };
    let idx = pts.length - 1;
    hit.addEventListener('pointermove', (e) => {
      const r = root.getBoundingClientRect();
      const px = e.clientX - r.left;
      idx = Math.max(0, Math.min(pts.length - 1, Math.round(((px - m.l) / (W - m.l - m.r)) * (pts.length - 1))));
      at(idx, e.clientX, r.top + y(vals[idx] ?? s.min));
    });
    hit.addEventListener('pointerleave', () => {
      cross.setAttribute('visibility', 'hidden');
      focus.setAttribute('visibility', 'hidden');
      tip.hide();
    });
    hit.addEventListener('keydown', (e) => {
      const k = (e as KeyboardEvent).key;
      if (k !== 'ArrowLeft' && k !== 'ArrowRight') return;
      e.preventDefault();
      idx = Math.max(0, Math.min(pts.length - 1, idx + (k === 'ArrowRight' ? 1 : -1)));
      const r = root.getBoundingClientRect();
      at(idx, r.left + x(idx), r.top + y(vals[idx] ?? s.min));
    });
    hit.addEventListener('blur', () => tip.hide());
    root.append(hit);
    host.replaceChildren(root);
  };
  new ResizeObserver(() => draw()).observe(host);
  return host;
}

// ---------------- Widget und Dashboard ----------------

function groupFieldLabel(def: AppDefinition, w: WidgetDef): string {
  const t = def.tables.find((x) => x.id === w.source.tableId);
  return t?.fields.find((f) => f.id === w.groupBy?.fieldId)?.label ?? __('Gruppe');
}

const STATUS_SLOT: Record<string, string> = { green: 'ok', amber: 'warn', yellow: 'warn', red: 'bad' };

/**
 * Ampel-Auswahl (Stufe J): Haben ALLE Optionen eines Auswahlfelds die Farben grün/gelb/rot, zeigen Anteile die Statusfarben
 * (sonst wäre „Rot“ z. B. türkis). Andere Auswahlfelder behalten die geprüfte Kategorie-Palette.
 */
function statusSlots(def: AppDefinition, w: WidgetDef): Map<string, string> | undefined {
  const f = def.tables.find((x) => x.id === w.source.tableId)?.fields.find((x) => x.id === w.groupBy?.fieldId);
  const cs = f?.type === 'single_select' ? (f.options?.choices ?? []) : [];
  if (!cs.length || !cs.every((c) => c.color && STATUS_SLOT[c.color])) return undefined;
  return new Map(cs.map((c) => [c.id, STATUS_SLOT[c.color!]!] as const));
}

/** Stabile Farbreihenfolge: Auswahl nach Optionsreihenfolge, sonst nach Schlüssel (nicht nach Rang). */
function colorKeys(def: AppDefinition, w: WidgetDef, groups: WidgetGroup[]): (string | null)[] {
  const f = def.tables.find((x) => x.id === w.source.tableId)?.fields.find((x) => x.id === w.groupBy?.fieldId);
  if (f?.type === 'single_select') return (f.options?.choices ?? []).map((c) => c.id);
  return groups.map((g) => g.key).filter((k): k is string => k !== null).sort();
}

export function renderWidget(def: AppDefinition, w: WidgetDef, o: WidgetOutcome | undefined, tip: Tip): HTMLElement {
  const card = el('section', `widget w-${w.type}`);
  card.dataset.widgetId = w.id;
  card.style.setProperty('--span', String(Math.max(1, Math.min(4, w.width ?? 1))));
  const head = el('header', 'widget-head');
  head.append(el('h3', undefined, w.title));
  card.append(head);
  const body = el('div', 'widget-body');
  card.append(body);
  if (!o) {
    body.append(el('p', 'meta', __('Lädt …')));
    return card;
  }
  if (!o.ok) {
    body.append(el('p', 'widget-error', o.error.message));
    return card;
  }
  const d = o.data;
  if (w.type === 'kpi') {
    body.append(kpi(d));
    return card;
  }
  const label = groupFieldLabel(def, w);
  if (!(d.groups ?? []).length) {
    body.append(el('p', 'meta', __('Keine Daten.')));
    return card;
  }
  const chart = (): HTMLElement => {
    if (w.type === 'table') return table(d, label);
    if (w.type === 'line') return line(d, w, tip);
    if (w.type === 'donut') {
      const positive = (d.groups ?? []).filter((g) => (plotNumber(g.value, d.spec) ?? 0) > 0);
      return positive.length <= MAX_SEGMENTS && !d.truncated ? segments(d, tip, colorKeys(def, w, d.groups ?? []), statusSlots(def, w)) : bars(d, tip);
    }
    return bars(d, tip);
  };
  let asTable = w.type === 'table';
  const show = () => body.replaceChildren(asTable ? table(d, label) : chart());
  if (w.type !== 'table') {
    const toggle = button(__('Tabelle'), 'ghost small', () => {
      asTable = !asTable;
      toggle.textContent = asTable ? __('Diagramm') : __('Tabelle');
      toggle.setAttribute('aria-pressed', String(asTable));
      show();
    }, __('Werte als Tabelle anzeigen'));
    toggle.setAttribute('aria-pressed', 'false');
    head.append(toggle);
  }
  if (d.truncated && w.type !== 'table') head.append(el('span', 'widget-note', `Top ${(d.groups ?? []).length}`));
  show();
  return card;
}

export interface DashboardIO {
  /** Werte laden (mit der aktuellen Filterauswahl). */
  load(selections: Record<string, string>): Promise<WidgetOutcome[] | { error: string }>;
  /** Auswahlmöglichkeiten eines Auswahl-Filters (Auswahl/Ja-Nein direkt, Verknüpfung über den Kern). */
  options(f: DashboardFilterDef): Promise<{ value: string; label: string }[]>;
}

const PERIODS: [PeriodPreset, string][] = [
  ['all', __('Gesamter Zeitraum')],
  ['today', __('Heute')],
  ['last_7_days', __('Letzte 7 Tage')],
  ['last_30_days', __('Letzte 30 Tage')],
  ['last_90_days', __('Letzte 90 Tage')],
  ['this_month', __('Dieser Monat')],
  ['last_month', __('Letzter Monat')],
  ['this_quarter', __('Dieses Quartal')],
  ['this_year', __('Dieses Jahr')],
  ['last_year', __('Letztes Jahr')],
];
const EMPTY = '__empty__';

/** Filterauswahl je Betrachter im Browser merken – reine Bequemlichkeit, darf fehlen (privates Fenster). */
const storeKey = (dashId: string) => `forge.dashboard.${dashId}.filters`;
function loadSelections(dashId: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(storeKey(dashId));
    const v: unknown = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) as Record<string, string> : {};
  } catch {
    return {};
  }
}
function saveSelections(dashId: string, sel: Record<string, string>): void {
  try {
    localStorage.setItem(storeKey(dashId), JSON.stringify(sel));
  } catch {
    /* nicht speicherbar – Auswahl gilt nur bis zum Neuladen */
  }
}

/** Zeichnet ein Dashboard mit Filterleiste; Werte werden asynchron (und bei jeder Filteränderung neu) geladen. */
export async function renderDashboard(host: HTMLElement, def: AppDefinition, dash: DashboardDef, io: DashboardIO): Promise<void> {
  const page = el('div', 'dashboard');
  page.dataset.dashboardId = dash.id;
  const tip = tooltip(page);
  if (dash.description) page.append(el('p', 'dash-desc', dash.description));
  const filters = dash.filters ?? [];
  const known = new Set(filters.map((f) => f.id));
  const sel = Object.fromEntries(Object.entries(loadSelections(dash.id)).filter(([k]) => known.has(k)));
  const grid = el('div', 'dash-grid');
  let seq = 0;
  const reload = async () => {
    const my = ++seq;
    grid.classList.add('loading');
    const res = await io.load(sel);
    if (my !== seq) return; // eine neuere Auswahl ist unterwegs
    grid.classList.remove('loading');
    if ('error' in res) return void grid.replaceChildren(el('p', 'widget-error', res.error));
    const byId = new Map(res.map((o) => [o.widgetId, o] as const));
    grid.replaceChildren(...dash.widgets.map((w) => renderWidget(def, w, byId.get(w.id), tip)));
    if (!dash.widgets.length) grid.append(el('p', 'meta pad', __('Dieses Dashboard hat noch keine Widgets.')));
  };
  if (filters.length) {
    const bar = el('div', 'dash-filters');
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', __('Filter'));
    for (const f of filters) {
      const s = el('select');
      s.dataset.filterId = f.id;
      s.setAttribute('aria-label', f.label);
      const affected = dash.widgets.filter((w) => w.source.tableId === f.tableId).length;
      s.title = __('Wirkt auf {n} von {total} Widgets', { n: affected, total: dash.widgets.length });
      const opt = (value: string, label: string) => {
        const o = el('option', undefined, label);
        o.value = value;
        return o;
      };
      if (f.kind === 'period') {
        s.append(...PERIODS.map(([v, l]) => opt(v, l)));
        s.value = sel[f.id] ?? f.defaultPeriod ?? 'all';
      } else {
        s.append(opt('', __('Alle')));
        for (const o of await io.options(f)) s.append(opt(o.value, o.label));
        s.append(opt(EMPTY, __('(ohne Angabe)')));
        s.value = sel[f.id] ?? '';
        if (s.selectedIndex < 0) s.value = ''; // gemerkte Auswahl existiert nicht mehr
      }
      s.addEventListener('change', () => {
        sel[f.id] = s.value;
        saveSelections(dash.id, sel);
        void reload();
      });
      const lab = el('label', 'dash-filter');
      lab.append(el('span', undefined, f.label), s);
      bar.append(lab);
    }
    const reset = button(__('Zurücksetzen'), 'ghost small', () => {
      for (const k of Object.keys(sel)) delete sel[k];
      saveSelections(dash.id, sel);
      for (const s of bar.querySelectorAll<HTMLSelectElement>('select')) {
        const f = filters.find((x) => x.id === s.dataset.filterId)!;
        s.value = f.kind === 'period' ? (f.defaultPeriod ?? 'all') : '';
      }
      void reload();
    });
    bar.append(reset);
    page.append(bar);
  }
  page.append(grid);
  for (const w of dash.widgets) grid.append(renderWidget(def, w, undefined, tip));
  host.replaceChildren(page);
  await reload();
}
