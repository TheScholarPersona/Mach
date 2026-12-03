/**
 * Diagramm-Geometrie für Dashboards (Stufe D3). Rein: Zahlen nur für Positionen – angezeigte Werte formatiert
 * die Oberfläche exakt aus dem kanonischen Wert (Geld bleibt BigInt).
 */
import type { CanonicalValue, FieldSpec } from '@forge/field-types';
import type { DateBucket } from '@forge/definition';

/** Näherungswert für die Geometrie (nicht für Anzeige oder Rechnung). */
export function plotNumber(v: CanonicalValue | null | undefined, spec: FieldSpec): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') {
    const scale = spec.type === 'integer' ? 0 : typeof spec.options?.scale === 'number' ? spec.options.scale : 2;
    return Number(v) / 10 ** scale;
  }
  return null;
}

export interface Scale {
  min: number;
  max: number;
  ticks: number[];
}

/** Achse mit „runden“ Teilstrichen (1, 2, 2,5, 5 × 10ⁿ), immer einschließlich 0 (Balken wachsen von einer Grundlinie). */
export function niceScale(values: readonly number[], target = 4): Scale {
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  if (lo === hi) return { min: 0, max: 1, ticks: [0, 1] };
  const raw = (hi - lo) / target;
  // Winzige Spannen (z. B. 5e-324, vom Property-Test gefunden): log10 → −∞ – dann Einheitsachse
  if (!(raw > 1e-300) || !Number.isFinite(raw)) return { min: lo < 0 ? -1 : 0, max: hi > 0 ? 1 : 0, ticks: lo < 0 && hi > 0 ? [-1, 0, 1] : lo < 0 ? [-1, 0] : [0, 1] };
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = min, i = 0; t <= max + step / 2 && i < 50; t += step, i++) ticks.push(Math.round(t / step) * step);
  return { min, max, ticks };
}

/** Anteile in ganzen Prozent, die sich zu genau 100 addieren (größter Rest). Negative und leere Werte zählen als 0. */
export function shares(values: readonly (number | null)[]): number[] {
  const v = values.map((x) => (x && x > 0 ? x : 0));
  const total = v.reduce((a, b) => a + b, 0);
  if (total === 0) return v.map(() => 0);
  const exact = v.map((x) => (x / total) * 100);
  const out = exact.map(Math.floor);
  let rest = 100 - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (rest <= 0) break;
    if (v[i]! > 0) {
      out[i]!++;
      rest--;
    }
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Nächster Schlüssel im Zeitraster (Schlüsselformate wie in der Data Engine: Tag/Woche JJJJ-MM-TT, Monat JJJJ-MM, Quartal JJJJ-Qn, Jahr JJJJ). */
export function nextBucketKey(key: string, bucket: DateBucket): string {
  switch (bucket) {
    case 'day':
    case 'week': {
      const d = new Date(`${key}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + (bucket === 'day' ? 1 : 7));
      return d.toISOString().slice(0, 10);
    }
    case 'month': {
      const y = +key.slice(0, 4);
      const m = +key.slice(5, 7);
      return m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
    }
    case 'quarter': {
      const y = +key.slice(0, 4);
      const q = +key.slice(6);
      return q === 4 ? `${y + 1}-Q1` : `${y}-Q${q + 1}`;
    }
    case 'year':
      return String(+key + 1);
  }
}

/**
 * Lückenlose Zeitachse: fehlende Zeiträume zwischen erstem und letztem Schlüssel werden ergänzt.
 * `zero` = true für Anzahl/Summe (kein Eintrag = 0), sonst bleibt der Wert leer (Lücke in der Linie).
 */
export function fillBuckets<G extends { key: string | null; label: string; value: CanonicalValue | null; count: number }>(
  groups: readonly G[],
  bucket: DateBucket,
  zero: CanonicalValue | null,
  labelOf: (key: string) => string,
  max = 400,
): (G | { key: string; label: string; value: CanonicalValue | null; count: number; filled: true })[] {
  const dated = groups.filter((g): g is G & { key: string } => g.key !== null);
  if (dated.length < 2) return dated;
  const byKey = new Map(dated.map((g) => [g.key, g] as const));
  const out: (G | { key: string; label: string; value: CanonicalValue | null; count: number; filled: true })[] = [];
  const last = dated[dated.length - 1]!.key;
  let k = dated[0]!.key;
  for (let i = 0; i < max; i++) {
    out.push(byKey.get(k) ?? { key: k, label: labelOf(k), value: zero, count: 0, filled: true });
    if (k >= last) break;
    k = nextBucketKey(k, bucket);
  }
  return out;
}

/**
 * Höchstens `n` Achsenbeschriftungen in ganzzahligen Schritten; erste und letzte sind immer dabei.
 * Liegt die letzte zu nah am vorherigen Schritt (< ¾ Schritt), ersetzt sie ihn – sonst überlappen die Beschriftungen.
 */
export function labelIndexes(count: number, n: number): number[] {
  if (count <= 0) return [];
  if (count <= n) return Array.from({ length: count }, (_, i) => i);
  const k = Math.ceil((count - 1) / Math.max(1, n - 1));
  const out: number[] = [];
  for (let i = 0; i <= count - 1; i += k) out.push(i);
  const last = count - 1;
  if (out[out.length - 1] !== last) {
    if (last - out[out.length - 1]! < 0.75 * k && out.length > 1) out[out.length - 1] = last;
    else out.push(last);
  }
  return out;
}

/** ISO-Kalenderwoche eines Montags (JJJJ-MM-TT). */
function isoWeek(monday: string): { year: number; week: number } {
  const d = new Date(`${monday}T00:00:00Z`);
  const thursday = new Date(d.getTime() + 3 * 86_400_000);
  const year = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week1 = jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 86_400_000;
  return { year, week: Math.round((d.getTime() - week1) / (7 * 86_400_000)) + 1 };
}

/** Beschriftung eines Zeitraster-Schlüssels – gleiches Format wie die Data Engine (auch für aufgefüllte Zeiträume). */
export function bucketLabel(key: string, bucket: DateBucket, locale = 'de-DE'): string {
  switch (bucket) {
    case 'day':
      return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${key}T00:00:00Z`));
    case 'week': {
      const w = isoWeek(key);
      return `KW ${w.week} ${w.year}`;
    }
    case 'month':
      return new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${key}-01T00:00:00Z`));
    default:
      return key.replace('-Q', ' Q');
  }
}
