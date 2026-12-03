/**
 * Auswertung von Dashboard-Widgets (Stufe D2, ADR-0024). Einzige Stelle mit SQL für Dashboards.
 * - Summe/Minimum/Maximum exakt in SQLite über die skalierten Ganzzahlspalten (Ergebnis als Text → BigInt).
 * - Durchschnitt = exakte Summe / Anzahl mit Rundung half_even (nie SQLite-AVG, das rechnet mit Gleitkomma).
 * - Gruppierung nach Auswahl, Ja/Nein, Verknüpfung, Text oder Datum mit Zeitraster.
 */
import { divRound, forgeError, rescale } from '@forge/foundation';
import type { CanonicalValue, FieldSpec } from '@forge/field-types';
import { DATE_GROUP_TYPES, widgetProblems, type DateBucket, type WidgetDef } from '@forge/definition';
import type { SqlTx, SqlValue } from '@forge/ports';
import type { AppModel, FieldModel, TableModel } from './model.ts';
import { compileAliveWhere, fieldColumnExpr } from './query.ts';
import { recordLabels } from './relations.ts';
import { q } from './sql.ts';
import { fail } from './write.ts';

export interface WidgetGroup {
  /** Gruppenschlüssel (Auswahl-ID, Datensatz-ID, Text, Datumsschlüssel wie „2026-11“); null = ohne Wert. */
  key: string | null;
  label: string;
  value: CanonicalValue | null;
  /** Anzahl Datensätze in der Gruppe. */
  count: number;
}

export interface WidgetData {
  widgetId: string;
  /** Spezifikation des Werts (zum Formatieren): count → integer, sum/min/max → Feldtyp, avg → Dezimalzahl. */
  spec: FieldSpec;
  /** Kennzahl (kpi) bzw. Gesamtwert über alle Gruppen (bei avg/min/max über alle Datensätze). */
  value: CanonicalValue | null;
  /** Datensätze im Filter. */
  count: number;
  groups?: WidgetGroup[];
  /** Mehr Gruppen vorhanden als angezeigt (`limit`). */
  truncated?: boolean;
}

export interface WidgetOptions {
  /** Versatz der Anzeigezeitzone in Minuten östlich von UTC (z. B. +60 für Berlin im Winter) – für Zeitpunkte. */
  zoneOffsetMinutes?: number;
  locale?: string;
}

const MAX_GROUPS = 1000;
const scaleOf = (m: FieldModel): number => (m.field.type === 'integer' ? 0 : typeof m.spec.options?.scale === 'number' ? m.spec.options.scale : 2);

/** Spezifikation des Ergebnisses. */
export function widgetValueSpec(w: WidgetDef, measure: FieldModel | undefined): FieldSpec {
  if (w.measure.fn === 'count' || !measure) return { type: 'integer' };
  if (w.measure.fn === 'avg' && measure.field.type === 'integer') return { type: 'decimal', options: { scale: 2 } };
  return { type: measure.field.type, ...(measure.spec.options ? { options: measure.spec.options } : {}) };
}

function bucketSql(day: string, bucket: DateBucket): string {
  switch (bucket) {
    case 'day':
      return day;
    case 'week':
      return `date(${day}, 'weekday 0', '-6 days')`; // Montag der Woche
    case 'month':
      return `substr(${day}, 1, 7)`;
    case 'quarter':
      return `substr(${day}, 1, 4) || '-Q' || ((CAST(substr(${day}, 6, 2) AS INTEGER) + 2) / 3)`;
    case 'year':
      return `substr(${day}, 1, 4)`;
  }
}

/** ISO-Kalenderwoche eines Montags (JJJJ-MM-TT). */
function isoWeek(monday: string): { year: number; week: number } {
  const d = new Date(`${monday}T00:00:00Z`);
  const thursday = new Date(d.getTime() + 3 * 86_400_000);
  const year = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week1Monday = new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 86_400_000);
  return { year, week: Math.round((d.getTime() - week1Monday.getTime()) / (7 * 86_400_000)) + 1 };
}

function dateLabel(key: string, bucket: DateBucket, locale: string): string {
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

const big = (v: SqlValue | undefined): bigint | null => (v === null || v === undefined ? null : BigInt(String(v)));

/** Wandelt einen exakten Rohwert (Summe/Min/Max in Einheiten der Spalte) in den kanonischen Ergebniswert. */
function toValue(w: WidgetDef, m: FieldModel | undefined, raw: { agg: bigint | null; n: bigint }): CanonicalValue | null {
  if (w.measure.fn === 'count') return Number(raw.n);
  if (!m || raw.agg === null) return null;
  if (w.measure.fn === 'avg') {
    if (raw.n === 0n) return null;
    const from = scaleOf(m);
    const to = m.field.type === 'integer' ? 2 : from;
    const scaled = rescale(raw.agg, from, to);
    const r = scaled.ok ? divRound(scaled.value, raw.n, 'half_even') : scaled;
    if (!r.ok) return fail(forgeError('widget.overflow', 'Durchschnitt außerhalb des darstellbaren Bereichs'));
    return r.value;
  }
  if (m.field.type === 'integer') {
    if (raw.agg > BigInt(Number.MAX_SAFE_INTEGER) || raw.agg < BigInt(Number.MIN_SAFE_INTEGER)) return fail(forgeError('widget.overflow', 'Summe zu groß für eine Ganzzahl'));
    return Number(raw.agg);
  }
  return raw.agg;
}

/** Berechnet ein Widget. Fehler (ungültige Konfiguration, Überlauf) werfen eine ForgeFailure. */
export async function computeWidget(tx: SqlTx, model: AppModel, w: WidgetDef, opts: WidgetOptions = {}): Promise<WidgetData> {
  const locale = opts.locale ?? 'de-DE';
  const tm: TableModel | undefined = model.tables.get(w.source.tableId);
  if (!tm) return fail(forgeError('widget.table', 'Tabelle des Widgets fehlt'));
  const measure = w.measure.fieldId ? tm.fields.get(w.measure.fieldId) : undefined;
  const group = w.groupBy ? tm.fields.get(w.groupBy.fieldId) : undefined;
  const problems = widgetProblems(w, measure?.field, group?.field, [...model.relations.values()]);
  if (problems.length) return fail(forgeError(problems[0]!.code, problems[0]!.message));
  if (w.measure.fieldId && !measure) return fail(forgeError('widget.field', 'Feld der Kennzahl fehlt'));
  if (w.groupBy && !group) return fail(forgeError('widget.field', 'Feld der Gruppierung fehlt'));

  const params: SqlValue[] = [];
  // Kennzahl: exakt als Text, Anzahl separat (für Durchschnitt und Gruppengröße)
  const mExpr = measure ? fieldColumnExpr(tm, measure.field.id).expr : null;
  const aggSql =
    w.measure.fn === 'count' || !mExpr
      ? 'NULL'
      : w.measure.fn === 'avg' || w.measure.fn === 'sum'
        ? `CAST(SUM(${mExpr}) AS TEXT)`
        : `CAST(${w.measure.fn === 'min' ? 'MIN' : 'MAX'}(${mExpr}) AS TEXT)`;
  const nSql = w.measure.fn === 'count' && !mExpr ? 'count(*)' : `count(${mExpr})`;

  // Gruppenschlüssel
  let keySql: string | null = null;
  const keyParams: SqlValue[] = [];
  if (group && w.groupBy) {
    const gExpr = fieldColumnExpr(tm, group.field.id).expr;
    if (DATE_GROUP_TYPES.includes(group.field.type)) {
      let day: string;
      if (group.field.type === 'date') day = `date(${gExpr})`;
      else {
        day = `date(${gExpr}, ?)`;
        keyParams.push(`${opts.zoneOffsetMinutes ?? 0} minutes`);
      }
      keySql = bucketSql(day, w.groupBy.bucket ?? 'day');
      // `day` kann im Ausdruck mehrfach vorkommen → Parameter entsprechend oft binden
      const uses = keySql.split('?').length - 1;
      const p0 = keyParams[0];
      keyParams.length = 0;
      for (let i = 0; i < uses; i++) keyParams.push(p0!);
    } else keySql = group.field.type === 'boolean' ? `CAST(${gExpr} AS TEXT)` : gExpr;
  }

  const where = compileAliveWhere(tm, w.source.filter, params);
  const from = `FROM ${q(tm.sqlName)} WHERE ${where}`;
  let totalRow: Record<string, SqlValue> | undefined;
  try {
    [totalRow] = await tx.all<Record<string, SqlValue>>(`SELECT ${aggSql} AS agg, ${nSql} AS n, count(*) AS c ${from}`, params);
  } catch (e) {
    if (/overflow/i.test(String(e))) return fail(forgeError('widget.overflow', 'Summe zu groß'));
    throw e;
  }
  const spec = widgetValueSpec(w, measure);
  const total: WidgetData = {
    widgetId: w.id,
    spec,
    value: toValue(w, measure, { agg: big(totalRow?.agg), n: big(totalRow?.n) ?? 0n }),
    count: Number(totalRow?.c ?? 0),
  };
  if (!keySql || !group || !w.groupBy) return total;

  // Gruppen
  const limit = Math.min(Math.max(w.limit ?? 12, 1), 100);
  const isDate = DATE_GROUP_TYPES.includes(group.field.type);
  const sortValue = w.measure.fn === 'count' ? 'n' : w.measure.fn === 'avg' ? `(CAST(agg AS REAL) / NULLIF(n, 0))` : 'CAST(agg AS REAL)'; // nur Reihenfolge, Werte bleiben exakt
  const order =
    w.type === 'line' || (isDate && w.sort === 'label')
      ? 'k IS NULL, k DESC' // neueste zuerst holen, unten chronologisch umdrehen
      : w.sort === 'label'
        ? 'k IS NULL, k ASC'
        : w.sort === 'value_asc'
          ? `${sortValue} ASC, k IS NULL, k ASC`
          : `${sortValue} DESC, k IS NULL, k ASC`;
  let rows: Record<string, SqlValue>[];
  try {
    rows = await tx.all<Record<string, SqlValue>>(
      // Liniendiagramm: Zeitachse ohne „leer“
      `SELECT k, agg, n, c FROM (SELECT ${keySql} AS k, ${aggSql} AS agg, ${nSql} AS n, count(*) AS c ${from} GROUP BY k)${w.type === 'line' ? ' WHERE k IS NOT NULL' : ''} ORDER BY ${order} LIMIT ?`,
      [...keyParams, ...params, Math.min(MAX_GROUPS, limit + 1)],
    );
  } catch (e) {
    if (/overflow/i.test(String(e))) return fail(forgeError('widget.overflow', 'Summe zu groß'));
    throw e;
  }
  const truncated = rows.length > limit;
  rows = rows.slice(0, limit);
  if (w.type === 'line' || (isDate && w.sort === 'label')) {
    rows.reverse();
    rows.sort((a, b) => Number(a.k === null) - Number(b.k === null)); // „leer“ ans Ende (stabil)
  }

  // Beschriftungen
  const keys = rows.map((r) => (r.k === null || r.k === undefined ? null : String(r.k)));
  let refLabels: Record<string, string> = {};
  if (group.field.type === 'reference' && group.relation) {
    const target = model.tables.get(group.relation.to.tableId);
    if (target) refLabels = await recordLabels(tx, target, keys.filter((k): k is string => k !== null), locale);
  }
  const choices = group.spec.options?.choices ?? [];
  const label = (k: string | null): string => {
    if (k === null) return '(leer)';
    if (isDate) return dateLabel(k, w.groupBy!.bucket ?? 'day', locale);
    switch (group.field.type) {
      case 'single_select':
        return choices.find((c) => c.id === k)?.label ?? k;
      case 'boolean':
        return k === '1' ? 'Ja' : 'Nein';
      case 'reference':
        return refLabels[k] ?? '(gelöscht)';
      default:
        return k;
    }
  };
  // Auswahl nach „Bezeichnung“: in Reihenfolge der Optionen statt alphabetisch nach ID
  if (w.sort === 'label' && group.field.type === 'single_select') {
    const idx = (k: string | null) => (k === null ? choices.length + 1 : choices.findIndex((c) => c.id === k));
    rows.sort((a, b) => idx(a.k === null ? null : String(a.k)) - idx(b.k === null ? null : String(b.k)));
  } else if (w.sort === 'label' && !isDate) {
    rows.sort((a, b) => label(a.k === null ? null : String(a.k)).localeCompare(label(b.k === null ? null : String(b.k)), locale));
  }
  const groups = rows.map((r) => {
    const k = r.k === null || r.k === undefined ? null : String(r.k);
    return { key: k, label: label(k), value: toValue(w, measure, { agg: big(r.agg), n: big(r.n) ?? 0n }), count: Number(r.c ?? 0) };
  });
  return { ...total, groups, ...(truncated ? { truncated } : {}) };
}
