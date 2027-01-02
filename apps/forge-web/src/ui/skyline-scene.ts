/**
 * Bild der Skyline (ADR-0116): zeichnet Himmel, Stadt und Wasser aus den Maßen in @forge/view-model. Ein Bild je Tag, die nächsten
 * Tage als Silhouetten dahinter. Häuser sind Schaltflächen über dem Bild, damit Tastatur, Vorlesen und Fokusrahmen wie überall
 * funktionieren. Farben werden nur als Variablen gesetzt (style.css, „Skyline“).
 */
import { BEACON, blend, constellation, contrast, farBodies, floors, headInk, inkOn, layoutHouses, mixColor, moonPath, moonPhase, outline, park, placeLabels, roof, sceneLight, shade, skyAt, steady, VEIL, type House, type Plot, type SkylineItem, type SunTimes } from '@forge/view-model';
import { el } from './dom.ts';

const NS = 'http://www.w3.org/2000/svg';
type Attrs = Record<string, string | number>;
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Node[]): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  e.append(...kids);
  return e;
}
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const clock = (m: number): string => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;

/** Unterhalb dieser Breite fährt das Bild mit der Uhrzeit, statt den ganzen Tag zu zeigen. */
const NARROW = 720;
/** Höhe der Kaimauer mit den Stunden. */
export const QUAY = 26;
/** Freies Wasser zwischen Kaimauer und Bedienung: Nur dort spiegelt sich die Stadt. */
export const WATER = { narrow: 46, wide: 58 };
const LAYERS = 4;
/** Fensterlichter gehen in höchstens so vielen Schritten aus. */
const LIGHT_STEPS = 14;

export interface SceneItem extends SkylineItem {
  label: string;
  /** Erledigt: Licht aus, unabhängig von der Uhrzeit. */
  done: boolean;
  /** Lässt sich auf der Zeitachse verschieben. */
  movable: boolean;
}

export interface SceneDay {
  day: string;
  sun: SunTimes;
  items: SceneItem[];
  /** Erledigtes ohne Uhrzeit: weitere Sterne. */
  stars: number;
}

export interface SceneHost {
  /** Überschrift, ganzer Kopf und Tageswahl: Davor ragt nichts, und der Himmel dahinter bleibt ruhig genug zum Lesen. */
  head(): { name: HTMLElement; title: HTMLElement; days: HTMLElement };
  /** Ordnet die Bedienung für diese Breite an und nennt die Bodenlinie. */
  ground(width: number, narrow: boolean): number;
  describe(x: SceneItem): string;
  picked(id: string): void;
  moved(id: string, start: number): void;
  /** Ziehen am Himmel: neue Uhrzeit. */
  dragged(minute: number): void;
  /** Lage der Zeitachse und der gezeigten Uhrzeit darauf. */
  placed(view: { left: number; width: number; at: number }): void;
}

interface Near {
  item: SceneItem;
  house: House;
  g: SVGGElement;
  hit: HTMLButtonElement;
  label: { g: SVGGElement; y: number } | null;
}

interface Area {
  l: number;
  r: number;
  t: number;
  b: number;
}

export class SkylineScene {
  readonly element = el('div', 'sky-stage');
  /** Beginn der Zeitachse in Minuten; sie endet um Mitternacht. */
  from = 360;
  readonly houses = el('div', 'sky-houses');
  private readonly art = svg('svg', { class: 'sky-art', 'aria-hidden': 'true' });
  private days: SceneDay[] = [];
  private index = 0;
  private selected: string | null = null;
  private minute = 0;
  /** Minute, auf die das Bild am Handy zeigt: die Uhrzeit oder das gewählte Haus. */
  private aim = 0;
  private W = 0;
  private ground = 0;
  private px = 1;
  private off = 0;
  private cam = 0;
  private near: Near[] = [];
  private lit = '';
  /** Gerade gezogen: Das Loslassen zählt nicht zusätzlich als Antippen. */
  private dropped = false;
  private area: Record<'name' | 'title' | 'days', Area> = { name: { l: 0, r: 0, t: 0, b: 0 }, title: { l: 0, r: 0, t: 0, b: 0 }, days: { l: 0, r: 0, t: 0, b: 0 } };
  private readonly layers = Array.from({ length: LAYERS }, () => {
    const inner = svg('g');
    return { g: svg('g', { class: 'sky-layer' }, inner), inner };
  });
  private readonly city = svg('g', { id: 'sky-city' });
  private readonly mirror = svg('use', { href: '#sky-city', class: 'sky-mirror' });
  private readonly labels = svg('g', { class: 'sky-labels' });
  private readonly veil = svg('rect', { class: 'sky-veil', fill: 'url(#sky-veil)' });
  private readonly sun = svg('g', { class: 'sky-sun' }, svg('circle', { r: 260, fill: 'url(#sky-halo)' }), svg('circle', { class: 'sky-disc' }));
  private readonly moon = svg('g', { class: 'sky-moon' }, svg('circle', { r: 190, fill: 'url(#sky-moonlight)' }), svg('path'));
  private readonly stars = svg('g', { class: 'sky-stars' });
  private readonly sign = svg('g', { class: 'sky-sign' });
  private readonly glint = svg('g', { class: 'sky-glint' });
  private readonly hours = svg('g', { class: 'sky-hours' });
  /** Auf der Kaimauer: Strich für die echte Uhrzeit, Punkt für die gezeigte (am Handy, sonst zeigt sie der Regler). */
  private readonly here = svg('path', { class: 'sky-here' });
  private readonly shown = svg('circle', { class: 'sky-shown', r: 7 });

  constructor(private readonly host: SceneHost) {
    this.houses.setAttribute('role', 'listbox');
    this.houses.setAttribute('aria-orientation', 'horizontal');
    this.element.append(this.art, this.houses);
    new ResizeObserver(() => this.build()).observe(this.element);
    this.dragSky();
    this.houses.addEventListener('keydown', (e) => this.keys(e));
  }

  private x = (m: number): number => this.off + (m - this.from) * this.px;
  private get narrow(): boolean {
    return this.W < NARROW;
  }
  private get plot(): Plot {
    const { title, days } = this.area;
    return {
      x: this.x,
      perMinute: this.px,
      // Über jedem Haus bleibt Platz für seine Beschriftung, am Handy gibt es keine
      ceiling: (left) => Math.max(70, this.ground - (this.narrow ? Math.max(title.b, days.b) + 20 : Math.max(days.b, left < title.r + 20 ? title.b : 0) + 68)),
    };
  }

  private measure(): void {
    const stage = this.element.getBoundingClientRect();
    for (const [k, e] of Object.entries(this.host.head())) {
      const r = e.getBoundingClientRect();
      this.area[k as 'name'] = { l: r.left - stage.left, r: r.right - stage.left, t: r.top - stage.top, b: r.bottom - stage.top };
    }
  }

  /** Tage setzen. Neue Häuser wachsen aus dem Boden, unveränderte behalten ihren Platz und schalten nur das Licht. */
  show(days: SceneDay[], index: number, selected: string | null): void {
    const same = index === this.index && this.days.length > 0;
    const shape = (d: SceneDay[]) => JSON.stringify(d.map((x) => [x.day, ...x.items.map((i) => [i.id, i.start, i.end, i.focus, i.label, i.group])]));
    const low = this.area.title.b;
    if (this.W) this.measure();
    const keep = same && Math.abs(low - this.area.title.b) < 4 && shape(days) === shape(this.days);
    const before = same ? new Map(this.near.map((n) => [n.item.id, n.item.start] as const)) : null;
    this.days = days;
    this.index = index;
    this.selected = selected;
    if (keep && this.near.length === days[index]!.items.length) {
      for (const n of this.near) {
        n.item = days[index]!.items.find((i) => i.id === n.item.id)!;
        this.name(n);
        this.shift(n, 0);
      }
      this.lit = '';
      this.time(this.minute);
      this.select(selected);
    } else this.fill(before);
  }

  /** `aim`: Am Handy fährt das Bild zum gewählten Haus. */
  select(id: string | null, aim = false): void {
    this.selected = id;
    for (const n of this.near) {
      const on = n.item.id === id;
      n.g.classList.toggle('on', on);
      n.label?.g.classList.toggle('on', on);
      n.hit.setAttribute('aria-selected', String(on));
      n.hit.tabIndex = on ? 0 : -1;
      if (!on || !aim || !this.narrow) continue;
      this.aim = (n.item.start + n.item.end) / 2;
      this.element.classList.add('glide');
      this.draw();
    }
    if (!this.near.some((n) => n.item.id === id) && this.near[0]) this.near[0].hit.tabIndex = 0;
  }

  /** Haus mit der Tastatur betreten. */
  enter(id: string): void {
    this.near.find((n) => n.item.id === id)?.hit.focus({ preventScroll: true });
  }

  /** Alles, was von der Größe und der Zeitachse abhängt; `force` = die Achse beginnt jetzt früher oder später. */
  build(force = false): void {
    const { clientWidth: W, clientHeight: H } = this.element;
    if (!W || !H || !this.days.length) return;
    const ground = Math.round(this.host.ground(W, W < NARROW));
    this.art.setAttribute('viewBox', `0 0 ${W} ${this.element.clientHeight}`);
    if (!force && W === this.W && ground === this.ground) return;
    this.W = W;
    this.ground = ground;
    this.measure();
    const { narrow } = this;
    this.off = narrow ? 24 : clamp(W * 0.036, 28, 56);
    this.px = narrow ? 0.86 : (W - 2 * this.off) / (1440 - this.from);
    this.sun.lastElementChild!.setAttribute('r', String(narrow ? 22 : 28));
    this.stars.replaceChildren(...Array.from({ length: 150 }, (_, i) => svg('circle', { cx: (steady(`x${i}`) * W).toFixed(1), cy: (steady(`y${i}`) ** 1.25 * (ground - 40)).toFixed(1), r: (0.5 + steady(`r${i}`) ** 3 * 1.3).toFixed(2) })));
    const marks = Array.from({ length: 25 }, (_, i) => i).filter((t) => t * 60 >= this.from && (narrow || t % (this.px * 180 < 70 ? 6 : 3) === 0));
    this.hours.replaceChildren(...marks.map((t) => svg('text', { x: this.x(t * 60).toFixed(1), y: ground + QUAY / 2 + 4.5 }, document.createTextNode(String(t)))));
    const shore = ground + QUAY, water = narrow ? WATER.narrow : WATER.wide;
    // Licht auf dem Wasser; am Rechner steht dort die große Uhrzeit
    this.glint.replaceChildren(...Array.from({ length: narrow ? 5 : 0 }, (_, i) => svg('rect', { y: shore + 6 + i * 8, height: 1.6, rx: 1 })));
    const stop = (offset: number, cls: string, opacity?: number) => svg('stop', { offset, class: cls, ...(opacity === undefined ? {} : { 'stop-opacity': opacity }) });
    const vertical = { x1: 0, y1: 0, x2: 0, y2: 1 };
    this.art.replaceChildren(
      svg('defs', {},
        svg('radialGradient', { id: 'sky-halo' }, stop(0, 'h1'), stop(0.35, 'h2'), stop(1, 'h3')),
        svg('radialGradient', { id: 'sky-moonlight' }, stop(0, 'm', 0.24), stop(0.3, 'm', 0.09), stop(0.65, 'm', 0.02), stop(1, 'm', 0)),
        svg('linearGradient', { id: 'sky-veil', ...vertical }, stop(0.66, 'v'), stop(1, 'v', 0)),
        svg('linearGradient', { id: 'sky-water', gradientUnits: 'userSpaceOnUse', x1: 0, y1: shore, x2: 0, y2: shore + water }, stop(0, 'w1'), stop(1, 'w2')),
        svg('linearGradient', { id: 'sky-haze', ...vertical }, stop(0, 'z', 0), stop(1, 'z', 0.5)),
        svg('linearGradient', { id: 'sky-round', x1: 1, y1: 0, x2: 0, y2: 0 }, stop(0, 'c1', 0.7), stop(0.3, 'c1', 0), stop(1, 'c2')),
        svg('linearGradient', { id: 'sky-round-left', x1: 0, y1: 0, x2: 1, y2: 0 }, stop(0, 'c1', 0.7), stop(0.3, 'c1', 0), stop(1, 'c2')),
        svg('linearGradient', { id: 'sky-fade', ...vertical }, stop(0, 'f', 0.55), stop(1, 'f', 0)),
        svg('mask', { id: 'sky-shore', maskUnits: 'userSpaceOnUse', x: 0, y: ground, width: W, height: 400 }, svg('rect', { x: 0, y: shore, width: W, height: water + 6, fill: 'url(#sky-fade)' })),
        svg('clipPath', { id: 'sky-land' }, svg('rect', { x: -4000, y: 0, width: 9000, height: ground }))),
      this.veil, this.stars, this.sign, this.moon, this.sun,
      svg('g', { 'clip-path': 'url(#sky-land)' }, this.hills(), ...[...this.layers].reverse().map((l) => l.g), svg('rect', { x: 0, y: ground - 150, width: W, height: 150, fill: 'url(#sky-haze)' })),
      this.labels,
      svg('rect', { x: 0, y: ground, width: W, height: 3000, fill: 'url(#sky-water)' }),
      svg('g', { mask: 'url(#sky-shore)' }, this.mirror),
      this.glint,
      svg('rect', { x: 0, y: ground, width: W, height: QUAY, class: 'sky-quay' }),
      svg('rect', { x: 0, y: ground - 1, width: W, height: 2, class: 'sky-edge' }),
      this.here, this.hours, this.shown);
    this.mirror.setAttribute('transform', `translate(0 ${ground * 2 + QUAY}) scale(1 -1)`);
    this.fill(null);
  }

  /** Sanfte Hügel: Auch ein leerer Tag hat einen Horizont. */
  private hills(): SVGElement {
    const { W, ground } = this;
    const seed = this.days[0] ? steady(this.days[0].day) * 6 : 0;
    const line = (high: number, wave: number, phase: number) => {
      let d = `M-20 ${ground}`;
      for (let x = -20; x <= W + 20; x += 20) d += `L${x} ${(ground - high * (0.62 + 0.3 * Math.sin(x / wave + phase) + 0.14 * Math.sin(x / (wave * 0.37) + phase * 2))).toFixed(1)}`;
      return `${d}V${ground}Z`;
    };
    return svg('g', { class: 'sky-hills' }, svg('path', { d: line(74, 190, seed), class: 'back' }), svg('path', { d: line(44, 120, seed + 2) }));
  }

  /** Häuser neu setzen. `before` = Häuser, die schon standen, mit ihrem Beginn; weitere wachsen aus dem Boden. */
  private fill(before: ReadonlyMap<string, number> | null): void {
    if (!this.W || !this.days.length) return;
    const { plot, ground } = this;
    const today = this.days[this.index]!;
    this.layers.forEach((l, i) => {
      const day = this.days[i];
      if (i === this.index || !day) return l.inner.replaceChildren();
      l.inner.replaceChildren(svg('path', { transform: `translate(0 ${ground})`, d: layoutHouses(day.items, { ...plot, ceiling: () => ground * 0.62 }).map((h) => farBodies(h).map((b) => outline({ ...b, x: b.x + h.x })).join('')).join('') }));
    });
    this.near = layoutHouses(today.items, plot).map((house) => {
      const item = today.items.find((i) => i.id === house.id)!;
      const g = this.drawHouse(house);
      if (before && !before.has(house.id)) g.firstElementChild!.classList.add('grow');
      const near: Near = { item, house, g, hit: el('button', 'sky-hit'), label: null };
      this.dress(near);
      return near;
    });
    const trees = park(today.items, this.from + 25, 1425, plot).map((t) => {
      const y = ground - 7 - t.r;
      return { trunk: `M${t.x.toFixed(1)} ${ground}V${y.toFixed(1)}`, crown: svg('ellipse', { cx: t.x.toFixed(1), cy: y.toFixed(1), rx: t.r.toFixed(1), ry: (t.r * t.tall).toFixed(1) }) };
    });
    this.city.replaceChildren(svg('g', { class: 'sky-park' }, svg('path', { d: trees.map((t) => t.trunk).join('') || 'M0 0' }), ...trees.map((t) => t.crown)), ...this.near.map((n) => n.g));
    this.layers[this.index]!.inner.replaceChildren(this.city);
    // Reihenfolge für Tastatur und Vorlesen: nach Uhrzeit
    this.houses.replaceChildren(...[...this.near].sort((a, b) => a.item.start - b.item.start || a.item.end - b.item.end).map((n) => n.hit));
    this.drawLabels();
    this.lit = '';
    this.depth();
    this.moon.lastElementChild!.setAttribute('d', moonPath(moonPhase(today.day), 17) || 'M0 0');
    if (!before) this.aim = this.minute;
    this.time(this.minute);
    // Ist das gewählte Haus neu oder steht es jetzt woanders, fährt das Bild am Handy mit
    const chosen = today.items.find((x) => x.id === this.selected);
    this.select(this.selected, !!before && !!chosen && before.get(chosen.id) !== chosen.start);
  }

  private drawHouse(h: House): SVGGElement {
    const rise = svg('g', { class: 'sky-rise' });
    const lights = svg('g', { class: 'sky-lights' });
    for (const b of h.bodies) {
      const d = outline(b);
      rise.append(svg('path', { d, class: 'sky-wall' }));
      if (b.form === 'round') rise.append(svg('path', { d, class: 'sky-bulge' }));
      else rise.append(svg('path', { d: shade(b, true), class: 'sky-side right' }), svg('path', { d: shade(b, false), class: 'sky-side left' }));
      const rows = floors(b);
      if (!rows.length) continue;
      rise.append(svg('path', { d: rows.join(''), class: 'sky-glass' }));
      const per = Math.ceil(rows.length / LIGHT_STEPS);
      for (let i = 0; i < rows.length; i += per) {
        const p = svg('path', { d: rows.slice(i, i + per).join(''), opacity: steady(`${h.id}${b.x}${i}`) > 0.24 ? 1 : 0.3 });
        p.style.setProperty('--i', String(i / per));
        lights.append(p);
      }
    }
    rise.append(lights);
    const top = roof(h);
    if (top) rise.append(svg('path', { d: top, class: 'sky-mast' }));
    if (h.beacon) {
      const main = h.bodies.reduce((a, b) => (b.h > a.h ? b : a));
      rise.append(svg('circle', { cx: (main.x + main.w / 2).toFixed(1), cy: (-h.h - BEACON + 1).toFixed(1), r: 2.8, class: 'sky-beacon' }));
    }
    rise.append(svg('path', { d: h.bodies.map(outline).join(''), class: 'sky-ring' }));
    rise.style.setProperty('--at', String(Math.round(h.x / 24)));
    return svg('g', { class: `sky-house ${h.form}${h.row ? ' behind' : ''}`, transform: `translate(${h.x.toFixed(1)} ${this.ground})` }, rise);
  }

  /** Schaltfläche über dem Haus, mindestens 24 px breit; hintere Häuser liegen unter vorderen. */
  private dress(n: Near): void {
    const { hit, house } = n;
    const w = Math.max(house.w, 24), h = house.h + (house.beacon ? BEACON : 0);
    hit.type = 'button';
    hit.setAttribute('role', 'option');
    hit.dataset.role = 'sky-house';
    hit.dataset.recordId = house.id;
    for (const [k, v] of Object.entries({ left: `${house.x - (w - house.w) / 2}px`, width: `${w}px`, height: `${h}px`, top: `${this.ground - h}px`, 'z-index': String(100 - house.row) })) hit.style.setProperty(k, v);
    hit.addEventListener('pointerenter', () => n.g.classList.add('near'));
    hit.addEventListener('pointerleave', () => n.g.classList.remove('near'));
    this.name(n);
    this.dragHouse(n);
  }

  private name(n: Near): void {
    n.hit.title = this.host.describe(n.item);
    n.hit.setAttribute('aria-label', n.hit.title);
    n.hit.classList.toggle('movable', n.item.movable);
  }

  private drawLabels(): void {
    this.labels.replaceChildren();
    if (this.narrow) return;
    const pen = document.createElement('canvas').getContext('2d')!;
    pen.font = '600 14px Helvetica, "Helvetica Neue", Arial, sans-serif';
    const text = new Map(this.near.map(({ item }) => [item.id, item.label.length > 30 ? `${item.label.slice(0, 29).trimEnd()}…` : item.label]));
    const around = (a: Area) => ({ l: a.l - 12, r: a.r + 16, t: a.t - 10, b: a.b + 10 });
    for (const s of placeLabels(this.near.map((n) => n.house), this.ground, this.W, (id) => Math.max(pen.measureText(text.get(id)!).width, 40), [around(this.area.title), around(this.area.days)])) {
      const n = this.near.find((x) => x.item.id === s.id)!;
      const anchor = { x: s.x, 'text-anchor': s.end ? 'end' : 'start' };
      const g = svg('g', { class: 'sky-label' },
        svg('path', { d: `M${s.x} ${s.y + 7}V${this.ground - n.house.h - (n.house.beacon ? BEACON + 4 : 3)}` }),
        svg('text', { ...anchor, y: s.y - 16, class: 'when' }, document.createTextNode(clock(n.item.start))),
        svg('text', { ...anchor, y: s.y }, document.createTextNode(text.get(s.id)!)));
      n.label = { g, y: s.y - 10 };
      this.labels.append(g);
    }
  }

  /** Spätere Tage stehen kleiner und blasser dahinter, vergangene sind nach vorn aus dem Bild. */
  private depth(): void {
    this.layers.forEach((l, i) => {
      const k = i - this.index;
      l.g.style.transformOrigin = `${this.W / 2}px ${this.ground}px`;
      l.g.style.transform = k < 0 ? 'translateY(26%) scale(1.5)' : k ? `translateX(${k * 22}px) scale(${1 - k * 0.07}, ${0.84 - k * 0.06})` : 'none';
      l.g.setAttribute('class', `sky-layer ${k < 0 ? 'gone' : `k${k}`}`);
    });
  }

  /** Neue Uhrzeit. `follow`: Am Handy zeigt das Bild wieder auf sie; ohne das bleibt es beim gewählten Haus. */
  time(minute: number, follow = false): void {
    if (follow || this.aim === this.minute) this.aim = minute;
    this.minute = minute;
    if (follow) this.element.classList.remove('glide');
    if (this.W && this.days.length) this.draw();
  }

  /** Alles, was von der Uhrzeit abhängt. */
  private draw(): void {
    const { W, ground, narrow, minute, area } = this;
    const today = this.days[this.index]!;
    const { sun } = today;
    const light = sceneLight(minute, sun, Number(today.day.slice(5, 7)));
    const { night } = light;
    const rows = ([[area.name, 3], [{ ...area.title, t: area.name.b + 8 }, 4.5], [area.days, 4.5]] as const).flatMap(([a, need]) => [a.t, a.b].map((y) => ({ at: y / ground, need })));
    const { ink, veil } = headInk(light, rows);
    const low = Math.max(area.title.b, area.days.b);
    this.veil.setAttribute('width', String(W));
    this.veil.setAttribute('height', (low / 0.66).toFixed(1));
    const veiled = (y: number) => blend(skyAt(light, y / ground), VEIL, veil * clamp((low / 0.66 - y) / (low / 0.66 - low), 0, 1));
    const root = (this.element.parentElement ?? this.element).style;
    const set = {
      '--zenith': light.zenith, '--middle': light.middle, '--horizon': light.horizon, '--wall': light.wall, '--shade': light.shade, '--glass': light.glass,
      '--water': light.water, '--deep': light.deep, '--tree': light.tree, '--hills': light.hills, '--far1': light.far[0], '--far2': light.far[1], '--far3': light.far[2],
      '--tower': light.walls.tower, '--round': light.walls.round, '--stepped': light.walls.stepped, '--gabled': light.walls.gabled,
      '--quay': mixColor(light.shade, '#0b1433', 0.62), '--night': night.toFixed(3), '--ink': ink, '--veil': veil.toFixed(2), '--ring': inkOn(skyAt(light, 0.8)), '--ground': `${ground}px`,
    };
    for (const [k, v] of Object.entries(set)) root.setProperty(k, v);

    this.cam = narrow ? clamp(this.x(this.aim) - W * 0.4, 0, Math.max(0, this.x(1440) + 24 - W)) : 0;
    for (const [i, l] of this.layers.entries()) l.inner.style.transform = `translateX(${-this.cam * (i === this.index ? 1 : 0.75)}px)`;
    for (const e of [this.hours, this.here, this.shown, this.houses]) e.style.transform = `translateX(${-this.cam}px)`;
    this.mirror.style.translate = `${-this.cam}px 0`;
    this.shown.setAttribute('cx', this.x(minute).toFixed(1));
    this.shown.setAttribute('cy', String(ground));

    // Sonne: im Sommer höher als im Winter
    const at = this.x(minute) - this.cam;
    const arc = Math.sin(clamp((minute - sun.rise) / (sun.set - sun.rise), 0, 1) * Math.PI);
    const under = minute < sun.rise ? (sun.rise - minute) * 1.6 : minute > sun.set ? (minute - sun.set) * 1.9 : 0;
    const high = Math.min(ground * (0.36 + clamp((sun.set - sun.rise - 470) / 520, 0, 1) * 0.24), ground - (narrow ? low + 46 : 110));
    this.sun.setAttribute('transform', `translate(${at.toFixed(1)} ${(ground - 16 - arc * high + under).toFixed(1)})`);
    // Mond: abends nach rechts ziehend, morgens tief im Westen
    const late = clamp((minute - sun.set) / Math.max(60, 1440 - sun.set), 0, 1);
    const moon = minute < sun.noon ? { x: W * (narrow ? 0.72 : 0.5), y: ground * (0.42 + 0.3 * clamp(minute / sun.rise, 0, 1)) } : { x: W * (0.58 + late * 0.3), y: ground * ((narrow ? 0.6 : 0.2) + late ** 2 * (narrow ? 0.14 : 0.42)) };
    this.moon.setAttribute('transform', `translate(${moon.x.toFixed(1)} ${moon.y.toFixed(1)}) rotate(${minute < sun.noon ? -28 : 28})`);
    const dark = night > 0.5;
    this.element.classList.toggle('dark', dark);
    for (const [i, r] of [...this.glint.children].entries()) {
      const w = 16 + ((i * 37) % 23) * 0.9;
      r.setAttribute('x', ((dark ? moon.x : at) - w / 2 + Math.sin(i * 2.3 + 1) * 8).toFixed(1));
      r.setAttribute('width', w.toFixed(1));
    }
    this.glint.style.opacity = String(dark ? night * 0.22 : under > 60 ? 0 : (1 - under / 60) * (0.35 + 0.45 * (1 - arc)));

    // Eine Schriftfarbe für alle Beschriftungen, solange sie überall lesbar ist
    const inks = this.near.flatMap((n) => (n.label ? [inkOn(veiled(n.label.y))] : []));
    const most = inks.filter((c) => c === inks[0]).length * 2 >= inks.length ? inks[0]! : inks.find((c) => c !== inks[0])!;
    for (const n of this.near) {
      n.g.classList.toggle('from-left', n.item.start >= minute);
      const off = this.isOff(n.item);
      n.g.classList.toggle('off', off);
      if (!n.label) continue;
      n.label.g.classList.toggle('off', off);
      const bg = veiled(n.label.y);
      n.label.g.style.color = contrast(bg, most) >= 4.5 ? most : inkOn(bg);
      n.label.g.style.setProperty('--sky', bg);
    }
    this.drawSign(today);
    this.host.placed({ left: this.off, width: this.x(1440) - this.off, at: this.x(minute) - this.off });
  }

  /** Markiert die echte Uhrzeit auf der Kaimauer, solange das Bild eine andere zeigt. */
  mark(minute: number | null): void {
    this.here.setAttribute('d', minute === null || !this.W ? 'M0 0' : `M${this.x(minute).toFixed(1)} ${this.ground + 1}v${QUAY - 1}`);
  }

  /** Licht aus: erledigt, oder ein Termin ist zur gezeigten Uhrzeit vorbei. */
  private isOff(x: SceneItem): boolean {
    return x.done || (x.event && x.end <= this.minute);
  }

  get allOff(): boolean {
    const items = this.days[this.index]?.items ?? [];
    return items.length > 0 && items.every((x) => this.isOff(x));
  }

  /** Jedes Haus ohne Licht und alles Erledigte ohne Uhrzeit steht nachts als Stern am Himmel. */
  private drawSign(day: SceneDay): void {
    const off = this.near.filter((n) => this.isOff(n.item));
    const key = `${off.map((n) => n.item.id).join()} ${day.stars}`;
    if (key === this.lit) return;
    this.lit = key;
    const { title, days } = this.area;
    // Am Handy steht das ganze Sternbild im Bild, auch wenn die Stadt breiter ist
    const axis = this.narrow ? { at: 30, per: (this.W - 60) / (1440 - this.from) } : { at: this.off, per: this.px };
    const star = (id: string, minute: number, weight: number, roof = Infinity) => ({ id, x: axis.at + (minute - this.from) * axis.per, weight, roof: this.narrow ? Infinity : roof });
    const points = constellation(
      // Der Stern steht über der Beschriftung seines Hauses, nicht auf ihr
      [...off.map((n) => star(n.item.id, (n.item.start + n.item.end) / 2, n.item.focus === null ? n.house.h / this.ground : 1, n.label ? n.label.y - 12 : this.ground - n.house.h)), ...Array.from({ length: Math.min(day.stars, 12) }, (_, i) => star(`${day.day}-${i}`, this.from + 60 + steady(`${day.day}${i}`) * (1320 - this.from), 0.3))],
      this.ground,
      (x) => (this.narrow || x < title.r + 24 ? Math.max(title.b, this.narrow ? days.b : 0) + 22 : days.b + 20),
    );
    this.sign.replaceChildren(
      ...points.slice(1).map((p, i) => {
        const line = svg('path', { d: `M${points[i]!.x.toFixed(1)} ${points[i]!.y.toFixed(1)}L${p.x.toFixed(1)} ${p.y.toFixed(1)}`, pathLength: 1 });
        line.style.setProperty('--i', String(i));
        return line;
      }),
      ...points.flatMap((p) => [svg('circle', { cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: (p.r * 3.4).toFixed(1), class: 'glow' }), svg('circle', { cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: p.r.toFixed(1) })]));
  }

  private keys(e: KeyboardEvent): void {
    const list = [...this.houses.children] as HTMLButtonElement[];
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: list.length - 1 }[e.key];
    if (at < 0 || to === undefined) return;
    e.preventDefault();
    const next = list[clamp(to, 0, list.length - 1)]!;
    this.host.picked(next.dataset.recordId!);
    next.focus({ preventScroll: true });
  }

  private drop(): void {
    this.dropped = true;
    setTimeout(() => (this.dropped = false));
  }

  /**
   * Am Himmel ziehen stellt die Uhrzeit: am Rechner folgt die Sonne dem Zeiger, am Handy die Stadt dem Finger. Dort füllen die Häuser
   * das halbe Bild, deshalb darf der Finger auch auf einem Haus beginnen; nur selbst eingeplante schieben sich dann selbst.
   */
  private dragSky(): void {
    let from: { x: number; minute: number; slack: number } | null = null;
    this.element.addEventListener('pointerdown', (e) => {
      const hit = (e.target as Element).closest('.sky-hit');
      if (e.button || (hit && (!this.narrow || hit.classList.contains('movable')))) return;
      from = { x: e.clientX, minute: this.narrow ? this.aim : this.minute, slack: hit ? 8 : 2 };
      if (!hit) this.element.setPointerCapture(e.pointerId);
    });
    this.element.addEventListener('pointermove', (e) => {
      if (!from || Math.abs(e.clientX - from.x) <= from.slack) return;
      from.slack = 0;
      this.host.dragged(clamp(Math.round(from.minute + ((e.clientX - from.x) / this.px) * (this.narrow ? -1 : 1)), this.from, 1439));
    });
    for (const t of ['pointerup', 'pointercancel'] as const)
      this.element.addEventListener(t, () => {
        if (from && !from.slack) this.drop();
        from = null;
      });
  }

  /** Haus samt Schaltfläche und Beschriftung um so viele Minuten verschieben. */
  private shift({ item, house, g, hit, label }: Near, minutes: number): void {
    const px = minutes * this.px;
    g.setAttribute('transform', `translate(${(house.x + px).toFixed(1)} ${this.ground})`);
    hit.style.translate = `${px}px 0`;
    if (!label) return;
    label.g.style.translate = `${px}px 0`;
    label.g.querySelector('.when')!.textContent = clock(item.start + minutes);
  }

  /** Selbst eingeplante Häuser lassen sich an eine andere Uhrzeit ziehen, in Viertelstunden. */
  private dragHouse(n: Near): void {
    let from: { x: number; moved: boolean } | null = null;
    let start = 0;
    const { hit, house } = n;
    hit.addEventListener('click', () => this.dropped || this.host.picked(house.id));
    hit.addEventListener('pointerdown', (e) => {
      if (e.button || !n.item.movable) return;
      from = { x: e.clientX, moved: false };
      // Gleich festhalten: Ein schmales Haus verlöre bei einer schnellen Bewegung sonst den Zeiger
      hit.setPointerCapture(e.pointerId);
    });
    hit.addEventListener('pointermove', (e) => {
      if (!from || (!from.moved && Math.abs(e.clientX - from.x) < 6)) return;
      from.moved = true;
      start = clamp(Math.round((n.item.start + (e.clientX - from.x) / this.px) / 15) * 15, this.from, 1440 - (n.item.end - n.item.start));
      this.shift(n, start - n.item.start);
    });
    const end = (keep: boolean) => {
      const moved = from?.moved;
      from = null;
      if (!moved) return;
      this.drop();
      if (keep && start !== n.item.start) this.host.moved(house.id, start);
      else this.shift(n, 0);
    };
    hit.addEventListener('pointerup', () => end(true));
    hit.addEventListener('pointercancel', () => end(false));
  }
}
