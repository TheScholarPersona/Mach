/**
 * Bezeichner entstehen ausschließlich aus validierten IDs (AGENTS.md Regel 5, Sicherheitskonzept T3).
 * Werte werden immer als Parameter gebunden – nie in SQL-Text eingesetzt.
 */
import { isId, KEY_PATTERN, type IdPrefix } from '@forge/foundation';

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Setzt einen Bezeichner in doppelte Anführungszeichen; lehnt alles außer [A-Za-z0-9_] ab. */
export function q(ident: string): string {
  if (!IDENT.test(ident)) throw new Error(`Unzulässiger SQL-Bezeichner: ${ident}`);
  return `"${ident}"`;
}

function requireId(id: string, prefix: IdPrefix): string {
  if (!isId(id, prefix)) throw new Error(`Ungültige ${prefix}-ID: ${id}`);
  return id;
}

export const tableName = (tableId: string) => `t_${requireId(tableId, 'tbl')}`;
export const columnName = (fieldId: string) => `c_${requireId(fieldId, 'fld')}`;
export const linkTableName = (relationId: string) => `l_${requireId(relationId, 'rel')}`;
/** Schattenspalte für Originalwerte bei verlustbehafteten Typänderungen (docs/architecture/08 §3.3). */
export const shadowColumnName = (fieldId: string, revision: number) => `c_${requireId(fieldId, 'fld')}__r${revision}`;

export function viewName(appKey: string, tableKey: string): string {
  if (!KEY_PATTERN.test(appKey) || !KEY_PATTERN.test(tableKey)) throw new Error('Ungültiger Key für View-Namen');
  return `v_${appKey}__${tableKey}`;
}

/** Escaping für LIKE … ESCAPE '\'. */
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(', ');
