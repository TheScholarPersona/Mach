/**
 * Auswertung eines Formel-AST gegen eine Umgebung (Werte des Datensatzes, Lookups, Aggregate).
 * Kein eval, kein Zugriff auf JavaScript-Objekte; Schrittlimit gegen Endlosrechnung (Sicherheitskonzept T2).
 */
import type { FormulaNode } from '@forge/definition';
import {
  FormulaError,
  add,
  asNum,
  bool,
  compare,
  dateToDays,
  daysToDate,
  div,
  mul,
  num,
  numFromString,
  roundTo,
  text,
  toText,
  truthy,
  type FVal,
} from './values.ts';
import { criterion } from './criteria.ts';

export interface FormulaEnv {
  /** Wert eines Feldes der eigenen Tabelle (inkl. anderer Formeln). */
  value(fieldId: string): FVal;
  /** Einzelwert über eine n:1-Verknüpfung. */
  lookup(relationId: string, fieldId: string): FVal;
  /** Werte aller verknüpften Datensätze über die Rückwärtsseite (1:n). */
  aggregate(relationId: string, fieldId: string): FVal[];
  /** Richtung einer Beziehung aus Sicht der eigenen Tabelle. */
  direction(relationId: string): 'lookup' | 'aggregate' | undefined;
  /** Heutiges Datum (JJJJ-MM-TT), über die Uhr injiziert. */
  today: string;
}

export const MAX_STEPS = 20_000;

type Fn = (args: FormulaNode[], ev: (n: FormulaNode) => FVal) => FVal;

const flat = (vals: FVal[]): FVal[] => vals.flatMap((v) => (v && v.k === 'list' ? v.items : [v]));
const nums = (vals: FVal[]) => flat(vals).filter((v): v is Exclude<FVal, null> => v !== null);
const items = (v: FVal): FVal[] => (v && v.k === 'list' ? v.items : [v]);
const need = (args: FormulaNode[], min: number, max: number, name: string) => {
  if (args.length < min || args.length > max) throw new FormulaError('#WERT!', `${name}: ${min === max ? min : `${min}–${max}`} Argument(e) erwartet`);
};
const asDate = (v: FVal, what: string): string => {
  if (v && v.k === 'date') return v.v;
  if (v && v.k === 'text' && /^\d{4}-\d{2}-\d{2}/.test(v.v)) return v.v.slice(0, 10);
  throw new FormulaError('#TYP!', `${what}: Datum erwartet`);
};

/** Funktionsbibliothek (Whitelist). Namen englisch wie in Studio 3.0; deutsche Aliasse im Parser. */
export const FUNCTIONS: Record<string, { fn: Fn; help: string }> = {
  IF: { help: 'IF(Bedingung; dann; sonst)', fn: (a, ev) => (need(a, 2, 3, 'IF'), truthy(ev(a[0]!)) ? ev(a[1]!) : a[2] ? ev(a[2]) : null) },
  AND: { help: 'AND(a; b; …)', fn: (a, ev) => bool(a.every((x) => truthy(ev(x)))) },
  OR: { help: 'OR(a; b; …)', fn: (a, ev) => bool(a.some((x) => truthy(ev(x)))) },
  NOT: { help: 'NOT(a)', fn: (a, ev) => (need(a, 1, 1, 'NOT'), bool(!truthy(ev(a[0]!)))) },
  SUM: { help: 'SUM(Zahlen oder [Verknüpfung].[Feld])', fn: (a, ev) => nums(a.map(ev)).reduce<FVal>((s, v) => add(s, v, 1n), num(0n, 0)) },
  COUNT: { help: 'COUNT(Werte oder [Verknüpfung].[Feld])', fn: (a, ev) => num(BigInt(nums(a.map(ev)).length), 0) },
  AVERAGE: {
    help: 'AVERAGE(Zahlen)',
    fn: (a, ev) => {
      const xs = nums(a.map(ev));
      if (!xs.length) return null;
      return div(xs.reduce<FVal>((s, v) => add(s, v, 1n), num(0n, 0)), num(BigInt(xs.length), 0));
    },
  },
  COUNTIF: {
    help: 'COUNTIF([Verknüpfung].[Feld]; Kriterium) – zählt passende Einträge, z. B. "<>Geschlossen" oder ">=6"',
    fn: (a, ev) => {
      need(a, 2, 2, 'COUNTIF');
      const match = criterion(ev(a[1]!));
      return num(BigInt(items(ev(a[0]!)).filter(match).length), 0);
    },
  },
  SUMIF: {
    help: 'SUMIF([Verknüpfung].[Prüffeld]; Kriterium; [Verknüpfung].[Summenfeld]) – summiert, wo das Kriterium passt',
    fn: (a, ev) => {
      need(a, 2, 3, 'SUMIF');
      const test = items(ev(a[0]!));
      const match = criterion(ev(a[1]!));
      const sum = a[2] ? items(ev(a[2])) : test;
      if (sum.length !== test.length) throw new FormulaError('#WERT!', 'SUMIF: Prüf- und Summenliste müssen aus derselben Verknüpfung stammen');
      return sum.filter((v, i) => v !== null && match(test[i] ?? null)).reduce<FVal>((s, v) => add(s, v, 1n), num(0n, 0));
    },
  },
  MIN: { help: 'MIN(Werte)', fn: (a, ev) => nums(a.map(ev)).reduce<FVal>((m, v) => (m === null || compare(v, m) < 0 ? v : m), null) },
  MAX: { help: 'MAX(Werte)', fn: (a, ev) => nums(a.map(ev)).reduce<FVal>((m, v) => (m === null || compare(v, m) > 0 ? v : m), null) },
  ROUND: { help: 'ROUND(Zahl; Stellen)', fn: (a, ev) => (need(a, 1, 2, 'ROUND'), roundTo(ev(a[0]!), a[1] ? Number(toText(ev(a[1]))) : 0)) },
  ABS: {
    help: 'ABS(Zahl)',
    fn: (a, ev) => {
      need(a, 1, 1, 'ABS');
      const v = ev(a[0]!);
      if (v === null) return null;
      const x = asNum(v, 'ABS');
      return num(x.u < 0n ? -x.u : x.u, x.s);
    },
  },
  CONCAT: { help: 'CONCAT(Texte)', fn: (a, ev) => text(a.map((x) => toText(ev(x))).join('')) },
  LEN: { help: 'LEN(Text)', fn: (a, ev) => (need(a, 1, 1, 'LEN'), num(BigInt([...toText(ev(a[0]!))].length), 0)) },
  UPPER: { help: 'UPPER(Text)', fn: (a, ev) => (need(a, 1, 1, 'UPPER'), text(toText(ev(a[0]!)).toLocaleUpperCase('de-DE'))) },
  LOWER: { help: 'LOWER(Text)', fn: (a, ev) => (need(a, 1, 1, 'LOWER'), text(toText(ev(a[0]!)).toLocaleLowerCase('de-DE'))) },
  TRIM: { help: 'TRIM(Text)', fn: (a, ev) => (need(a, 1, 1, 'TRIM'), text(toText(ev(a[0]!)).trim())) },
  LEFT: { help: 'LEFT(Text; Anzahl)', fn: (a, ev) => (need(a, 2, 2, 'LEFT'), text([...toText(ev(a[0]!))].slice(0, Number(toText(ev(a[1]!)))).join(''))) },
  RIGHT: {
    help: 'RIGHT(Text; Anzahl)',
    fn: (a, ev) => {
      need(a, 2, 2, 'RIGHT');
      const chars = [...toText(ev(a[0]!))];
      const n = Number(toText(ev(a[1]!)));
      return text(n > 0 ? chars.slice(-n).join('') : '');
    },
  },
  BLANK: { help: 'BLANK()', fn: (a) => (need(a, 0, 0, 'BLANK'), null) },
  ISBLANK: { help: 'ISBLANK(Wert)', fn: (a, ev) => (need(a, 1, 1, 'ISBLANK'), bool(ev(a[0]!) === null || toText(ev(a[0]!)) === '')) },
  TODAY: { help: 'TODAY()', fn: () => null /* ersetzt in evaluate() */ },
  YEAR: { help: 'YEAR(Datum)', fn: (a, ev) => (need(a, 1, 1, 'YEAR'), dateOrNull(ev(a[0]!), (d) => num(BigInt(+d.slice(0, 4)), 0))) },
  MONTH: { help: 'MONTH(Datum)', fn: (a, ev) => (need(a, 1, 1, 'MONTH'), dateOrNull(ev(a[0]!), (d) => num(BigInt(+d.slice(5, 7)), 0))) },
  DAY: { help: 'DAY(Datum)', fn: (a, ev) => (need(a, 1, 1, 'DAY'), dateOrNull(ev(a[0]!), (d) => num(BigInt(+d.slice(8, 10)), 0))) },
  DAYS: {
    help: 'DAYS(Ende; Anfang) – Tage dazwischen',
    fn: (a, ev) => {
      need(a, 2, 2, 'DAYS');
      const e = ev(a[0]!);
      const s = ev(a[1]!);
      if (e === null || s === null) return null;
      return num(BigInt(dateToDays(asDate(e, 'DAYS')) - dateToDays(asDate(s, 'DAYS'))), 0);
    },
  },
  DATEADD: {
    help: 'DATEADD(Datum; Tage)',
    fn: (a, ev) => {
      need(a, 2, 2, 'DATEADD');
      const d = ev(a[0]!);
      const n = ev(a[1]!);
      if (d === null || n === null) return null;
      const x = asNum(n, 'DATEADD');
      if (x.s !== 0) throw new FormulaError('#WERT!', 'DATEADD: ganze Tage erwartet');
      return { k: 'date', v: daysToDate(dateToDays(asDate(d, 'DATEADD')) + Number(x.u)) };
    },
  },
};

function dateOrNull(v: FVal, f: (d: string) => FVal): FVal {
  return v === null ? null : f(asDate(v, 'Datum'));
}

/** Aggregatfunktionen dürfen Listen (Rückwärtsseite) aufnehmen; anderswo ist eine Liste ein Typfehler. */
export const AGGREGATES = new Set(['SUM', 'COUNT', 'COUNTIF', 'SUMIF', 'AVERAGE', 'MIN', 'MAX', 'CONCAT']);

export function evaluateFormula(ast: FormulaNode, env: FormulaEnv): { ok: true; value: FVal } | { ok: false; code: string; message: string } {
  let steps = 0;
  const ev = (n: FormulaNode, inAggregate = false): FVal => {
    if (++steps > MAX_STEPS) throw new FormulaError('#LIMIT!', 'Berechnungslimit erreicht');
    if ('lit' in n) {
      if (n.lit === null) return null;
      if (typeof n.lit === 'boolean') return bool(n.lit);
      if (typeof n.lit === 'number') return numFromString(String(n.lit));
      return n.kind === 'decimal' ? numFromString(n.lit) : n.kind === 'date' ? { k: 'date', v: n.lit } : text(n.lit);
    }
    if ('field' in n) {
      if (!n.via) return env.value(n.field);
      const dir = env.direction(n.via);
      if (dir === 'lookup') return env.lookup(n.via, n.field);
      if (dir === 'aggregate') {
        if (!inAggregate) throw new FormulaError('#TYP!', 'Mehrere verknüpfte Werte: bitte SUM, COUNT, COUNTIF, SUMIF, AVERAGE, MIN, MAX oder CONCAT verwenden');
        return { k: 'list', items: env.aggregate(n.via, n.field) };
      }
      throw new FormulaError('#BEZUG!', 'Verknüpfung nicht gefunden');
    }
    if ('fn' in n) {
      if (n.fn === 'TODAY') return { k: 'date', v: env.today };
      const f = FUNCTIONS[n.fn];
      if (!f) throw new FormulaError('#WERT!', `Unbekannte Funktion ${n.fn}`);
      const agg = AGGREGATES.has(n.fn);
      return f.fn(n.args, (x) => ev(x, agg));
    }
    const [a, b] = n.args;
    switch (n.op) {
      case 'neg': {
        const v = ev(a!);
        if (v === null) return null;
        const x = asNum(v, 'Vorzeichen');
        return num(-x.u, x.s);
      }
      case 'not':
        return bool(!truthy(ev(a!)));
      case '+':
        return add(ev(a!), ev(b!), 1n);
      case '-':
        return add(ev(a!), ev(b!), -1n);
      case '*':
        return mul(ev(a!), ev(b!));
      case '/':
        return div(ev(a!), ev(b!));
      case '&':
        return text(toText(ev(a!)) + toText(ev(b!)));
      default: {
        const x = ev(a!);
        const y = ev(b!);
        if (x === null || y === null) return n.op === '=' ? bool(x === y) : n.op === '<>' ? bool(x !== y) : null;
        const c = compare(x, y);
        return bool({ '=': c === 0, '<>': c !== 0, '<': c < 0, '<=': c <= 0, '>': c > 0, '>=': c >= 0 }[n.op]!);
      }
    }
  };
  try {
    return { ok: true, value: ev(ast) };
  } catch (e) {
    if (e instanceof FormulaError) return { ok: false, code: e.code, message: e.message };
    throw e;
  }
}
