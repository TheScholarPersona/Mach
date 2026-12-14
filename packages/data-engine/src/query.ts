/**
 * Abfragen als JSON-AST → parametrisiertes SQL (ADR-0019). UI und Automationen schreiben nie SQL.
 * Semantik identisch mit evaluateFilter in @forge/definition (Property-Test in test/query.test.ts).
 */
import { forgeError } from '@forge/foundation';
import { fieldOperators } from '@forge/field-types';
import type { Filter } from '@forge/definition';
import type { SqlTx, SqlValue } from '@forge/ports';
import type { FieldModel, TableModel } from './model.ts';
import { linkValueExpr, readableFields, rowToRecord, selectList, type RecordData } from './records.ts';
import { likeEscape, placeholders, q } from './sql.ts';
import { ftsCondition, ftsQuery, hasSearchIndex } from './search.ts';
import { fail } from './write.ts';

export interface QuerySpec {
  tableId: string;
  where?: Filter;
  /** Volltextsuche: Wortanfänge über Text- und Auswahlfelder (FTS5, ADR-0025); ohne Index Teilstringsuche. */
  search?: string;
  orderBy?: { fieldId: string; dir: 'asc' | 'desc' }[];
  limit?: number;
  offset?: number;
  /** 'alive' (Standard), 'trash' (nur Papierkorb), 'all'. */
  scope?: 'alive' | 'trash' | 'all';
}

export interface CompiledQuery {
  sql: string;
  params: SqlValue[];
  countSql: string;
  countParams: SqlValue[];
}

export const MAX_LIMIT = 10_000;
const SEARCHABLE = new Set(['text', 'long_text', 'email', 'phone', 'url']);

function fieldExpr(tm: TableModel, fieldId: string, purpose: 'filter' | 'order' = 'filter'): { m: FieldModel; expr: string } {
  const m = tm.fields.get(fieldId);
  if (!m) return fail(forgeError('query.field_unknown', `Feld ${fieldId} gehört nicht zur Tabelle „${tm.table.name}“`));
  if (m.storage.kind === 'column') return { m, expr: q(m.storage.column) };
  // n:m (ADR-0057): filtern wie eine Mehrfachauswahl über die JSON-Liste der IDs; sortieren oder gruppieren nicht
  if (m.storage.kind === 'link' && purpose === 'filter') return { m, expr: linkValueExpr(tm, m) };
  if (m.storage.kind === 'system') return { m, expr: m.storage.column };
  if (m.storage.kind === 'rollup') return { m, expr: m.storage.expr };
  return fail(forgeError('query.field_not_queryable', `Nach „${m.field.label}“ kann (noch) nicht gefiltert oder sortiert werden`));
}

function sqlValue(m: FieldModel, json: unknown): SqlValue {
  const r = m.module.fromJson(json, m.spec);
  if (!r.ok || r.value === null) return fail(forgeError('query.value', `Ungültiger Filterwert für „${m.field.label}“`));
  return m.module.toSql(r.value, m.spec);
}

/** Liefert einen Ausdruck mit Wert 0 oder 1 (nie NULL), damit NOT korrekt wirkt. */
function compileFilter(tm: TableModel, f: Filter, params: SqlValue[]): string {
  switch (f.op) {
    case 'and':
    case 'or': {
      const args = (f as { args: Filter[] }).args;
      if (!args.length) return f.op === 'and' ? '1' : '0';
      return `(${args.map((a) => compileFilter(tm, a, params)).join(f.op === 'and' ? ' AND ' : ' OR ')})`;
    }
    case 'not':
      return `(NOT ${compileFilter(tm, (f as { arg: Filter }).arg, params)})`;
  }
  const leaf = f as { op: string; field: string; value?: unknown };
  const { m, expr: c } = fieldExpr(tm, leaf.field);
  if (!fieldOperators(m.module, m.spec).includes(leaf.op as never)) fail(forgeError('query.operator', `Operator „${leaf.op}“ passt nicht zu „${m.field.label}“`));
  const list = () => {
    const vals = leaf.value as unknown[];
    if (!Array.isArray(vals) || !vals.length) fail(forgeError('query.value', 'Nicht-leere Liste erwartet'));
    return vals;
  };
  const b = (s: string) => `IFNULL(${s}, 0)`;
  switch (leaf.op) {
    case 'is_empty':
      return `(${c} IS NULL)`;
    case 'is_not_empty':
      return `(${c} IS NOT NULL)`;
    case 'eq':
    case 'lt':
    case 'lte':
    case 'gt':
    case 'gte': {
      params.push(sqlValue(m, leaf.value));
      const op = { eq: '=', lt: '<', lte: '<=', gt: '>', gte: '>=' }[leaf.op];
      return b(`${c} ${op} ?`);
    }
    case 'neq':
      params.push(sqlValue(m, leaf.value));
      return `(${c} IS NULL OR ${b(`${c} <> ?`)})`;
    case 'in':
    case 'nin': {
      const vals = list().map((x) => sqlValue(m, x));
      params.push(...vals);
      return leaf.op === 'in' ? b(`${c} IN (${placeholders(vals.length)})`) : `(${c} IS NULL OR ${b(`${c} NOT IN (${placeholders(vals.length)})`)})`;
    }
    case 'contains':
    case 'starts_with': {
      const s = String(leaf.value ?? '');
      params.push(leaf.op === 'contains' ? `%${likeEscape(s)}%` : `${likeEscape(s)}%`);
      return b(`${c} LIKE ? ESCAPE '\\'`);
    }
    case 'has_any':
    case 'has_all': {
      const ids = [...new Set(list().map(String))];
      params.push(...ids);
      return leaf.op === 'has_any'
        ? `EXISTS (SELECT 1 FROM json_each(${c}) WHERE value IN (${placeholders(ids.length)}))`
        : `((SELECT count(DISTINCT value) FROM json_each(${c}) WHERE value IN (${placeholders(ids.length)})) = ${ids.length})`;
    }
  }
  return fail(forgeError('query.operator', `Unbekannter Operator ${leaf.op}`));
}

function orderExpr(m: FieldModel, expr: string, params: SqlValue[]): string {
  if (m.field.type === 'single_select') {
    const choices = m.spec.options?.choices ?? [];
    if (!choices.length) return expr;
    params.push(...choices.map((ch) => ch.id));
    // Leere Werte müssen NULL bleiben, sonst greift NULLS LAST nicht (vom Property-Test gefunden).
    return `CASE WHEN ${expr} IS NULL THEN NULL ELSE (CASE ${expr} ${choices.map((_, i) => `WHEN ? THEN ${i}`).join(' ')} ELSE ${choices.length} END) END`;
  }
  return expr;
}

/** WHERE-Klausel „lebend + Filter“ (für Auswertungen, z. B. Dashboards) – dieselbe Semantik wie in Abfragen. */
export function compileAliveWhere(tm: TableModel, filter: Filter | undefined, params: SqlValue[]): string {
  return filter ? `_deleted_at IS NULL AND ${compileFilter(tm, filter, params)}` : '_deleted_at IS NULL';
}

/** Ausdruck eines Feldes (Spalte oder Systemspalte); wirft bei berechneten Feldern. */
export function fieldColumnExpr(tm: TableModel, fieldId: string): { m: FieldModel; expr: string } {
  return fieldExpr(tm, fieldId, 'order');
}

/** `fts`: die Tabelle hat einen aktuellen Suchindex (ADR-0025) – sonst Teilstringsuche. */
export function compileQuery(tm: TableModel, spec: QuerySpec, opts: { fts?: boolean } = {}): CompiledQuery {
  const where: string[] = [];
  const params: SqlValue[] = [];
  const scope = spec.scope ?? 'alive';
  if (scope === 'alive') where.push('_deleted_at IS NULL');
  if (scope === 'trash') where.push("_deleted_at IS NOT NULL AND json_extract(_field_hlc, '$._purged') IS NULL");
  if (spec.where) where.push(compileFilter(tm, spec.where, params));
  const match = spec.search?.trim() && opts.fts ? ftsQuery(spec.search) : null;
  if (match) where.push(ftsCondition(tm, match, params));
  else if (spec.search?.trim()) {
    const cols = readableFields(tm).filter((m) => m.storage.kind === 'column' && SEARCHABLE.has(m.field.type));
    if (cols.length) {
      const term = `%${likeEscape(spec.search.trim())}%`;
      where.push(`(${cols.map((m) => `IFNULL(${q((m.storage as { column: string }).column)} LIKE ? ESCAPE '\\', 0)`).join(' OR ')})`);
      params.push(...cols.map(() => term));
    } else where.push('0');
  }
  const whereSql = where.length ? ` WHERE ${where.join(' AND ')}` : '';
  const countParams = [...params];

  const order: string[] = [];
  for (const o of spec.orderBy ?? []) {
    const { m, expr } = fieldExpr(tm, o.fieldId, 'order');
    order.push(`${orderExpr(m, expr, params)} ${o.dir === 'desc' ? 'DESC' : 'ASC'} NULLS LAST`);
  }
  order.push('id ASC');

  const limit = Math.min(Math.max(spec.limit ?? 1000, 0), MAX_LIMIT);
  const offset = Math.max(spec.offset ?? 0, 0);
  params.push(limit, offset);
  return {
    sql: `SELECT ${selectList(tm)} FROM ${q(tm.sqlName)}${whereSql} ORDER BY ${order.join(', ')} LIMIT ? OFFSET ?`,
    params,
    countSql: `SELECT count(*) AS n FROM ${q(tm.sqlName)}${whereSql}`,
    countParams,
  };
}

export interface QueryResult {
  records: RecordData[];
  total: number;
}

export async function runQuery(tx: SqlTx, tm: TableModel, spec: QuerySpec): Promise<QueryResult> {
  const c = compileQuery(tm, spec, { fts: spec.search?.trim() ? await hasSearchIndex(tx, tm) : false });
  const rows = await tx.all<Record<string, SqlValue>>(c.sql, c.params);
  const [count] = await tx.all<{ n: number }>(c.countSql, c.countParams);
  return { records: rows.map((r) => rowToRecord(tm, r)), total: Number(count?.n ?? 0) };
}
