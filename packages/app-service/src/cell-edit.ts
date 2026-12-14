/**
 * Direktbearbeitung in der Tabelle (ADR-0086): welche Felder sich in einer Zelle ändern lassen.
 * Rein, ohne Speicher- und Browserzugriff. Alles Übrige bleibt dem Formular vorbehalten.
 */
import type { AppDefinition, FieldDef } from '@forge/definition';
import { fieldType } from '@forge/field-types';

/** Feldarten mit kurzer, einzeiliger Eingabe. Langtext, Mehrfachauswahl, Verknüpfungen, Dateien, Adresse und Geo brauchen das Formular. */
export const INLINE_TYPES: ReadonlySet<string> = new Set(['text', 'integer', 'decimal', 'currency', 'percent', 'date', 'time', 'datetime', 'boolean', 'single_select', 'email', 'phone', 'url']);

/** Grund, warum ein Feld nicht in der Zelle bearbeitet werden kann, oder null. */
export function inlineEditProblem(f: FieldDef | undefined, def?: AppDefinition): string | null {
  if (!f || f.archived) return 'Feld nicht gefunden';
  if (!INLINE_TYPES.has(f.type)) return `„${f.label}“ lässt sich nur im Formular bearbeiten`;
  if (fieldType(f.type).system) return `„${f.label}“ wird berechnet`;
  if (def && (def.relations ?? []).some((r) => r.to.inverseFieldId === f.id)) return `„${f.label}“ wird aus der Gegenseite gepflegt`;
  return null;
}

/** Nächste bearbeitbare Zelle bei Tab (dir 1) bzw. Umschalt+Tab (dir -1) in Zeilen-Reihenfolge; null am Rand. */
export function nextCell(rows: number, editableCols: readonly number[], row: number, col: number, dir: 1 | -1): { row: number; col: number } | null {
  if (!editableCols.length || rows <= 0) return null;
  const cols = [...editableCols].sort((a, b) => a - b);
  const i = cols.indexOf(col);
  if (dir === 1) {
    if (i >= 0 && i < cols.length - 1) return { row, col: cols[i + 1]! };
    if (i < 0) {
      const after = cols.find((c) => c > col);
      if (after !== undefined) return { row, col: after };
    }
    return row + 1 < rows ? { row: row + 1, col: cols[0]! } : null;
  }
  if (i > 0) return { row, col: cols[i - 1]! };
  if (i < 0) {
    const before = [...cols].reverse().find((c) => c < col);
    if (before !== undefined) return { row, col: before };
  }
  return row > 0 ? { row: row - 1, col: cols[cols.length - 1]! } : null;
}
