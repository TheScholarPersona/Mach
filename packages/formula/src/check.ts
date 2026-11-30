/**
 * Statische Prüfung von Formeln (zusätzlich zur Verweisprüfung in @forge/definition):
 * bekannte Funktionen, Listen nur in Aggregatfunktionen, Lookups nicht auf Formelfelder (Version 1),
 * grobe Typverträglichkeit mit dem Ergebnistyp.
 */
import type { AppDefinition, FieldDef, FormulaNode, TableDef } from '@forge/definition';
import { AGGREGATES, FUNCTIONS } from './evaluate.ts';
import { directionOf, fieldById } from './schema.ts';

export interface FormulaIssue {
  code: string;
  message: string;
  path: string;
}

type Ty = 'num' | 'text' | 'bool' | 'date' | 'any';

const NUM_FIELDS = new Set(['integer', 'decimal', 'currency', 'percent']);
const fieldTy = (f: FieldDef): Ty =>
  NUM_FIELDS.has(f.type)
    ? 'num'
    : f.type === 'boolean'
      ? 'bool'
      : ['date', 'datetime', 'created_at', 'updated_at'].includes(f.type)
        ? 'date'
        : f.type === 'formula'
          ? resultTy(f.options?.resultType)
          : 'text';
const resultTy = (r: string | undefined): Ty => (!r ? 'any' : NUM_FIELDS.has(r) ? 'num' : r === 'boolean' ? 'bool' : r === 'date' || r === 'datetime' ? 'date' : 'text');

const FN_TY: Record<string, Ty> = {
  AND: 'bool', OR: 'bool', NOT: 'bool', ISBLANK: 'bool',
  SUM: 'num', COUNT: 'num', AVERAGE: 'num', ROUND: 'num', ABS: 'num', LEN: 'num', YEAR: 'num', MONTH: 'num', DAY: 'num', DAYS: 'num',
  CONCAT: 'text', UPPER: 'text', LOWER: 'text', TRIM: 'text', LEFT: 'text', RIGHT: 'text',
  TODAY: 'date', DATEADD: 'date',
};

export function checkFormula(ast: FormulaNode, def: AppDefinition, table: TableDef, resultType: string | undefined, basePath: string): FormulaIssue[] {
  const issues: FormulaIssue[] = [];
  const walk = (n: FormulaNode, path: string, inAgg: boolean): Ty => {
    if ('lit' in n) return n.lit === null ? 'any' : typeof n.lit === 'boolean' ? 'bool' : n.kind === 'decimal' || typeof n.lit === 'number' ? 'num' : n.kind === 'date' ? 'date' : 'text';
    if ('field' in n) {
      const hit = fieldById(def, n.field);
      if (!hit) return 'any';
      if (n.via) {
        const dir = directionOf(def, table, n.via);
        if (!dir) issues.push({ code: 'formula.via', message: 'Verknüpfung passt nicht zu dieser Tabelle', path });
        else {
          if (dir.direction === 'aggregate' && !inAgg) issues.push({ code: 'formula.list', message: `„${hit.field.label}“ liefert mehrere Werte – bitte SUM, COUNT, AVERAGE, MIN, MAX oder CONCAT verwenden`, path });
          if (hit.field.type === 'formula') issues.push({ code: 'formula.via_formula', message: 'Formelfelder anderer Tabellen können (noch) nicht verwendet werden', path });
        }
      }
      return fieldTy(hit.field);
    }
    if ('fn' in n) {
      if (!FUNCTIONS[n.fn]) issues.push({ code: 'formula.function', message: `Unbekannte Funktion ${n.fn}`, path });
      const types = n.args.map((a, i) => walk(a, `${path}/args/${i}`, AGGREGATES.has(n.fn)));
      if (n.fn === 'IF') {
        const [, a = 'any', b = 'any'] = types;
        if (a !== 'any' && b !== 'any' && a !== b) issues.push({ code: 'formula.if_types', message: 'IF: „dann“ und „sonst“ liefern unterschiedliche Typen', path });
        return a === 'any' ? b : a;
      }
      if (n.fn === 'MIN' || n.fn === 'MAX') return types[0] ?? 'any';
      return FN_TY[n.fn] ?? 'any';
    }
    const t = n.args.map((a, i) => walk(a, `${path}/args/${i}`, false));
    if (n.op === '&') return 'text';
    if (['=', '<>', '<', '<=', '>', '>=', 'not'].includes(n.op)) return 'bool';
    for (const [i, x] of t.entries()) if (x === 'text' || x === 'date') issues.push({ code: 'formula.type', message: `Rechnung mit ${x === 'text' ? 'Text' : 'Datum'} – für Texte „&“ verwenden`, path: `${path}/args/${i}` });
    return 'num';
  };
  const ty = walk(ast, basePath, false);
  const want = resultTy(resultType);
  if (ty !== 'any' && want !== 'any' && want !== 'text' && ty !== want) {
    issues.push({ code: 'formula.result_type', message: `Ergebnis ist ${ty === 'num' ? 'eine Zahl' : ty === 'bool' ? 'Ja/Nein' : ty === 'date' ? 'ein Datum' : 'Text'}, als Ergebnistyp ist „${resultType}“ gewählt`, path: basePath });
  }
  return issues;
}

/** Prüft alle Formelfelder einer Definition (für Studio und Migrationsplaner). */
export function checkDefinitionFormulas(def: AppDefinition): FormulaIssue[] {
  const out: FormulaIssue[] = [];
  def.tables.forEach((t, ti) =>
    t.fields.forEach((f, fi) => {
      if (f.type !== 'formula' || f.archived || !f.options?.expression) return;
      out.push(...checkFormula(f.options.expression.ast, def, t, f.options.resultType, `/tables/${ti}/fields/${fi}/options/expression/ast`));
    }),
  );
  return out;
}
