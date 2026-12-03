/**
 * DDL aus Definitionen (docs/architecture/03 §3–5).
 * - Fachtabellen als STRICT-Tabellen mit festen Systemspalten.
 * - Pflichtfelder werden NICHT per NOT NULL erzwungen, sondern in der Anwendungsschicht (Technische Schuld D3,
 *   bewusst dauerhaft): Sonst würde jede spätere Änderung von „Pflicht“ einen Tabellen-Neuaufbau erfordern.
 * - Eindeutigkeit über partielle Unique-Indizes nur für lebende Datensätze.
 * - Lesbare Views `v_<appKey>__<tableKey>` für Export und fremde Werkzeuge.
 */
import { columnName, linkTableName, q, tableName, viewName } from './sql.ts';
import type { RelationDef } from '@forge/definition';
import type { AppModel, FieldModel, TableModel } from './model.ts';

export const SYSTEM_COLUMNS = `id TEXT PRIMARY KEY NOT NULL,
  _created_at TEXT NOT NULL,
  _updated_at TEXT NOT NULL,
  _created_by TEXT,
  _updated_by TEXT,
  _deleted_at TEXT,
  _hlc TEXT NOT NULL,
  _version INTEGER NOT NULL DEFAULT 1,
  _field_hlc TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(_field_hlc))`;

/** Spaltendefinition eines Feldes (ohne Namen), oder null, wenn das Feld keine eigene Spalte hat. */
export function columnDefinition(m: FieldModel, model: AppModel): string | null {
  if (m.storage.kind !== 'column') return null;
  const col = m.module.sqlColumn(m.spec);
  if (!col) return null;
  const name = q(m.storage.column);
  let def = col.sqlType;
  if (col.check) def += ` CHECK (${col.check(name)})`;
  if (m.field.type === 'reference') {
    const rel = [...model.relations.values()].find((r) => r.from.fieldId === m.field.id);
    if (rel) def += ` REFERENCES ${q(tableName(rel.to.tableId))}(id)`;
  }
  return def;
}

export function createTableStatements(tm: TableModel, model: AppModel): string[] {
  const cols = [SYSTEM_COLUMNS];
  for (const m of tm.ordered) {
    const d = columnDefinition(m, model);
    if (d) cols.push(`${q((m.storage as { column: string }).column)} ${d}`);
  }
  const t = q(tm.sqlName);
  return [
    `CREATE TABLE ${t} (\n  ${cols.join(',\n  ')}\n) STRICT`,
    `CREATE INDEX ${q(`i_${tm.table.id}__alive`)} ON ${t} (_deleted_at)`,
    ...indexStatements(tm),
  ];
}

/** Indizes für Eindeutigkeit, definierte Indizes und Fremdschlüssel. */
export function indexStatements(tm: TableModel): string[] {
  const t = q(tm.sqlName);
  const out: string[] = [];
  for (const m of tm.ordered) {
    if (m.storage.kind !== 'column') continue;
    const col = q(m.storage.column);
    if (m.field.unique) out.push(`CREATE UNIQUE INDEX ${q(`u_${m.field.id}`)} ON ${t} (${col}) WHERE _deleted_at IS NULL`);
    if (m.field.type === 'reference') out.push(`CREATE INDEX ${q(`r_${m.field.id}`)} ON ${t} (${col})`);
  }
  for (const ix of tm.table.indexes ?? []) {
    const cols = ix.fieldIds.map((f) => {
      const m = tm.fields.get(f);
      if (!m) throw new Error(`Index ${ix.id}: Feld ${f} fehlt`);
      return m.storage.kind === 'system' ? m.storage.column : q(columnName(f));
    });
    out.push(`CREATE ${ix.unique ? 'UNIQUE ' : ''}INDEX ${q(`x_${ix.id}`)} ON ${t} (${cols.join(', ')})${ix.unique ? ' WHERE _deleted_at IS NULL' : ''}`);
  }
  return out;
}

export function linkTableStatementsFor(r: RelationDef): string[] {
  const l = q(linkTableName(r.id));
  return [
    `CREATE TABLE ${l} (
  left_id TEXT NOT NULL REFERENCES ${q(tableName(r.from.tableId))}(id),
  right_id TEXT NOT NULL REFERENCES ${q(tableName(r.to.tableId))}(id),
  position INTEGER,
  _created_at TEXT NOT NULL,
  _deleted_at TEXT,
  _hlc TEXT NOT NULL,
  PRIMARY KEY (left_id, right_id)
) STRICT`,
    `CREATE INDEX ${q(`i_${r.id}__right`)} ON ${l} (right_id)`,
  ];
}

export function createLinkTableStatements(model: AppModel): string[] {
  return [...model.relations.values()].filter((r) => r.kind === 'many_to_many').flatMap(linkTableStatementsFor);
}

/** SQL-Ausdruck, der eine skalierte Ganzzahl exakt als Dezimaltext darstellt (kein REAL, keine Rundung). */
export function exactDecimalExpr(col: string, scale: number): string {
  if (scale === 0) return `CAST(${col} AS TEXT)`;
  const p = 10 ** scale;
  const zeros = '0'.repeat(scale);
  return `CASE WHEN ${col} IS NULL THEN NULL ELSE (CASE WHEN ${col} < 0 THEN '-' ELSE '' END) || (abs(${col}) / ${p}) || '.' || substr('${zeros}' || (abs(${col}) % ${p}), -${scale}) END`;
}

function viewExpression(m: FieldModel): string | null {
  if (m.storage.kind === 'system') return m.storage.column;
  if (m.storage.kind !== 'column') return null;
  const col = q(m.storage.column);
  const scale = typeof m.spec.options?.scale === 'number' ? m.spec.options.scale : m.field.type === 'currency' ? 2 : m.field.type === 'percent' ? 4 : 0;
  switch (m.field.type) {
    case 'decimal':
    case 'currency':
    case 'percent':
      return exactDecimalExpr(col, scale);
    case 'single_select': {
      const choices = m.spec.options?.choices ?? [];
      if (!choices.length) return col;
      // Bezeichnungen sind Daten aus der Definition → als SQL-Stringliterale escaped.
      // eslint-disable-next-line no-control-regex
      const lit = (s: string) => `'${s.replace(/[\u0000-\u001f\u007f]/g, '').replace(/'/g, "''")}'`;
      return `CASE ${col} ${choices.map((c) => `WHEN ${lit(c.id)} THEN ${lit(c.label)}`).join(' ')} ELSE ${col} END`;
    }
    default:
      return col;
  }
}

/** Lesbare View: Keys als Spaltennamen, Dezimalwerte als exakter Text, Auswahlen als Bezeichnung, nur lebende Datensätze. */
export function createViewStatements(model: AppModel): string[] {
  const out: string[] = [];
  for (const tm of model.tables.values()) {
    if (tm.table.archived) continue;
    const cols = ['id AS _id', '_created_at', '_updated_at', '_version'];
    for (const m of tm.ordered) {
      if (m.field.archived) continue;
      const e = viewExpression(m);
      if (e) cols.push(`${e} AS ${q(m.field.key)}`);
    }
    out.push(`CREATE VIEW ${q(viewName(model.def.app.key, tm.table.key))} AS SELECT ${cols.join(', ')} FROM ${q(tm.sqlName)} WHERE _deleted_at IS NULL`);
  }
  return out;
}

/** Abfrage aller Views einer App (Präfix als Parameter, nicht als SQL-Text). */
export function listAppViewsQuery(appKey: string): { sql: string; params: string[] } {
  const prefix = `v_${appKey}__`;
  return { sql: "SELECT name FROM sqlite_schema WHERE type = 'view' AND substr(name, 1, length(?)) = ?", params: [prefix, prefix] };
}
