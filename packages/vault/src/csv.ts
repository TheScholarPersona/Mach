/**
 * CSV-Export einer Tabelle für Tabellenkalkulationen (Excel, Numbers).
 * Standard für deutsche Programme: Semikolon, lokalisierte Werte, UTF-8 mit BOM.
 * Sicherheitskonzept T6: Textzellen, die mit = + - @ Tab oder CR beginnen, werden mit ' maskiert,
 * damit Tabellenkalkulationen sie nicht als Formel ausführen. Zahlenfelder werden nicht maskiert (stammen aus BigInt).
 */
import type { CanonicalValue } from '@forge/field-types';
import type { RecordData, TableModel } from '@forge/data-engine';

const NUMERIC = new Set(['integer', 'decimal', 'currency', 'percent']);

export interface CsvOptions {
  locale: string;
  separator?: ';' | ',' | '\t';
  escapeFormulas?: boolean;
}

export function toCsv(tm: TableModel, records: readonly RecordData[], opts: CsvOptions): string {
  const sep = opts.separator ?? ';';
  const escapeFormulas = opts.escapeFormulas ?? true;
  const fields = tm.ordered.filter((m) => (m.storage.kind === 'column' || m.storage.kind === 'system') && !m.field.archived && m.module.supported);
  const cell = (s: string, numeric: boolean) => {
    let v = s;
    if (escapeFormulas && !numeric && /^[=+\-@\t\r]/.test(v)) v = `'${v}`;
    return /["\n\r]/.test(v) || v.includes(sep) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const lines = [fields.map((m) => cell(m.field.label, false)).join(sep)];
  for (const r of records) {
    lines.push(
      fields
        .map((m) => {
          const v = (r.values[m.field.id] ?? null) as CanonicalValue | null;
          return cell(m.module.format(v, m.spec, { locale: opts.locale }), NUMERIC.has(m.field.type));
        })
        .join(sep),
    );
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
