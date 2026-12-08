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
  /** Namen verknüpfter Einträge (Feld-ID → Eintrags-ID → Name); ohne: die ID (Stufe E7). */
  labels?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Erste Spalte „ID“ – zum Wiedereinlesen mit Zuordnung über die ID (Stufe E7). */
  idColumn?: boolean;
}

export function toCsv(tm: TableModel, records: readonly RecordData[], opts: CsvOptions): string {
  const sep = opts.separator ?? ';';
  const escapeFormulas = opts.escapeFormulas ?? true;
  const fields = tm.ordered.filter((m) => (m.storage.kind === 'column' || m.storage.kind === 'system') && !m.field.archived && m.module.supported);
  const cell = (s: string, numeric: boolean) => {
    let v = s;
    // Auch Werte, die schon mit ' vor einem Formelzeichen beginnen, bekommen ein weiteres ' – sonst entfernt der Import ihr eigenes.
    if (escapeFormulas && !numeric && /^'*[=+\-@\t\r]/.test(v)) v = `'${v}`;
    return /["\n\r]/.test(v) || v.includes(sep) ? `"${v.replace(/"/g, '""')}"` : v;
  };
  const lines = [[...(opts.idColumn ? ['ID'] : []), ...fields.map((m) => cell(m.field.label, false))].join(sep)];
  for (const r of records) {
    lines.push(
      [
        ...(opts.idColumn ? [r.id] : []),
        ...fields.map((m) => {
          const v = (r.values[m.field.id] ?? null) as CanonicalValue | null;
          if (m.field.type === 'reference' && typeof v === 'string' && opts.labels?.[m.field.id]?.[v]) return cell(opts.labels[m.field.id]![v]!, false);
          // n:m (ADR-0057): Namen mit Komma getrennt (der CSV-Import liest sie so wieder ein)
          if (m.field.type === 'reference' && Array.isArray(v)) return cell(v.map((id) => opts.labels?.[m.field.id]?.[id] ?? id).join(', '), false);
          return cell(m.module.format(v, m.spec, { locale: opts.locale }), NUMERIC.has(m.field.type));
        }),
      ].join(sep),
    );
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}
