/**
 * Volltextsuche (Stufe E1, ADR-0025): FTS5-Index je Fachtabelle, über Trigger synchron gehalten.
 * Die Trigger tragen eine Signatur im Namen; passt sie nicht zur aktuellen Definition, wird der Index neu aufgebaut.
 */
import { sha256Hex } from '@forge/foundation';
import type { SqlTx, SqlValue } from '@forge/ports';
import type { AppModel, FieldModel, TableModel } from './model.ts';
import { q, tableName } from './sql.ts';

const TEXT_TYPES = new Set(['text', 'long_text', 'email', 'phone', 'url']);

/** Name der FTS-Tabelle – nur aus der Tabellen-ID abgeleitet (Regel 5). */
export const ftsName = (tableId: string): string => `f_${tableName(tableId).slice(2)}`;
const triggerPrefix = (tableId: string) => `fts_${tableName(tableId).slice(2)}_`;

/** SQL-Stringliteral (nur für Auswahlbezeichnungen im Trigger-Text; Trigger kennen keine Parameter). */
function sqlString(s: string): string {
  if (s.includes('\u0000')) throw new Error('Unzulässiges Zeichen in Bezeichnung');
  return `'${s.replace(/'/g, "''")}'`;
}

/** Felder, die in den Suchindex eingehen. */
export function searchFields(tm: TableModel): FieldModel[] {
  return tm.ordered.filter((m) => m.storage.kind === 'column' && !m.field.archived && (TEXT_TYPES.has(m.field.type) || m.field.type === 'single_select' || m.field.type === 'file' || m.field.type === 'image'));
}

/** Ausdruck für die Spalte `body` (alias = 'NEW' in Triggern bzw. Tabellenname beim Neuaufbau). */
function bodyExpr(tm: TableModel, alias: string): string | null {
  const parts = searchFields(tm).map((m) => {
    const col = `${alias}.${q((m.storage as { column: string }).column)}`;
    if (m.field.type === 'file' || m.field.type === 'image') {
      // Dateinamen aus den Verweisen „sha256:größe:mime:name“ (Stufe F2): alles nach dem dritten Doppelpunkt
      const r1 = 'substr(j.value, 66)';
      const r2 = `substr(${r1}, instr(${r1}, ':') + 1)`;
      return `coalesce((SELECT group_concat(substr(${r2}, instr(${r2}, ':') + 1), ' ') FROM json_each(${col}) AS j), '')`;
    }
    if (m.field.type !== 'single_select') return `coalesce(${col}, '')`;
    const choices = m.spec.options?.choices ?? [];
    if (!choices.length) return "''";
    return `(CASE ${col} ${choices.map((c) => `WHEN ${sqlString(c.id)} THEN ${sqlString(c.label)}`).join(' ')} ELSE '' END)`;
  });
  return parts.length ? parts.join(` || ' ' || `) : null;
}

function signature(tm: TableModel): string | null {
  const body = bodyExpr(tm, 'NEW');
  return body ? sha256Hex(`${tm.table.id}|v1|${body}`).slice(0, 12) : null;
}

/** Entfernt die Such-Trigger einer Tabelle (vor Spaltenänderungen in Migrationen – Trigger blockieren DROP COLUMN). */
export async function dropSearchTriggers(tx: SqlTx, tableId: string): Promise<void> {
  const rows = await tx.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE ? ESCAPE '\\'", [`${triggerPrefix(tableId).replace(/_/g, '\\_')}%`]);
  for (const r of rows) await tx.run(`DROP TRIGGER ${q(r.name)}`);
}

/** Entfernt Index und Trigger (Tabelle endgültig gelöscht). */
export async function dropSearchIndex(tx: SqlTx, tableId: string): Promise<void> {
  await dropSearchTriggers(tx, tableId);
  await tx.run(`DROP TABLE IF EXISTS ${q(ftsName(tableId))}`);
}

/**
 * Stellt für alle Tabellen der App den passenden Suchindex her (idempotent, nur bei Abweichung Neuaufbau).
 * Liefert die Anzahl neu aufgebauter Indizes.
 */
export async function syncSearchIndexes(tx: SqlTx, model: AppModel): Promise<number> {
  let rebuilt = 0;
  for (const tm of model.tables.values()) {
    const sig = signature(tm);
    const prefix = triggerPrefix(tm.table.id);
    const existing = (await tx.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE ? ESCAPE '\\'", [`${prefix.replace(/_/g, '\\_')}%`])).map((r) => r.name);
    const want = sig ? ['i', 'u', 'd'].map((k) => `${prefix}${k}_${sig}`) : [];
    const ftsExists = (await tx.all("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", [ftsName(tm.table.id)])).length > 0;
    if (sig && ftsExists && want.every((n) => existing.includes(n)) && existing.length === want.length) continue;
    await dropSearchIndex(tx, tm.table.id);
    if (!sig) continue;
    const f = q(ftsName(tm.table.id));
    const t = q(tm.sqlName);
    await tx.run(`CREATE VIRTUAL TABLE ${f} USING fts5(body, tokenize = 'unicode61 remove_diacritics 2')`);
    await tx.run(`INSERT INTO ${f}(rowid, body) SELECT rowid, ${bodyExpr(tm, t)} FROM ${t}`);
    const nb = bodyExpr(tm, 'NEW')!;
    await tx.run(`CREATE TRIGGER ${q(want[0]!)} AFTER INSERT ON ${t} BEGIN INSERT INTO ${f}(rowid, body) VALUES (NEW.rowid, ${nb}); END`);
    await tx.run(`CREATE TRIGGER ${q(want[1]!)} AFTER UPDATE ON ${t} BEGIN DELETE FROM ${f} WHERE rowid = OLD.rowid; INSERT INTO ${f}(rowid, body) VALUES (NEW.rowid, ${nb}); END`);
    await tx.run(`CREATE TRIGGER ${q(want[2]!)} AFTER DELETE ON ${t} BEGIN DELETE FROM ${f} WHERE rowid = OLD.rowid; END`);
    rebuilt++;
  }
  return rebuilt;
}

/** Hat die Tabelle einen Suchindex mit aktueller Signatur? (Ohne Index: Rückfall auf Teilstringsuche.) */
export async function hasSearchIndex(tx: SqlTx, tm: TableModel): Promise<boolean> {
  const sig = signature(tm);
  if (!sig) return false;
  return (await tx.all("SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = ?", [`${triggerPrefix(tm.table.id)}i_${sig}`])).length > 0;
}

/**
 * Suchbegriff → FTS5-Ausdruck: jedes Wort als gequotete Phrase mit Präfix (UND).
 * `null`, wenn die Eingabe kein Wortzeichen enthält (dann Teilstringsuche).
 */
export function ftsQuery(input: string): string | null {
  const words = input
    .normalize('NFC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 16);
  if (!words.length) return null;
  return words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(' ');
}

/** Bedingung „rowid IN (Treffer)“ für die Fachtabelle. */
export function ftsCondition(tm: TableModel, match: string, params: SqlValue[]): string {
  params.push(match);
  return `rowid IN (SELECT rowid FROM ${q(ftsName(tm.table.id))} WHERE ${q(ftsName(tm.table.id))} MATCH ?)`;
}

export interface SearchHit {
  tableId: string;
  recordId: string;
  /** Primärfeld (Anzeigename). */
  title: string;
  /** Auszug; Treffer zwischen \u0002 und \u0003 (Darstellung als Text, nie als HTML). */
  snippet: string;
  rank: number;
}

export const HIT_START = '\u0002';
export const HIT_END = '\u0003';

/** App-weite Suche mit Rangfolge (bm25) und Auszug – höchstens `limit` Treffer je Tabelle. */
export async function searchApp(tx: SqlTx, model: AppModel, input: string, limit = 10): Promise<SearchHit[]> {
  const match = ftsQuery(input);
  if (!match) return [];
  const out: SearchHit[] = [];
  for (const tm of model.tables.values()) {
    if (tm.table.archived || !(await hasSearchIndex(tx, tm))) continue;
    const f = q(ftsName(tm.table.id));
    const primary = tm.fields.get(tm.table.primaryFieldId);
    const pcol = primary && primary.storage.kind === 'column' ? `t.${q(primary.storage.column)}` : 't.id';
    const rows = await tx.all<{ id: string; title: SqlValue; snip: string; rank: number }>(
      `SELECT t.id AS id, ${pcol} AS title, snippet(${f}, 0, ?, ?, '…', 12) AS snip, bm25(${f}) AS rank
         FROM ${f} JOIN ${q(tm.sqlName)} AS t ON t.rowid = ${f}.rowid
        WHERE ${f} MATCH ? AND t._deleted_at IS NULL
        ORDER BY rank LIMIT ?`,
      [HIT_START, HIT_END, match, Math.min(Math.max(limit, 1), 50)],
    );
    for (const r of rows) {
      let title = r.title === null || r.title === undefined ? '(ohne Namen)' : String(r.title);
      if (primary && r.title !== null && r.title !== undefined) {
        const v = primary.module.fromSql(r.title, primary.spec);
        if (v.ok && v.value !== null) title = primary.module.format(v.value, primary.spec, { locale: 'de-DE' });
      }
      out.push({ tableId: tm.table.id, recordId: r.id, title, snippet: r.snip, rank: r.rank });
    }
  }
  return out.sort((a, b) => a.rank - b.rank);
}

/** Tabellen mit Suchfeldern, deren Index fehlt oder veraltet ist. */
export async function missingSearchIndexes(tx: SqlTx, model: AppModel): Promise<number> {
  let n = 0;
  for (const tm of model.tables.values()) if (searchFields(tm).length && !(await hasSearchIndex(tx, tm))) n++;
  return n;
}

/** Reparatur: Suchindex aller Tabellen einer App vollständig neu aufbauen. */
export async function rebuildSearchIndexes(tx: SqlTx, model: AppModel): Promise<number> {
  for (const tm of model.tables.values()) await dropSearchIndex(tx, tm.table.id);
  return syncSearchIndexes(tx, model);
}
