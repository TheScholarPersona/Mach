/**
 * Himmel der Skyline (ADR-0116): Sonnenstand, Licht und Mond zu einer Uhrzeit. Rein und ohne Browser; die Oberfläche setzt die
 * Farben nur als Variablen. Gemischt wird in OKLab: So wirken die Übergänge gleichmäßig.
 */

// ================= Farben =================

type Lab = [number, number, number];
const limit = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Lab;
const toHex = (c: readonly number[]) => '#' + c.map((x) => Math.round(limit(x, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055);

function lab(hex: string): Lab {
  const [r, g, b] = channels(hex).map(linear) as Lab;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** Farbe zwischen `a` (p = 0) und `b` (p = 1). */
export function mixColor(a: string, b: string, p: number): string {
  const x = lab(a), y = lab(b);
  const [L, A, B] = x.map((v, i) => v + (y[i]! - v) * p) as Lab;
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return toHex([4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(gamma));
}

const luminance = (hex: string) => {
  const [r, g, b] = channels(hex).map(linear) as Lab;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Kontrastverhältnis nach WCAG 2. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

export const INK_LIGHT = '#ffffff';
/** Fast schwarz: Mit Weiß als Gegenstück bleibt der Kontrast auf jedem Himmel über 4,5 : 1. */
export const INK_DARK = '#02040f';
/** Schriftfarbe mit dem höheren Kontrast zum Hintergrund. */
export const inkOn = (bg: string): string => (contrast(bg, INK_LIGHT) >= contrast(bg, INK_DARK) ? INK_LIGHT : INK_DARK);

// ================= Sonne und Mond =================

export interface SunTimes {
  /** Minuten seit Mitternacht, Ortszeit. */
  rise: number;
  noon: number;
  set: number;
}

const DEG = Math.PI / 180;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

/**
 * Auf- und Untergang für 51° Nord ohne Abfrage des Standorts [ANNAHME]. Die geografische Länge folgt aus der Zeitzone: in
 * Mitteleuropa 10° Ost, sonst ihr Mittelmeridian. `utcOffset` gilt an diesem Tag, `standardOffset` ist die Winterzeit (Minuten).
 */
export function sunTimes(day: string, utcOffset: number, standardOffset: number): SunTimes {
  const n = Math.round((utc(day) - Date.parse(`${day.slice(0, 4)}-01-01T00:00:00Z`)) / 86_400_000) + 1;
  const b = ((n - 81) * 2 * Math.PI) / 364;
  const equation = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
  const tilt = -23.44 * DEG * Math.cos(((n + 10) * 2 * Math.PI) / 365);
  const lat = 51 * DEG;
  const half = (Math.acos((Math.sin(-0.833 * DEG) - Math.sin(lat) * Math.sin(tilt)) / (Math.cos(lat) * Math.cos(tilt))) / DEG) * 4;
  const longitude = standardOffset === 60 ? 10 : standardOffset / 4;
  const noon = 720 - 4 * longitude + utcOffset - equation;
  return { rise: Math.round(noon - half), noon: Math.round(noon), set: Math.round(noon + half) };
}

const SYNODIC = 29.530588853;
/** Mondphase am Abend des Tages: 0 = Neumond, 0,5 = Vollmond. */
export function moonPhase(day: string): number {
  const age = (utc(day) + 20 * 3_600_000 - Date.parse('2000-01-06T18:14:00Z')) / 86_400_000 / SYNODIC;
  return age - Math.floor(age);
}

/** Beleuchteter Teil des Mondes als Pfad um den Nullpunkt; leer um Neumond. */
export function moonPath(phase: number, r: number): string {
  const lit = (1 - Math.cos(phase * 2 * Math.PI)) / 2;
  if (lit < 0.03) return '';
  const waxing = phase < 0.5;
  const inner = Math.abs(1 - 2 * lit) * r;
  // Außen ein Halbkreis, innen eine halbe Ellipse: unter halb voll schneidet sie aus, darüber ergänzt sie
  return `M0 ${-r}A${r} ${r} 0 0 ${waxing ? 1 : 0} 0 ${r}A${inner.toFixed(2)} ${r} 0 0 ${waxing === lit < 0.5 ? 0 : 1} 0 ${-r}Z`;
}

// ================= Licht =================

/** Minute relativ zu Auf- oder Untergang: Zenit, Mitte, Horizont, Fassade im Licht, Fassade im Schatten, Wasser. */
const LIGHT: readonly [at: (s: SunTimes) => number, colors: readonly string[]][] = [
  [(s) => s.rise - 330, ['#04071b', '#0a1132', '#18214b', '#161c41', '#0d1231', '#070c26']],
  [(s) => s.rise - 132, ['#0b1233', '#1f2557', '#463c6b', '#20264f', '#141937', '#0c1230']],
  [(s) => s.rise - 37, ['#25356f', '#75639c', '#f0a183', '#6a5f8d', '#33386a', '#3a3f70']],
  [(s) => s.rise + 8, ['#5b8cd0', '#b9b5dc', '#ffc9a0', '#ffe9dc', '#9d8fb4', '#8f93bd']],
  [(s) => s.rise + 108, ['#4796e2', '#a3d0f3', '#e6f3f6', '#ffffff', '#b9cadd', '#7fb0d6']],
  [(s) => s.noon, ['#2b86df', '#86c3f2', '#d8eef7', '#ffffff', '#b4c9df', '#5b9fd3']],
  [(s) => s.set - 100, ['#4690da', '#abcfea', '#fae8cf', '#fffaf1', '#b7bfd2', '#79a6c9']],
  [(s) => s.set - 15, ['#4d69b0', '#dd9ca4', '#ffb26b', '#ffdcb8', '#8d7ba6', '#94799f']],
  [(s) => s.set + 35, ['#232c68', '#87498a', '#f27461', '#6b4f86', '#372f62', '#4b3a6e']],
  [(s) => s.set + 105, ['#101844', '#2e3173', '#71508a', '#2b2c5f', '#1b1e48', '#191f4c']],
  [(s) => s.set + 210, ['#070b24', '#0f183f', '#222c5a', '#1a2149', '#10163a', '#0a1030']],
  [(s) => s.set + 460, ['#04071b', '#0a1132', '#18214b', '#161c41', '#0d1231', '#070c26']],
];

export type BuildingForm = 'tower' | 'round' | 'stepped' | 'gabled';
const TINT: Record<BuildingForm, string> = { tower: '#8fb0d8', round: '#9fd8cf', stepped: '#f3c76b', gabled: '#ef9c93' };
/** Laub nach Jahreszeit: Winter, Frühling, Sommer, Herbst. */
const LEAVES = ['#4d6b74', '#6f9a5a', '#2f6a58', '#a8763e'];

export interface SceneLight {
  zenith: string;
  middle: string;
  horizon: string;
  wall: string;
  shade: string;
  /** Wasser am Ufer: dunkel genug für große weiße Schrift. */
  water: string;
  /** Wasser weiter unten: trägt jede weiße Schrift. */
  deep: string;
  glass: string;
  tree: string;
  /** Silhouetten der nächsten drei Tage, von vorn nach hinten, und Hügel am Horizont. */
  far: [string, string, string];
  hills: string;
  walls: Record<BuildingForm, string>;
  /** 0 = Tag, 1 = Nacht. */
  night: number;
}

/** 0 am Tag, 1 in der Nacht; dazwischen gehen Lichter und Sterne an. */
export function nightAt(minute: number, s: SunTimes): number {
  return minute < s.noon ? limit((s.rise - minute) / 50, 0, 1) : limit((minute - s.set + 20) / 80, 0, 1);
}

/** Licht einer Uhrzeit. `month` 1–12 bestimmt das Laub. */
export function sceneLight(minute: number, s: SunTimes, month = 6): SceneLight {
  let i = LIGHT.findIndex(([at]) => at(s) > minute);
  i = i < 0 ? LIGHT.length - 1 : Math.max(1, i);
  const [a, b] = [LIGHT[i - 1]!, LIGHT[i]!];
  const p = limit((minute - a[0](s)) / (b[0](s) - a[0](s)), 0, 1);
  const [zenith, middle, horizon, wall, shade, water] = a[1].map((c, k) => mixColor(c, b[1][k]!, p)) as [string, string, string, string, string, string];
  const night = nightAt(minute, s);
  const far = (toMiddle: number, toShade: number) => mixColor(mixColor(horizon, middle, toMiddle), shade, toShade);
  const wallOf = (f: BuildingForm) => mixColor(wall, TINT[f], 0.2 * (1 - night * 0.6));
  const deep = mixColor(water, '#050818', 0.35);
  return {
    zenith, middle, horizon, wall, shade, night, deep,
    water: mixColor(mixColor(water, horizon, 0.36), deep, 0.55),
    glass: mixColor(shade, zenith, 0.58),
    tree: mixColor(shade, LEAVES[Math.floor((month % 12) / 3)]!, 0.36 * (1 - night * 0.7)),
    far: [far(0.42, 0.26 + night * 0.2), far(0.36, 0.13 + night * 0.12), far(0.3, 0.04 + night * 0.06)],
    hills: far(0.34, 0.09 + night * 0.1),
    walls: { tower: wallOf('tower'), round: wallOf('round'), stepped: wallOf('stepped'), gabled: wallOf('gabled') },
  };
}

/** Lage der mittleren Farbe im Himmelsverlauf (0 = oben, 1 = Horizont). */
export const SKY_MIDDLE = 0.62;
/** Gemischt wie im Browser (sRGB): für Verläufe und Deckkraft. */
export function blend(a: string, b: string, p: number): string {
  const x = channels(a), y = channels(b);
  return toHex(x.map((v, i) => v + (y[i]! - v) * p));
}
/** Himmelsfarbe in einer Höhe. */
export function skyAt(l: Pick<SceneLight, 'zenith' | 'middle' | 'horizon'>, height: number): string {
  const y = limit(height, 0, 1);
  return y < SKY_MIDDLE ? blend(l.zenith, l.middle, y / SKY_MIDDLE) : blend(l.middle, l.horizon, (y - SKY_MIDDLE) / (1 - SKY_MIDDLE));
}

/** Schleier hinter der Kopfzeile. */
export const VEIL = '#060a26';
/**
 * Schriftfarbe der Kopfzeile: dunkel, sobald das überall reicht, sonst weiß. In der Dämmerung kippt der Himmel mitten in der
 * Kopfzeile; dann liegt für einige Minuten ein leichter Schleier dahinter. `rows` = Höhe und dort nötiger Kontrast.
 */
export function headInk(l: Pick<SceneLight, 'zenith' | 'middle' | 'horizon'>, rows: readonly { at: number; need: number }[]): { ink: string; veil: number } {
  const enough = (ink: string, veil: number) => rows.every((r) => contrast(blend(skyAt(l, r.at), VEIL, veil), ink) >= r.need);
  if (enough(INK_DARK, 0)) return { ink: INK_DARK, veil: 0 };
  let veil = 0;
  while (veil < 0.9 && !enough(INK_LIGHT, veil)) veil += 0.02;
  return { ink: INK_LIGHT, veil };
}
