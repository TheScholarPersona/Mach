/**
 * Stadt der Skyline (ADR-0116): Aus Terminen und Aufgaben eines Tages werden Häuser. Breite = Dauer, Höhe = Gewicht,
 * Bauform = Kalender oder Lebensbereich. Hier entstehen Maße und Pfade, freie Zeit und Lücken; gezeichnet wird in der Oberfläche.
 */
import type { BuildingForm } from './sky.ts';

export interface SkylineItem {
  id: string;
  /** Minuten seit Mitternacht. */
  start: number;
  end: number;
  group: string;
  event: boolean;
  /** Rang im Fokus des Tages ab 0, sonst null. */
  focus: number | null;
}

// ================= Zeit =================

/** Von 7 bis 23 Uhr zählt freie Zeit; dort werden auch Lücken gesucht. */
export const DAY_START = 420;
export const DAY_END = 1380;
/** Neue Häuser beginnen an anderen Tagen am liebsten ab 9 Uhr. */
const PREFERRED = 540;

type Span = readonly [from: number, to: number];

/** Belegte Zeit ohne Überschneidungen, nach Beginn. */
export function busySpans(items: readonly { start: number; end: number }[]): [number, number][] {
  const out: [number, number][] = [];
  for (const { start, end } of [...items].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

/** Freie Abschnitte zwischen `from` und `to`. */
export function freeSpans(items: readonly { start: number; end: number }[], from: number, to: number): Span[] {
  const out: Span[] = [];
  let at = from;
  for (const [a, b] of busySpans(items)) {
    if (b <= at || a >= to) continue;
    if (a > at) out.push([at, a]);
    at = b;
  }
  if (at < to) out.push([at, to]);
  return out;
}

export const freeMinutes = (items: readonly { start: number; end: number }[], from: number): number => freeSpans(items, Math.max(from, DAY_START), DAY_END).reduce((n, [a, b]) => n + b - a, 0);

/**
 * Nächste Lücke für eine Aufgabe: `minutes` lang, sonst eine Viertelstunde. `now` = aktuelle Minute, wenn der Tag heute ist.
 * Beginn auf Viertelstunden; vor 9 Uhr nur, wenn danach nichts mehr frei ist.
 */
export function nextGap(items: readonly { start: number; end: number }[], minutes: number, now: number | null): { start: number; minutes: number } | null {
  const earliest = Math.max(DAY_START, now ?? 0);
  for (const need of new Set([minutes, 15])) {
    for (const [from, to] of [[Math.max(earliest, PREFERRED), DAY_END], [earliest, DAY_END]] as const) {
      for (const [a, b] of freeSpans(items, from, to)) {
        const start = Math.ceil(a / 15) * 15;
        if (b - start >= need) return { start, minutes: need };
      }
    }
  }
  return null;
}

// ================= Bauform und Höhe =================

const FORM_WORDS: readonly [BuildingForm, RegExp][] = [
  ['round', /gesund|sport|körper|mental|energie|erholung|fitness|arzt|training|bewegung|health|wellness|doctor/i],
  ['gabled', /liebe|familie|freund|partner|privat|gemeinschaft|eltern|kinder|geburtstag|love|family|friend|home|personal|birthday/i],
  ['stepped', /spiel|hobby|kreativ|reise|abenteuer|freizeit|lebensstil|zuhause|urlaub|musik|kultur|play|travel|leisure|holiday|feiertag/i],
  ['tower', /arbeit|karriere|business|beruf|büro|firma|projekt|finanz|vermögen|sinn|wachstum|kunde|work|career|office|finance|client/i],
];
const FORMS: readonly BuildingForm[] = ['tower', 'round', 'stepped', 'gabled'];

/** Gleichbleibende Zahl zwischen 0 und 1 aus einem Text. */
export function steady(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

/** Bauform einer Gruppe: bekannte Wörter der vier Lebenssäulen, sonst fest aus dem Namen. */
export function buildingForm(group: string): BuildingForm {
  return FORM_WORDS.find(([, re]) => re.test(group))?.[0] ?? FORMS[Math.floor(steady(group) * FORMS.length)]!;
}

/** Gewicht 0–1: Fokus überragt alles, Termine stehen über Aufgaben; die Abstufung je Eintrag bleibt immer gleich. */
function weight(x: SkylineItem): number {
  if (x.focus !== null) return 1 - Math.min(x.focus, 2) * 0.11;
  const vary = steady(x.id);
  return x.event ? 0.3 + vary * 0.32 + Math.min(x.end - x.start, 180) / 1800 : 0.16 + vary * 0.24;
}

// ================= Häuser =================

/** Ein Baukörper: Abstand zum linken Rand des Hauses, Breite, Höhe. */
export interface Body {
  form: BuildingForm;
  x: number;
  w: number;
  h: number;
}

export interface House {
  id: string;
  form: BuildingForm;
  x: number;
  w: number;
  h: number;
  /** 0 = vorderste Reihe; Überschneidungen stehen dahinter und höher. */
  row: number;
  bodies: Body[];
  /** Dach mit Mast und Leuchtfeuer. */
  beacon: boolean;
}

export interface Plot {
  /** Lage und Breite eines Zeitpunkts bzw. einer Minute. */
  x(minute: number): number;
  perMinute: number;
  /** Größte Höhe über dem Boden für ein Haus in diesem Bereich. */
  ceiling(left: number, right: number): number;
}

/** So weit ragt ein Haus mindestens über das Haus davor. */
const STEP = 34;
/** Dach, Mast und Leuchtfeuer über einem Haus im Fokus. */
export const BEACON = 52;

interface Placed {
  item: SkylineItem;
  house: House;
  /** Häuser, die davor stehen. */
  front: Placed[];
}

/** Maße aller Häuser eines Tages, von hinten nach vorn sortiert. */
export function layoutHouses(items: readonly SkylineItem[], plot: Plot): House[] {
  const placed: Placed[] = [];
  // Kurze zuerst: Sie stehen vorn. Was sie überlappt, kommt dahinter und wird höher.
  const order = [...items].sort((a, b) => a.end - a.start - (b.end - b.start) || Number(a.focus !== null) - Number(b.focus !== null) || a.start - b.start || (a.id < b.id ? -1 : 1));
  for (const item of order) {
    const front = placed.filter((p) => p.item.start < item.end && p.item.end > item.start);
    const x = plot.x(item.start) + 2;
    const w = Math.max((item.end - item.start) * plot.perMinute - 4, 9);
    const top = plot.ceiling(x, x + w) - (item.focus !== null ? BEACON : 0);
    const base = Math.min(56, top * 0.4);
    const h = Math.max(Math.min(top, Math.max(base + weight(item) * (top - base), ...front.map((p) => p.house.h + STEP))), 24);
    const form = buildingForm(item.group);
    const now: Placed = { item, front, house: { id: item.id, form, x, w, h, row: front.length ? Math.max(...front.map((p) => p.house.row)) + 1 : 0, bodies: bodies(form, w, h, item.focus !== null), beacon: item.focus !== null } };
    squeeze(now);
    placed.push(now);
  }
  return placed.map((p) => p.house).sort((a, b) => b.row - a.row || a.x - b.x);
}

/** Gleichzeitig und gleich lang: Das vordere Haus wird schmaler, damit beide zu sehen und zu treffen sind. */
function squeeze(back: Placed): void {
  for (const p of back.front) {
    const { house } = p;
    if (house.w <= back.house.w * 0.8 || house.w <= 9) continue;
    house.w = Math.max(back.house.w * 0.68, 9);
    house.bodies = bodies(house.form, house.w, house.h, house.beacon);
    squeeze(p);
  }
}

/** Lange Termine werden ein Ensemble aus mehreren Baukörpern statt eines Klotzes. Der höchste steht für das Haus. */
function bodies(form: BuildingForm, w: number, h: number, focus: boolean): Body[] {
  if (form === 'gabled' && !focus) {
    const n = Math.min(Math.max(1, Math.round(w / 46)), 9);
    return Array.from({ length: n }, (_, i) => ({ form, x: (i * w) / n, w: w / n - (n > 1 ? 1 : 0), h: h * (n > 1 ? [0.84, 1, 0.9, 0.78][i % 4]! : 1) }));
  }
  if (w <= 88) return [{ form, x: 0, w, h }];
  if (form === 'round') return [{ form, x: 0, w: w * 0.46, h }, { form, x: w * 0.52, w: w * 0.48, h: h * 0.7 }];
  const main = Math.min(w * 0.54, 190);
  return [{ form, x: main + w * 0.02, w: w * 0.98 - main, h: h * 0.42 }, { form, x: 0, w: main, h }];
}

/** Silhouette eines späteren Tages: einfache Körper ohne Fenster. */
export function farBodies(h: House): Body[] {
  const n = Math.min(Math.max(1, Math.round(h.w / 30)), 12);
  return Array.from({ length: n }, (_, i) => ({ form: h.form, x: (i * h.w) / n, w: Math.max(h.w / n - 2, 4), h: h.h * (0.55 + 0.45 * steady(`${h.id}${i}`)) }));
}

const f = (n: number) => String(Math.round(n * 10) / 10);
/** Höhe der Dachschräge eines Giebelhauses; steiler als das Haus hoch ist, wird sie nie. */
const gable = (b: Body) => Math.min(b.w * 0.52, b.h * 0.6);

/** Umriss eines Baukörpers; Boden bei 0, nach oben negativ. */
export function outline(b: Body): string {
  const { x, w, h } = b;
  const r = x + w;
  switch (b.form) {
    case 'round': {
      const ry = Math.min(w / 2, h * 0.5);
      return `M${f(x)} 0V${f(ry - h)}A${f(w / 2)} ${f(ry)} 0 0 1 ${f(r)} ${f(ry - h)}V0Z`;
    }
    case 'gabled':
      return `M${f(x)} 0V${f(gable(b) - h)}L${f(x + w / 2)} ${f(-h)}L${f(r)} ${f(gable(b) - h)}V0Z`;
    case 'stepped': {
      const a = w * 0.16, c = x + w / 2, t = Math.min(2, w * 0.1);
      return `M${f(x)} 0V${f(-h * 0.54)}H${f(x + a)}V${f(-h * 0.78)}H${f(x + 2 * a)}V${f(-h * 0.94)}H${f(c - t)}V${f(-h)}H${f(c + t)}V${f(-h * 0.94)}H${f(r - 2 * a)}V${f(-h * 0.78)}H${f(r - a)}V${f(-h * 0.54)}H${f(r)}V0Z`;
    }
    default:
      return `M${f(x)} 0V${f(-h)}H${f(r)}V0Z`;
  }
}

/** Schattenseite mit harter Kante: rechts, wenn das Licht von links kommt. Runde Häuser bekommen stattdessen einen Verlauf. */
export function shade(b: Body, fromLeft: boolean): string {
  const { x, w, h } = b;
  const edge = fromLeft ? x + w : x;
  const at = (share: number) => f(fromLeft ? x + w * share : x + w * (1 - share));
  if (b.form === 'round') return '';
  if (b.form === 'gabled') return `M${f(x + w / 2)} 0V${f(-h)}L${f(edge)} ${f(gable(b) - h)}V0Z`;
  if (b.form === 'stepped') return `M${at(0.64)} 0V${f(-h * 0.94)}H${at(0.68)}V${f(-h * 0.78)}H${at(0.84)}V${f(-h * 0.54)}H${f(edge)}V0Z`;
  return `M${at(0.66)} 0V${f(-h)}H${f(edge)}V0Z`;
}

/** Fassade in Höhe `y`: linker und rechter Rand. */
function face(b: Body, y: number): [number, number] {
  const { x, w, h } = b;
  if (b.form === 'round') {
    const ry = Math.min(w / 2, h * 0.5), up = y - (h - ry);
    const half = up > 0 ? (w / 2) * Math.sqrt(Math.max(0, 1 - (up / ry) ** 2)) : w / 2;
    return [x + w / 2 - half, x + w / 2 + half];
  }
  if (b.form === 'gabled') {
    const up = Math.max(0, y - (h - gable(b))) * (w / 2 / gable(b));
    return [x + up, x + w - up];
  }
  if (b.form === 'stepped') {
    const s = y > h * 0.94 ? 3.2 : y > h * 0.78 ? 2 : y > h * 0.54 ? 1 : 0;
    return [x + s * w * 0.16, x + w - s * w * 0.16];
  }
  return [x, x + w];
}

/** Fenster je Bauform: Abstand der Stockwerke, Sockel, Fensterhöhe, Fensterbreite, Zwischenraum, Rand. */
const WINDOWS: Record<BuildingForm, readonly [step: number, base: number, high: number, wide: number, gap: number, edge: number]> = {
  tower: [9.5, 15, 6.2, 2.1, 2, 3.5],
  round: [10.5, 12, 4.2, 0, 0, 3.5],
  stepped: [10, 13, 5.2, 3.2, 3.4, 3.5],
  gabled: [15, 13, 7.5, 4.2, 5.2, 5],
};

/** Fenster von unten nach oben, je Stockwerk ein Pfad. Runde Häuser haben durchgehende Bänder. */
export function floors(b: Body): string[] {
  const [step, base, high, wide, gap, edge] = WINDOWS[b.form];
  const out: string[] = [];
  for (let y = base; y < b.h - 5; y += step) {
    const low = face(b, y), up = face(b, y + high + 3);
    const left = Math.max(low[0], up[0]) + edge, right = Math.min(low[1], up[1]) - edge;
    if (right - left < 3) break;
    if (!wide) {
      out.push(`M${f(left)} ${f(-y)}H${f(right)}v${-high}H${f(left)}z`);
      continue;
    }
    const n = Math.max(1, Math.floor((right - left + gap) / (wide + gap)));
    const first = left + (right - left - (n * (wide + gap) - gap)) / 2;
    out.push(Array.from({ length: n }, (_, i) => `M${f(first + i * (wide + gap))} ${f(-y)}h${wide}v${-high}h${-wide}z`).join(''));
  }
  return out;
}

/** Aufbauten: Technik auf Türmen, Kamine auf Giebeln, Mast auf Häusern im Fokus. Das Leuchtfeuer sitzt auf `h + BEACON - 1`. */
export function roof(h: House): string {
  const main = h.bodies.reduce((a, b) => (b.h > a.h ? b : a));
  if (h.beacon) {
    const c = main.x + main.w / 2, w = Math.min(main.w * 0.68, 90);
    const level = h.form === 'stepped' || h.form === 'round' || h.form === 'gabled' ? 0 : 9;
    return `${level ? `M${f(c - w / 2)} ${f(-h.h)}v-9h${f(w)}v9z` : ''}M${f(c - 1)} ${f(-h.h - level)}V${f(-h.h - BEACON + 3)}h2V${f(-h.h - level)}z`;
  }
  if (h.form === 'tower') return main.w < 14 ? '' : `M${f(main.x + main.w * 0.24)} ${f(-main.h)}v-6h${f(main.w * 0.36)}v6z`;
  if (h.form === 'gabled') return h.bodies.filter((b) => b.w > 16).map((b) => `M${f(b.x + b.w * 0.7)} ${f(-(b.h - gable(b) * 0.44))}v-9h4v13z`).join('');
  return '';
}

// ================= Park, Beschriftung, Sternbild =================

export interface Tree {
  x: number;
  r: number;
  /** Streckung der Krone. */
  tall: number;
}

/** Freie Zeit ist Park: Bäume in jeder Lücke, mit Abstand zu den Häusern. */
export function park(items: readonly { start: number; end: number }[], from: number, to: number, plot: Plot): Tree[] {
  const out: Tree[] = [];
  const near = 9 / Math.min(plot.perMinute, 1);
  for (const [a, b] of freeSpans(items, from, to))
    for (let m = a + near; m < b - near * 0.8; m += (13 + steady(`a${Math.round(m)}`) * 13) / Math.min(plot.perMinute, 1)) {
      const at = Math.round(m);
      // Ab und zu eine Lichtung
      if (steady(`b${at}`) > 0.16) out.push({ x: plot.x(m), r: 4 + steady(`c${at}`) * 5.5, tall: 1.05 + steady(`d${at}`) * 0.5 });
    }
  return out;
}

export interface LabelSpot {
  id: string;
  x: number;
  /** Grundlinie des Titels; die Uhrzeit steht darüber. */
  y: number;
  end: boolean;
}

interface Box {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** Platz, den eine Beschriftung über einem Dach braucht. */
const LABEL_ROOM = 60;

/**
 * Beschriftung im Himmel mit dünner Linie zum Dach. Sie weicht nach oben und nach links aus. Welche zuerst steht, entscheidet, wie
 * viele Platz finden; darum gewinnt der beste von mehreren Anläufen. Was keinen findet, bleibt unbeschriftet und ist über Auswahl
 * und Karte erreichbar. `width` misst den Text, `taken` sind belegte Flächen.
 */
export function placeLabels(houses: readonly House[], ground: number, right: number, width: (id: string) => number, taken: readonly Box[]): LabelSpot[] {
  const top = (h: House) => ground - h.h - (h.beacon ? BEACON : 8);
  const hit = (p: Box, q: Box) => p.l < q.r && p.r > q.l && p.t < q.b && p.b > q.t;
  const walls = houses.map((h) => ({ id: h.id, l: h.x + 1, r: h.x + h.w - 1, t: top(h), b: ground }));
  const wide = new Map(houses.map((h) => [h.id, width(h.id)]));

  const attempt = (order: readonly House[]) => {
    const boxes: Box[] = [...taken], lines: Box[] = [], spots: LabelSpot[] = [];
    let total = 0;
    const open = new Set(order.map((h) => h.id));
    for (const h of order) {
      open.delete(h.id);
      const roofline = top(h), w = wide.get(h.id)!;
      let best: { cost: number; spot: LabelSpot; box: Box; line: Box } | null = null;
      for (let i = 0; i < 12; i++)
        for (const end of [false, true]) {
          const y = roofline - 22 - i * 22;
          const x = end ? h.x + h.w - 1 : h.x + 1;
          const box: Box = { l: end ? x - w - 4 : x - 4, r: end ? x + 4 : x + w + 4, t: y - 31, b: y + 7 };
          const line: Box = { l: x - 3, r: x + 3, t: y + 7, b: roofline };
          if (box.t < 8 || box.l < 6 || box.r > right - 6) continue;
          if (boxes.some((k) => hit(box, k) || hit(line, k)) || lines.some((k) => hit(box, k)) || walls.some((k) => k.id !== h.id && hit(box, k))) continue;
          // Möglichst keinem niedrigeren Haus den Platz verbauen
          const blocked = walls.filter((k) => open.has(k.id) && k.t > box.b && k.t - box.b < LABEL_ROOM).flatMap((k) => [k.l, k.r]).filter((e) => e > box.l && e < box.r).length;
          const across = walls.filter((k) => k.id !== h.id && hit(line, k)).length;
          const cost = i + blocked * 3 + across * 2;
          if (!best || cost < best.cost) best = { cost, spot: { id: h.id, x, y, end }, box, line };
        }
      if (best) {
        spots.push(best.spot);
        boxes.push(best.box);
        lines.push(best.line);
        total += best.cost;
      } else total += h.beacon ? 90 : 30;
    }
    return { spots, total };
  };

  const by = (key: (h: House) => number) => [...houses].sort((a, b) => key(a) - key(b) || (a.id < b.id ? -1 : 1));
  const orders = [by((h) => -h.h), by((h) => h.x), by((h) => -h.x), by((h) => h.h), ...[1, 2, 3, 4, 5, 6].map((n) => by((h) => steady(`${n}${h.id}`)))];
  return orders.map(attempt).reduce((a, b) => (b.total < a.total ? b : a)).spots;
}

export interface Star {
  x: number;
  y: number;
  r: number;
}

/** Sternbild des Tages: für jedes erledigte Haus ein Stern über seiner Uhrzeit, zwischen `free` und seinem Dach. */
export function constellation(done: readonly { id: string; x: number; weight: number; roof: number }[], ground: number, free: (x: number) => number): Star[] {
  return [...done].sort((a, b) => a.x - b.x).map((d) => {
    const top = free(d.x);
    // Auch bei wenig Himmel (Handy) liegen die Sterne nicht auf einer Linie
    const low = Math.min(Math.max(ground * 0.58, top + 90), ground - 60, d.roof - 22);
    return { x: d.x, y: top + steady(`s${d.id}`) * Math.max(0, low - top), r: 1.8 + d.weight * 2.6 };
  });
}
