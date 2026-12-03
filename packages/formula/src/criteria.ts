/**
 * Kriterien für COUNTIF/SUMIF (ZÄHLENWENN/SUMMEWENN) wie in Tabellenkalkulationen:
 *  - Wert (Zahl, Datum, Ja/Nein, Text) → gleich (Text ohne Groß/klein)
 *  - Text mit Vergleich am Anfang: "<>Geschlossen", ">=6", "<2027-01-01", "=" (leer), "<>" (nicht leer)
 *  - Leeres Kriterium (BLANK()) → leere Einträge
 * Leere Einträge erfüllen nur „leer“-Kriterien und „<>Wert“ (wie in Excel).
 */
import { compare, numFromString, toText, type FVal } from './values.ts';

type Op = '=' | '<>' | '<' | '<=' | '>' | '>=';
const lower = (s: string) => s.normalize('NFC').toLocaleLowerCase('de-DE');

export type Criterion = (item: FVal) => boolean;

/** Operand aus Text an den Typ des Eintrags anpassen (Zahl mit Punkt oder Komma, Datum JJJJ-MM-TT, WAHR/FALSCH). */
function operandFor(item: Exclude<FVal, null>, raw: string): FVal | undefined {
  const s = raw.trim();
  if (item.k === 'num') {
    const n = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s; // „1.234,5“ oder „1234.5“
    return /^-?\d+(\.\d+)?$/.test(n) ? numFromString(n) : undefined;
  }
  if (item.k === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(s) ? { k: 'date', v: s } : undefined;
  if (item.k === 'bool') {
    const u = s.toUpperCase();
    return u === 'WAHR' || u === 'TRUE' ? { k: 'bool', v: true } : u === 'FALSCH' || u === 'FALSE' ? { k: 'bool', v: false } : undefined;
  }
  return { k: 'text', v: s };
}

function test(op: Op, item: Exclude<FVal, null>, operand: FVal): boolean {
  if (operand === null) return op === '<>';
  if (item.k === 'text' && operand.k === 'text') {
    const c = lower(item.v).localeCompare(lower(operand.v), 'de');
    return { '=': c === 0, '<>': c !== 0, '<': c < 0, '<=': c <= 0, '>': c > 0, '>=': c >= 0 }[op];
  }
  let c: number;
  try {
    c = compare(item, operand);
  } catch {
    return op === '<>'; // unterschiedliche Typen: nur „ungleich“ trifft zu
  }
  return { '=': c === 0, '<>': c !== 0, '<': c < 0, '<=': c <= 0, '>': c > 0, '>=': c >= 0 }[op];
}

export function criterion(crit: FVal): Criterion {
  if (crit === null) return (x) => x === null || toText(x) === '';
  if (crit.k === 'list') return () => false;
  if (crit.k !== 'text') return (x) => x !== null && test('=', x, crit);
  const m = /^(<>|>=|<=|=|<|>)([\s\S]*)$/.exec(crit.v);
  const op: Op = m ? (m[1] as Op) : '=';
  const raw = m ? m[2]! : crit.v;
  if (raw.trim() === '') {
    // "=" bzw. "" → leer; "<>" → nicht leer; "<", ">" ohne Wert → nie
    if (op === '=') return (x) => x === null || toText(x) === '';
    if (op === '<>') return (x) => x !== null && toText(x) !== '';
    return () => false;
  }
  return (x) => {
    if (x === null || (x.k === 'text' && x.v === '')) return op === '<>';
    if (x.k === 'list') return false;
    const operand = operandFor(x, raw);
    return operand === undefined ? op === '<>' : test(op, x, operand);
  };
}
