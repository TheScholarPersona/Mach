/**
 * Versionen eines Datei-/Bildfelds (Stufe F2) – abgeleitet aus dem Journal (jede Änderung steht dort, Regel 7).
 * Frühere Dateien bleiben erhalten, solange das Journal sie erwähnt (Aufräumregel ADR-0027).
 */
import { parseHlc } from '@forge/foundation';
import type { SqlTx } from '@forge/ports';
import type { TableModel } from './model.ts';

export interface FieldVersion {
  /** Zeitpunkt (ISO) der Änderung. */
  at: string;
  actor: string;
  kind: string;
  /** Wert NACH der Änderung (kodierte Verweise; leer = Feld geleert). */
  refs: string[];
}

export async function fieldHistory(tx: SqlTx, tm: TableModel, recordId: string, fieldId: string, limit = 50): Promise<FieldVersion[]> {
  const m = tm.fields.get(fieldId);
  if (!m || (m.field.type !== 'file' && m.field.type !== 'image')) return [];
  const rows = await tx.all<{ hlc: string; actor: string; kind: string; v: string | null }>(
    `SELECT hlc, actor, kind, json_extract(payload, ?) AS v FROM _forge_journal
      WHERE table_id = ? AND record_id = ? AND kind IN ('record.insert', 'record.update') AND json_type(payload, ?) IS NOT NULL
      ORDER BY seq DESC LIMIT ?`,
    [`$.values.${fieldId}`, tm.table.id, recordId, `$.values.${fieldId}`, Math.min(Math.max(limit, 1), 200)],
  );
  return rows.map((r) => {
    const t = parseHlc(r.hlc);
    let refs: string[] = [];
    try {
      const v: unknown = r.v === null ? null : JSON.parse(r.v);
      if (Array.isArray(v)) refs = v.filter((x): x is string => typeof x === 'string');
    } catch {
      refs = [];
    }
    return { at: t.ok ? new Date(t.value.ms).toISOString() : '', actor: r.actor, kind: r.kind, refs };
  });
}
