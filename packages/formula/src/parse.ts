/**
 * Parser und Druck der Formelsprache (Pratt-Parser, ADR-0014). Syntax angelehnt an Studio 3.0 / Tabellenkalkulationen:
 *   Zahlen 12.5 · Texte "abc" ("" = Anführungszeichen) · WAHR/FALSCH als TRUE/FALSE · [Feld] · [Verknüpfung].[Feld]
 *   {Feld} (Schreibweise aus ADR-0014) wird ebenfalls gelesen; gedruckt wird immer [Feld] (ADR-0023).
 *   Operatoren: + - * / & (Text verketten) = <> != < <= > >= · Klammern · FUNKTION(arg; arg) mit , oder ; als Trenner
 * Gespeichert wird der AST mit Feld-IDs; Zahlen als exakte Dezimaltexte ({ lit: "0.1", kind: "decimal" }).
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';
import type { FormulaNode } from '@forge/definition';
import { directionOf, fieldById, findField, viaOf, type FormulaSchema } from './schema.ts';

export const MAX_SOURCE = 4000;
const MAX_TOKENS = 500;

type Tok =
  | { t: 'num'; v: string; at: number }
  | { t: 'str'; v: string; at: number }
  | { t: 'ref'; v: string; at: number }
  | { t: 'name'; v: string; at: number }
  | { t: 'op'; v: string; at: number }
  | { t: 'end'; at: number };

const fail = (message: string, at?: number): Result<never> => err(forgeError('formula.syntax', at === undefined ? message : `${message} (Position ${at + 1})`, { details: at === undefined ? {} : { at } }));

function tokenize(src: string): Result<Tok[]> {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const rest = src.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\s+/.exec(rest))) {
      i += m[0].length;
      continue;
    }
    if ((m = /^\[([^\]\r\n]{1,200})\]/.exec(rest)) || (m = /^\{([^}\r\n]{1,200})\}/.exec(rest))) out.push({ t: 'ref', v: m[1]!, at: i }); // {Feld}: ADR-0014, [Feld]: ADR-0023
    else if ((m = /^"((?:[^"]|"")*)"/.exec(rest))) out.push({ t: 'str', v: m[1]!.replace(/""/g, '"'), at: i });
    else if ((m = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(rest))) out.push({ t: 'num', v: m[0], at: i });
    else if ((m = /^[A-Za-zÄÖÜäöü_][A-Za-z0-9ÄÖÜäöüß_]*/.exec(rest))) out.push({ t: 'name', v: m[0].toUpperCase(), at: i });
    else if ((m = /^(?:<=|>=|<>|!=|==|[+\-*/&=<>(),;.])/.exec(rest))) out.push({ t: 'op', v: m[0] === '==' ? '=' : m[0] === '!=' ? '<>' : m[0], at: i });
    else return fail(`Unerlaubtes Zeichen „${rest[0]}“`, i);
    i += m[0].length;
    if (out.length > MAX_TOKENS) return fail('Formel zu komplex');
  }
  out.push({ t: 'end', at: src.length });
  return ok(out);
}

const BINARY: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '<=': 1, '>': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4 };
const ALIASES: Record<string, string> = { WAHR: 'TRUE', FALSCH: 'FALSE', WENN: 'IF', SUMME: 'SUM', MITTELWERT: 'AVERAGE', ANZAHL: 'COUNT', RUNDEN: 'ROUND', UND: 'AND', ODER: 'OR', NICHT: 'NOT', HEUTE: 'TODAY', LEER: 'BLANK', ISTLEER: 'ISBLANK', VERKETTEN: 'CONCAT', LÄNGE: 'LEN', ZÄHLENWENN: 'COUNTIF', SUMMEWENN: 'SUMIF' };

export function parseFormula(source: string, schema: FormulaSchema): Result<FormulaNode> {
  if (!source.trim()) return fail('Formel ist leer');
  if (source.length > MAX_SOURCE) return fail(`Formel länger als ${MAX_SOURCE} Zeichen`);
  const tk = tokenize(source);
  if (!tk.ok) return tk;
  const toks = tk.value;
  let p = 0;
  const peek = () => toks[p]!;
  const take = () => toks[p++]!;
  const isOp = (v: string) => peek().t === 'op' && (peek() as { v: string }).v === v;
  let depth = 0;

  const ref = (first: Tok & { t: 'ref' }): Result<FormulaNode> => {
    const f = findField(schema.table, first.v);
    if (!f) return fail(`Feld „${first.v}“ gibt es in „${schema.table.name}“ nicht`, first.at);
    if (isOp('.')) {
      take();
      const second = take();
      if (second.t !== 'ref') return fail('Nach „.“ wird ein [Feld] erwartet', second.at);
      const via = viaOf(schema.def, schema.table, f);
      if (!via) return fail(`„${f.label}“ ist keine Verknüpfung`, first.at);
      const g = findField(via.table, second.v);
      if (!g) return fail(`Feld „${second.v}“ gibt es in „${via.table.name}“ nicht`, second.at);
      return ok({ field: g.id, via: via.relation.id });
    }
    return ok({ field: f.id });
  };

  const primary = (): Result<FormulaNode> => {
    if (++depth > 64) return fail('Formel zu tief verschachtelt');
    try {
      const t = take();
      switch (t.t) {
        case 'num':
          return ok({ lit: t.v.startsWith('.') ? `0${t.v}` : t.v, kind: 'decimal' });
        case 'str':
          return ok({ lit: t.v });
        case 'ref':
          return ref(t);
        case 'name': {
          const name = ALIASES[t.v] ?? t.v;
          if (name === 'TRUE' || name === 'FALSE') {
            if (isOp('(')) {
              take();
              if (!isOp(')')) return fail('Erwartet: )', peek().at);
              take();
            }
            return ok({ lit: name === 'TRUE' });
          }
          if (!isOp('(')) return fail(`Nach „${t.v}“ wird „(“ erwartet`, peek().at);
          take();
          const args: FormulaNode[] = [];
          if (!isOp(')')) {
            for (;;) {
              const a = expr(0);
              if (!a.ok) return a;
              args.push(a.value);
              if (isOp(',') || isOp(';')) {
                take();
                continue;
              }
              break;
            }
          }
          if (!isOp(')')) return fail('Erwartet: ) oder ;', peek().at);
          take();
          return ok({ fn: name, args });
        }
        case 'op': {
          if (t.v === '(') {
            const e = expr(0);
            if (!e.ok) return e;
            if (!isOp(')')) return fail('Erwartet: )', peek().at);
            take();
            return e;
          }
          if (t.v === '-') {
            const e = primary();
            if (!e.ok) return e;
            return ok({ op: 'neg', args: [e.value] });
          }
          if (t.v === '+') return primary();
          return fail(`Unerwartet: „${t.v}“`, t.at);
        }
        case 'end':
          return fail('Formel endet unerwartet', t.at);
      }
    } finally {
      depth--;
    }
  };

  const expr = (minPrec: number): Result<FormulaNode> => {
    let left = primary();
    if (!left.ok) return left;
    for (;;) {
      const t = peek();
      if (t.t !== 'op' || !(t.v in BINARY)) break;
      const prec = BINARY[t.v]!;
      if (prec < minPrec || (prec === 1 && minPrec > 1)) break;
      take();
      const right = expr(prec + 1);
      if (!right.ok) return right;
      left = ok({ op: t.v as '+', args: [(left as { value: FormulaNode }).value, right.value] });
      if (prec === 1 && peek().t === 'op' && BINARY[(peek() as { v: string }).v] === 1) return fail('Vergleiche bitte mit AND(…)/OR(…) verbinden', peek().at);
    }
    return left;
  };

  const r = expr(0);
  if (!r.ok) return r;
  if (peek().t !== 'end') return fail(`Unerwartet: „${(peek() as { v?: string }).v ?? ''}“`, peek().at);
  return r;
}

const PREC: Record<string, number> = { ...BINARY, neg: 5 };

/** Erzeugt den Quelltext aus dem AST mit aktuellen Feldbezeichnungen (Umbenennen bricht keine Formel). */
export function printFormula(node: FormulaNode, schema: FormulaSchema, parentPrec = 0): string {
  if ('lit' in node) {
    if (typeof node.lit === 'string') return node.kind === 'decimal' ? node.lit : `"${node.lit.replace(/"/g, '""')}"`;
    if (typeof node.lit === 'number') return String(node.lit);
    if (typeof node.lit === 'boolean') return node.lit ? 'TRUE' : 'FALSE';
    return 'BLANK()';
  }
  if ('field' in node) {
    const hit = fieldById(schema.def, node.field);
    const name = hit ? hit.field.label : '?';
    if (!node.via) return `[${name}]`;
    const dir = directionOf(schema.def, schema.table, node.via);
    const refFieldId = dir ? (dir.direction === 'lookup' ? dir.relation.from.fieldId : dir.relation.to.inverseFieldId) : undefined;
    const refName = refFieldId ? (fieldById(schema.def, refFieldId)?.field.label ?? '?') : '?';
    return `[${refName}].[${name}]`;
  }
  if ('fn' in node) return `${node.fn}(${node.args.map((a) => printFormula(a, schema, 0)).join('; ')})`;
  if (node.op === 'neg') return `-${printFormula(node.args[0]!, schema, PREC.neg)}`;
  if (node.op === 'not') return `NOT(${printFormula(node.args[0]!, schema, 0)})`;
  const prec = PREC[node.op] ?? 0;
  const s = `${printFormula(node.args[0]!, schema, prec)} ${node.op} ${printFormula(node.args[1]!, schema, prec + 1)}`;
  return prec < parentPrec ? `(${s})` : s;
}
