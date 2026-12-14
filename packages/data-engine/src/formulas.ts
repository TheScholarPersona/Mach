/**
 * Formelfelder beim Lesen berechnen (Stufe B, ADR-0014). Formeln werden nicht gespeichert:
 * Werte entstehen aus dem aktuellen Datensatz, n:1-Lookups und 1:n-Aggregaten über die Rückwärtsseite.
 * Pro Abfrage werden verknüpfte Datensätze gebündelt geladen (höchstens eine Abfrage je Beziehung und 500 IDs).
 */
import type { CanonicalValue } from '@forge/field-types';
import type { FormulaNode, RelationDef } from '@forge/definition';
import { evaluateFormula, fromFieldValue, resultSpec, toFieldValue, type FVal, type FormulaEnv } from '@forge/formula';
import type { SqlTx, SqlValue } from '@forge/ports';
import type { AppModel, FieldModel, TableModel } from './model.ts';
import { rowToRecord, selectList, type RecordData } from './records.ts';
import { q } from './sql.ts';
import { attachRollups } from './rollups.ts';

export interface FormulaFieldError {
  code: string;
  message: string;
}

interface Usage {
  rel: RelationDef;
  direction: 'lookup' | 'aggregate';
  /** Verwendete Felder der verknüpften Tabelle. */
  fields: Set<string>;
}

const CHUNK = 500;
/** Formeln verknüpfter Tabellen werden rekursiv berechnet (Zyklen verhindert die Definitionsprüfung); Tiefe begrenzt. */
export const MAX_FORMULA_DEPTH = 4;

function formulaFields(tm: TableModel): FieldModel[] {
  return tm.ordered.filter((m) => m.field.type === 'formula' && !m.field.archived && m.field.options?.expression);
}

function usages(model: AppModel, tm: TableModel, fields: FieldModel[]): Map<string, Usage> {
  const out = new Map<string, Usage>();
  const walk = (n: FormulaNode): void => {
    if ('field' in n) {
      if (!n.via) return;
      const have = out.get(n.via);
      if (have) return void have.fields.add(n.field);
      const rel = model.relations.get(n.via);
      if (!rel) return;
      if (rel.from.tableId === tm.table.id) out.set(n.via, { rel, direction: 'lookup', fields: new Set([n.field]) });
      else if (rel.to.tableId === tm.table.id) out.set(n.via, { rel, direction: 'aggregate', fields: new Set([n.field]) });
    } else if ('args' in n) n.args.forEach(walk);
  };
  for (const m of fields) walk(m.field.options!.expression!.ast);
  return out;
}

async function loadByColumn(tx: SqlTx, tm: TableModel, column: string, ids: readonly string[], extra = ''): Promise<{ key: string; rec: RecordData }[]> {
  const out: { key: string; rec: RecordData }[] = [];
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const chunk = unique.slice(i, i + CHUNK);
    const rows = await tx.all<Record<string, SqlValue>>(
      `SELECT ${selectList(tm)}, ${q(column)} AS __key FROM ${q(tm.sqlName)} WHERE ${q(column)} IN (${chunk.map(() => '?').join(', ')}) AND _deleted_at IS NULL${extra}`,
      chunk,
    );
    for (const r of rows) out.push({ key: String(r.__key), rec: rowToRecord(tm, r) });
  }
  return out;
}

/** Ergänzt `values` um berechnete Formelwerte; Fehler landen in `formulaErrors` (Wert dann leer). */
export async function computeFormulas(tx: SqlTx, model: AppModel, tm: TableModel, input: RecordData[], today: string, depth = 0): Promise<RecordData[]> {
  // Rollups zuerst (ADR-0087): Formeln dürfen sie verwenden
  const records = await attachRollups(tx, tm, input);
  const fields = formulaFields(tm);
  if (!fields.length || !records.length) return records;
  const use = usages(model, tm, fields);

  // Formelfelder der verknüpften Tabelle, die verwendet werden → dort zuerst berechnen (Stufe J+)
  const withFormulas = async (t: TableModel, u: Usage, rows: RecordData[]): Promise<RecordData[]> =>
    depth < MAX_FORMULA_DEPTH && [...u.fields].some((f) => ['formula', 'rollup'].includes(t.fields.get(f)?.field.type ?? '')) ? computeFormulas(tx, model, t, rows, today, depth + 1) : rows;

  // Gebündeltes Laden verknüpfter Datensätze
  const lookups = new Map<string, { tm: TableModel; byId: Map<string, RecordData> }>();
  const aggregates = new Map<string, { tm: TableModel; byParent: Map<string, RecordData[]> }>();
  for (const [relId, u] of use) {
    if (u.direction === 'lookup') {
      const target = model.tables.get(u.rel.to.tableId);
      const fk = tm.fields.get(u.rel.from.fieldId);
      if (!target || !fk) continue;
      const ids = records.map((r) => r.values[fk.field.id]).filter((v): v is string => typeof v === 'string');
      const rows = await loadByColumn(tx, target, 'id', ids);
      const recs = await withFormulas(target, u, rows.map((x) => x.rec));
      lookups.set(relId, { tm: target, byId: new Map(recs.map((r) => [r.id, r])) });
    } else {
      const child = model.tables.get(u.rel.from.tableId);
      const fk = child?.fields.get(u.rel.from.fieldId);
      if (!child || !fk || fk.storage.kind !== 'column') continue;
      const rows = await loadByColumn(tx, child, fk.storage.column, records.map((r) => r.id), ' ORDER BY id');
      const recs = await withFormulas(child, u, rows.map((x) => x.rec));
      const byParent = new Map<string, RecordData[]>();
      rows.forEach((x, i) => byParent.set(x.key, [...(byParent.get(x.key) ?? []), recs[i]!]));
      aggregates.set(relId, { tm: child, byParent });
    }
  }

  const fval = (t: TableModel, rec: RecordData | undefined, fieldId: string): FVal => {
    const m = t.fields.get(fieldId);
    if (!m || !rec) return null;
    // Formelfelder verknüpfter Tabellen: Wert liegt im Ergebnistyp vor (Stufe J+)
    return fromFieldValue(rec.values[fieldId] ?? null, m.field.type === 'formula' || m.field.type === 'rollup' ? resultSpec(m.field.options) : m.spec);
  };

  return records.map((rec) => {
    const values: Record<string, CanonicalValue | null> = { ...rec.values };
    const errors: Record<string, FormulaFieldError> = {};
    const memo = new Map<string, FVal>();
    const active = new Set<string>();
    const own = (fieldId: string): FVal => {
      const m = tm.fields.get(fieldId);
      if (!m) return null;
      if (m.field.type === 'rollup') return fromFieldValue(values[fieldId] ?? null, resultSpec(m.field.options));
      if (m.field.type !== 'formula') return fromFieldValue(values[fieldId] ?? null, m.spec);
      if (memo.has(fieldId)) return memo.get(fieldId)!;
      if (active.has(fieldId) || !m.field.options?.expression) return null; // Zyklen verhindert die Definitionsprüfung
      active.add(fieldId);
      const spec = resultSpec(m.field.options);
      const r = evaluateFormula(m.field.options.expression.ast, env);
      active.delete(fieldId);
      let out: FVal = null;
      if (!r.ok) errors[fieldId] = { code: r.code, message: r.message };
      else {
        const c = toFieldValue(r.value, spec);
        if (c.ok) {
          values[fieldId] = c.value;
          out = fromFieldValue(c.value, spec);
        } else errors[fieldId] = { code: '#TYP!', message: c.error.message };
      }
      memo.set(fieldId, out);
      return out;
    };
    const env: FormulaEnv = {
      value: own,
      lookup: (relId, fieldId) => {
        const l = lookups.get(relId);
        const fk = model.relations.get(relId)?.from.fieldId;
        const target = fk ? values[fk] : null;
        return l && typeof target === 'string' ? fval(l.tm, l.byId.get(target), fieldId) : null;
      },
      aggregate: (relId, fieldId) => {
        const a = aggregates.get(relId);
        return a ? (a.byParent.get(rec.id) ?? []).map((r) => fval(a.tm, r, fieldId)) : [];
      },
      direction: (relId) => use.get(relId)?.direction,
      today,
    };
    for (const m of fields) {
      values[m.field.id] = null;
    }
    for (const m of fields) own(m.field.id);
    return { ...rec, values, ...(Object.keys(errors).length ? { formulaErrors: errors } : {}) };
  });
}
