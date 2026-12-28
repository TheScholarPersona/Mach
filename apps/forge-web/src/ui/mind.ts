/**
 * Wissensgraph „Mind“ (Stufe G3, ADR-0032): Einträge als Punkte, Verknüpfungen und Wiki-Verweise als Linien.
 * SVG über DOM-APIs (kein innerHTML). Verschieben/Zoomen per Maus, Finger (auch zwei Finger) und Schaltflächen;
 * Punkte per Tastatur erreichbar; Listenansicht als gleichwertige Alternative.
 */
import type { MindGraph, MindNode, MindQuery } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el } from './dom.ts';
import type { NexusTarget } from './nexus.ts';
import { __ } from './i18n.ts';
import { pageHead } from './motif.ts';

const NS = 'http://www.w3.org/2000/svg';
const SIZE = 1000;

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
}

const short = (s: string, n = 24) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const color = (t: number) => `var(--series-${(t % 6) + 1})`;

/** Ereignis, mit dem ein Eintrag den Wissensgraph um sich öffnet (entkoppelt von der Navigation). */
export const MIND_EVENT = 'forge:open-mind';

export interface MindFocus {
  appId: string;
  tableId: string;
  recordId: string;
}

export interface MindNav {
  open: (t: NexusTarget) => void;
  focus?: MindFocus;
  setFocus: (f: MindFocus | undefined) => void;
}

export async function renderMindPage(root: HTMLElement, api: ForgeApi, nav: MindNav): Promise<void> {
  const page = el('div', 'mind-page');
  const head = pageHead('mind-head');
  head.append(el('p', 'eyebrow', __('Arbeitsbereich · Wissensgraph')), el('h1', 'page-title', __('Mind')), el('p', 'muted', __('Wie Ihre Einträge zusammenhängen: Verknüpfungen und Wiki-Verweise [[…]] über alle Apps.')));
  const controls = el('div', 'mind-controls');
  const appSel = el('select');
  appSel.setAttribute('aria-label', __('App'));
  appSel.dataset.role = 'mind-app';
  const allOpt = el('option', undefined, __('Alle Apps'));
  allOpt.value = '';
  appSel.append(allOpt);
  for (const a of await api.listApps()) {
    const o = el('option', undefined, a.name);
    o.value = a.id;
    appSel.append(o);
  }
  const iso = el('label', 'check');
  const isoBox = el('input');
  isoBox.type = 'checkbox';
  iso.append(isoBox, el('span', 'field-label', __('Auch Einträge ohne Verbindung')));
  const depthSel = el('select');
  depthSel.setAttribute('aria-label', __('Tiefe der Umgebung'));
  depthSel.dataset.role = 'mind-depth';
  for (const d of [1, 2, 3]) {
    const o = el('option', undefined, d === 1 ? __('direkte Nachbarn') : __('{n} Schritte', { n: d }));
    o.value = String(d);
    depthSel.append(o);
  }
  depthSel.value = '2';
  const viewToggle = el('div', 'md-toggle');
  viewToggle.setAttribute('role', 'group');
  viewToggle.setAttribute('aria-label', __('Darstellung'));
  const bGraph = button(__('Grafik'), 'ghost small', () => setMode('graph'));
  const bList = button(__('Liste'), 'ghost small', () => setMode('list'));
  bList.dataset.role = 'mind-list-mode';
  viewToggle.append(bGraph, bList);
  const focusBar = el('div', 'mind-focus');
  focusBar.dataset.role = 'mind-focus';
  controls.append(appSel, iso, viewToggle);
  head.append(controls, focusBar);

  const status = el('p', 'meta mind-status');
  status.setAttribute('role', 'status');
  const stage = el('div', 'mind-stage');
  const canvas = el('div', 'mind-canvas');
  const panel = el('aside', 'mind-panel');
  panel.dataset.role = 'mind-panel';
  panel.hidden = true;
  const legend = el('div', 'mind-legend');
  const listView = el('div', 'mind-list');
  listView.hidden = true;
  stage.append(canvas, panel);
  page.append(head, status, stage, listView, legend);
  root.replaceChildren(page);

  let graph: MindGraph | null = null;
  let selected: number | null = null;
  let mode: 'graph' | 'list' = 'graph';
  let view = { x: 0, y: 0, w: SIZE, h: SIZE };
  let svgEl: SVGSVGElement | null = null;
  const nodeEls: SVGGElement[] = [];
  let edgeEls: SVGLineElement[] = [];
  let reqSeq = 0;

  function setMode(m: 'graph' | 'list') {
    mode = m;
    bGraph.setAttribute('aria-pressed', String(m === 'graph'));
    bList.setAttribute('aria-pressed', String(m === 'list'));
    stage.hidden = m !== 'graph';
    listView.hidden = m !== 'list';
  }

  async function load() {
    const my = ++reqSeq;
    status.textContent = __('Wird berechnet …');
    const q: MindQuery = nav.focus ? { focus: nav.focus, depth: Number(depthSel.value) } : { ...(appSel.value ? { appId: appSel.value } : {}), includeIsolated: isoBox.checked };
    const g = await api.mindGraph(q);
    if (my !== reqSeq) return;
    graph = g;
    selected = nav.focus ? g.nodes.findIndex((n) => n.recordId === nav.focus!.recordId && n.tableId === nav.focus!.tableId) : null;
    if (selected === -1) selected = null;
    renderFocusBar();
    draw();
  }

  function renderFocusBar() {
    focusBar.replaceChildren();
    appSel.disabled = !!nav.focus;
    isoBox.disabled = !!nav.focus;
    if (!nav.focus || !graph) return;
    const center = graph.nodes.find((n) => n.recordId === nav.focus!.recordId);
    focusBar.append(el('span', undefined, __('Umgebung von „{name}“:', { name: center?.label ?? '…' })), depthSel, button(__('Zum Überblick'), 'ghost small', () => nav.setFocus(undefined)));
  }

  function neighbors(i: number): Set<number> {
    const s = new Set<number>();
    for (const e of graph?.edges ?? []) {
      if (e.from === i) s.add(e.to);
      if (e.to === i) s.add(e.from);
    }
    return s;
  }

  const bodies: SVGGElement[] = [];
  /** Punkte und Schrift behalten beim Zoomen ihre Bildschirmgröße (Faktor = Einheiten je Pixel). */
  function applyView() {
    svgEl?.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    const rect = svgEl?.getBoundingClientRect();
    const px = rect && rect.width && rect.height ? Math.min(rect.width, rect.height) : 600;
    const k = Math.round((view.w / px) * 1000) / 1000;
    for (const b of bodies) b.setAttribute('transform', `scale(${k})`);
    svgEl?.classList.toggle('labels-all', view.w < SIZE * 0.55 || (graph?.nodes.length ?? 0) <= 24);
  }

  function zoom(f: number, cx = view.x + view.w / 2, cy = view.y + view.h / 2) {
    const w = Math.min(Math.max(view.w * f, SIZE / 12), SIZE * 3);
    const k = w / view.w;
    view = { x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k, w, h: w };
    applyView();
  }

  function draw() {
    const g = graph!;
    const n = g.nodes.length;
    status.textContent = n ? (n === 1 ? __('1 Eintrag') : __('{n} Einträge', { n })) + ', ' + (g.edges.length === 1 ? __('1 Verbindung') : __('{n} Verbindungen', { n: g.edges.length })) + (g.truncated ? __(' – Auswahl begrenzt auf die am stärksten verbundenen') : '') : '';
    legend.replaceChildren();
    if (!n) {
      canvas.replaceChildren(el('p', 'empty', nav.focus ? __('Dieser Eintrag hat noch keine Verbindungen.') : __('Noch keine Verbindungen. Verknüpfungsfelder und Wiki-Verweise [[Seite]] erscheinen hier als Linien.')));
      listView.replaceChildren();
      panel.hidden = true;
      return;
    }
    // Legende
    for (const [i, t] of g.tables.entries()) {
      const item = el('span', 'mind-legend-item');
      const sw = el('span', 'swatch');
      sw.style.background = color(i);
      item.append(sw, `${t.name}${appSel.value || nav.focus ? '' : ` (${t.appName})`}`);
      legend.append(item);
    }
    const lr = el('span', 'mind-legend-item');
    lr.append(el('span', 'edge-sample ref'), __('Verknüpfung'));
    const lw = el('span', 'mind-legend-item');
    lw.append(el('span', 'edge-sample wiki'), 'Wiki-Verweis');
    legend.append(lr, lw);

    // Grafik
    view = { x: -20, y: -20, w: SIZE + 40, h: SIZE + 40 };
    const s = svg('svg', { class: 'mind-svg', role: 'group', 'aria-label': __('Wissensgraph mit {n} Einträgen', { n }) });
    svgEl = s;
    const edgesG = svg('g', { class: 'mind-edges' });
    edgeEls = g.edges.map((e) => {
      const a = g.nodes[e.from]!;
      const b = g.nodes[e.to]!;
      const l = svg('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `mind-edge ${e.kind}` });
      l.append(svg('title', {}, `${a.label} – ${b.label} (${e.label})`));
      edgesG.append(l);
      return l;
    });
    const nodesG = svg('g', { class: 'mind-nodes' });
    nodeEls.length = 0;
    bodies.length = 0;
    g.nodes.forEach((nd, i) => {
      const r = 6 + Math.min(nd.degree, 12) * 0.9; // Bildschirmpixel
      const grp = svg('g', { class: `mind-node${nd.degree >= 3 ? ' hub' : ''}`, transform: `translate(${nd.x} ${nd.y})`, tabindex: 0, role: 'button', 'aria-label': `${nd.label} (${g.tables[nd.table]?.name ?? ''}), ${nd.degree === 1 ? __('1 Verbindung') : __('{n} Verbindungen', { n: nd.degree })}` });
      grp.dataset.key = nd.key;
      const c = svg('circle', { r });
      c.style.fill = color(nd.table);
      const body = svg('g', { class: 'mind-node-body' });
      body.append(c, svg('text', { y: r + 14, 'text-anchor': 'middle' }, short(nd.label)));
      bodies.push(body);
      grp.append(body);
      grp.addEventListener('click', (ev) => {
        ev.stopPropagation();
        select(i);
      });
      grp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          select(i);
        }
      });
      nodesG.append(grp);
      nodeEls.push(grp);
    });
    s.append(edgesG, nodesG);
    s.addEventListener('click', () => select(null));
    attachPanZoom(s);
    new ResizeObserver(() => applyView()).observe(s);
    const tools = el('div', 'mind-tools');
    tools.append(button('+', 'ghost small', () => zoom(0.7), __('Vergrößern')), button('−', 'ghost small', () => zoom(1 / 0.7), __('Verkleinern')), button('⤢', 'ghost small', () => fit(), __('Einpassen')));
    canvas.replaceChildren(s, tools);
    applyView();
    drawList();
    select(selected);
  }

  function fit() {
    view = { x: -20, y: -20, w: SIZE + 40, h: SIZE + 40 };
    applyView();
  }

  function attachPanZoom(s: SVGSVGElement) {
    const pts = new Map<number, { x: number; y: number }>();
    let moved = false;
    let pinch = 0;
    const toView = (dx: number, dy: number) => {
      const rect = s.getBoundingClientRect();
      const k = view.w / Math.max(Math.min(rect.width, rect.height), 1);
      return { dx: dx * k, dy: dy * k };
    };
    s.addEventListener('pointerdown', (e) => {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = false;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = Math.hypot(a!.x - b!.x, a!.y - b!.y);
      }
    });
    s.addEventListener('pointermove', (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      if (pts.size === 1) {
        const d = toView(e.clientX - p.x, e.clientY - p.y);
        if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 3) {
          moved = true;
          s.setPointerCapture(e.pointerId);
        }
        view = { ...view, x: view.x - d.dx, y: view.y - d.dy };
        applyView();
      }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        const dist = Math.hypot(a!.x - b!.x, a!.y - b!.y);
        if (pinch > 0 && dist > 0) zoom(pinch / dist);
        pinch = dist;
        moved = true;
      }
    });
    const end = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = 0;
    };
    s.addEventListener('pointerup', end);
    s.addEventListener('pointercancel', end);
    // Nach dem Verschieben keinen Klick (Auswahl aufheben) auslösen
    s.addEventListener('click', (e) => {
      if (moved) {
        e.stopPropagation();
        moved = false;
      }
    }, true);
    s.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = s.getBoundingClientRect();
      const side = Math.min(rect.width, rect.height);
      const cx = view.x + ((e.clientX - rect.left - (rect.width - side) / 2) / side) * view.w;
      const cy = view.y + ((e.clientY - rect.top - (rect.height - side) / 2) / side) * view.h;
      zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, cx, cy);
    }, { passive: false });
  }

  function select(i: number | null) {
    selected = i;
    const g = graph!;
    const nb = i === null ? new Set<number>() : neighbors(i);
    nodeEls.forEach((n, j) => {
      n.classList.toggle('selected', j === i);
      n.classList.toggle('near', nb.has(j));
      n.classList.toggle('dim', i !== null && j !== i && !nb.has(j));
      n.setAttribute('aria-pressed', String(j === i));
    });
    edgeEls.forEach((l, k) => {
      const e = g.edges[k]!;
      const on = i !== null && (e.from === i || e.to === i);
      l.classList.toggle('active', on);
      l.classList.toggle('dim', i !== null && !on);
    });
    panel.hidden = false;
    panel.replaceChildren(...(i === null ? [el('h2', undefined, __('Nichts ausgewählt')), el('p', 'meta', __('Einen Eintrag im Graph wählen, um seine Verbindungen zu sehen.'))] : nodeDetails(g.nodes[i]!, i)));
  }

  function nodeDetails(nd: MindNode, i: number): Node[] {
    const g = graph!;
    const t = g.tables[nd.table]!;
    const out: Node[] = [el('h2', undefined, nd.label), el('p', 'meta', `${t.name} · ${t.appName}`)];
    const acts = el('div', 'diag-actions');
    acts.append(button(__('Öffnen'), 'primary small', () => nav.open({ appId: nd.appId, tableId: nd.tableId, recordId: nd.recordId })));
    if (!nav.focus || nav.focus.recordId !== nd.recordId) acts.append(button(__('Umgebung zeigen'), 'ghost small', () => nav.setFocus({ appId: nd.appId, tableId: nd.tableId, recordId: nd.recordId })));
    out.push(acts);
    const conns = g.edges.flatMap((e) => (e.from === i ? [{ other: e.to, e }] : e.to === i ? [{ other: e.from, e }] : []));
    out.push(el('p', 'field-label', conns.length ? __('Verbunden mit ({n})', { n: conns.length }) : __('Keine Verbindungen in dieser Auswahl')));
    const ul = el('ul', 'mind-conns');
    for (const c of conns.sort((a, b) => g.nodes[a.other]!.label.localeCompare(g.nodes[b.other]!.label, 'de'))) {
      const li = el('li');
      li.append(button(g.nodes[c.other]!.label, 'link-button', () => select(c.other)), el('span', 'meta', ` · ${c.e.kind === 'wiki' ? __('Wiki-Verweis') : c.e.label}`));
      ul.append(li);
    }
    out.push(ul);
    return out;
  }

  function drawList() {
    const g = graph!;
    const ul = el('ul', 'mind-list-items');
    const order = g.nodes.map((_, i) => i).sort((a, b) => g.nodes[b]!.degree - g.nodes[a]!.degree || g.nodes[a]!.label.localeCompare(g.nodes[b]!.label, 'de'));
    for (const i of order) {
      const nd = g.nodes[i]!;
      const li = el('li', 'mind-list-item');
      li.dataset.key = nd.key;
      const names = [...neighbors(i)].map((j) => g.nodes[j]!.label).sort((a, b) => a.localeCompare(b, 'de'));
      li.append(
        button(nd.label, 'link-button', () => nav.open({ appId: nd.appId, tableId: nd.tableId, recordId: nd.recordId })),
        el('span', 'meta', ` · ${g.tables[nd.table]?.name ?? ''} · ${nd.degree === 1 ? __('1 Verbindung') : __('{n} Verbindungen', { n: nd.degree })}`),
        el('div', 'mind-list-conns', names.length ? `→ ${names.join(', ')}` : ''),
      );
      ul.append(li);
    }
    listView.replaceChildren(ul);
  }

  appSel.addEventListener('change', () => void load());
  isoBox.addEventListener('change', () => void load());
  depthSel.addEventListener('change', () => void load());
  setMode(mode);
  await load();
}
