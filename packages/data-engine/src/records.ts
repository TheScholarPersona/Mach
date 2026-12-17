/**
 * Datensätze schreiben und lesen (docs/architecture/03 §3, ADR-0010).
 * Jede Änderung: Fachtabelle + Systemspalten (_hlc, _field_hlc, _version) + Journal – in derselben Transaktion.
 * Diese Ebene prüft Typen und Schreibbarkeit; Pflichtfelder und Regeln prüft die Anwendungsschicht.
 */
import { forgeError } from '@forge/foundation';
import { blobsOf, type CanonicalValue, type JsonCell } from '@forge/field-types';
import type { SqlTx, SqlValue } from '@forge/ports';
import { writeJournal, type WriteContext } from './journal.ts';
import type { FieldModel, TableModel } from './model.ts';
import { q, tableName } from './sql.ts';
import { fail } from './write.ts';

export type FieldValues = Readonly<Record<string, CanonicalValue | null>>;

export interface RecordData {
  id: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  hlc: string;
  values: Record<string, CanonicalValue | null>;
  /** Werte, die sich nicht lesen ließen (z. B. von fremden Werkzeugen beschädigt). */
  issues?: { fieldId: string; message: string }[];
  /** Formelfelder, deren Berechnung einen Fehlerwert ergab (#DIV/0!, #TYP! …); der Wert ist dann leer. */
  formulaErrors?: Record<string, { code: string; message: string }>;
}

const SYSTEM_SELECT = 'id, _created_at, _updated_at, _deleted_at, _version, _hlc';

/** Gelesene Felder: Spalten-, System- und n:m-Felder (ADR-0057). */
export function readableFields(tm: TableModel): FieldModel[] {
  return tm.ordered.filter((m) => m.storage.kind === 'column' || m.storage.kind === 'system' || m.storage.kind === 'link');
}

/** Spaltenname im Ergebnis: echte Spalte oder Alias der n:m-Unterabfrage. */
export const resultColumn = (m: FieldModel): string => (m.storage.kind === 'link' ? `l_${m.field.id}` : (m.storage as { column: string }).column);

/**
 * n:m-Wert als JSON-Liste der IDs (sortiert; NULL, wenn leer). Verknüpfungen auf Einträge im Papierkorb zählen nicht –
 * nach dem Wiederherstellen sind sie wieder da. Korreliert über die Tabelle der Abfrage (`FROM <Tabelle>` ohne Alias).
 */
export function linkValueExpr(tm: TableModel, m: FieldModel): string {
  const s = m.storage as { kind: 'link'; linkTable: string; relation: { to: { tableId: string } } };
  return `NULLIF((SELECT json_group_array(right_id) FROM (SELECT l.right_id FROM ${q(s.linkTable)} l JOIN ${q(tableName(s.relation.to.tableId))} t ON t.id = l.right_id AND t._deleted_at IS NULL WHERE l.left_id = ${q(tm.sqlName)}.id AND l._deleted_at IS NULL ORDER BY l.right_id)), '[]')`;
}

export function selectList(tm: TableModel): string {
  const cols = readableFields(tm)
    .filter((m) => m.storage.kind === 'column' || m.storage.kind === 'link')
    .map((m) => (m.storage.kind === 'link' ? `${linkValueExpr(tm, m)} AS ${q(resultColumn(m))}` : q((m.storage as { column: string }).column)));
  return [SYSTEM_SELECT, ...cols].join(', ');
}

/** n:m-Zuordnungen eines Eintrags auf genau `ids` setzen: fehlende als gelöscht markieren, neue anlegen oder wiederbeleben. */
export async function writeLinks(tx: SqlTx, m: FieldModel, leftId: string, ids: readonly string[], now: string, hlc: string): Promise<void> {
  const l = q((m.storage as { linkTable: string }).linkTable);
  await tx.run(`UPDATE ${l} SET _deleted_at = ?, _hlc = ? WHERE left_id = ? AND _deleted_at IS NULL${ids.length ? ` AND right_id NOT IN (${ids.map(() => '?').join(', ')})` : ''}`, [now, hlc, leftId, ...ids]);
  for (const [i, id] of ids.entries()) {
    await tx.run(
      `INSERT INTO ${l} (left_id, right_id, position, _created_at, _deleted_at, _hlc) VALUES (?, ?, ?, ?, NULL, ?)
       ON CONFLICT(left_id, right_id) DO UPDATE SET position = excluded.position, _deleted_at = NULL, _hlc = CASE WHEN ${l}._deleted_at IS NULL AND ${l}.position IS excluded.position THEN ${l}._hlc ELSE excluded._hlc END`,
      [leftId, id, i, now, hlc],
    );
  }
}
export const linkIds = (sql: SqlValue): string[] => (sql === null ? [] : (JSON.parse(String(sql)) as string[]));

export function rowToRecord(tm: TableModel, row: Record<string, SqlValue>): RecordData {
  const values: Record<string, CanonicalValue | null> = {};
  const issues: { fieldId: string; message: string }[] = [];
  for (const m of readableFields(tm)) {
    const raw = row[resultColumn(m)];
    const r = m.module.fromSql(raw, m.spec);
    if (r.ok) values[m.field.id] = r.value;
    else {
      values[m.field.id] = null;
      issues.push({ fieldId: m.field.id, message: r.error.message });
    }
  }
  return {
    id: String(row.id),
    version: Number(row._version),
    createdAt: String(row._created_at),
    updatedAt: String(row._updated_at),
    deletedAt: (row._deleted_at as string | null) ?? null,
    hlc: String(row._hlc),
    values,
    ...(issues.length ? { issues } : {}),
  };
}

async function loadRow(tx: SqlTx, tm: TableModel, id: string): Promise<RecordData | null> {
  const [row] = await tx.all<Record<string, SqlValue>>(`SELECT ${selectList(tm)} FROM ${q(tm.sqlName)} WHERE id = ?`, [id]);
  return row ? rowToRecord(tm, row) : null;
}

export async function getRecord(tx: SqlTx, tm: TableModel, id: string, opts: { includeDeleted?: boolean } = {}): Promise<RecordData | null> {
  const r = await loadRow(tx, tm, id);
  return r && (opts.includeDeleted || r.deletedAt === null) ? r : null;
}

/** Prüft, dass alle Werte zu schreibbaren Feldern gehören, und wandelt sie in SQL-Werte. */
function prepare(tm: TableModel, values: FieldValues): { m: FieldModel; sql: SqlValue; json: JsonCell }[] {
  const out: { m: FieldModel; sql: SqlValue; json: JsonCell }[] = [];
  for (const [fieldId, value] of Object.entries(values)) {
    const m = tm.fields.get(fieldId);
    if (!m) fail(forgeError('record.field_unknown', `Feld ${fieldId} gehört nicht zur Tabelle „${tm.table.name}“`, { details: { fieldId } }));
    if (!m!.writable) fail(forgeError('record.field_readonly', `Feld „${m!.field.label}“ ist nicht schreibbar`, { details: { fieldId } }));
    let sql: SqlValue;
    try {
      sql = m!.module.toSql(value, m!.spec);
    } catch {
      return fail(forgeError('record.value_type', `Ungültiger Wert für „${m!.field.label}“`, { details: { fieldId } }));
    }
    const back = m!.module.fromSql(sql, m!.spec);
    if (!back.ok) fail(forgeError('record.value_type', `Ungültiger Wert für „${m!.field.label}“: ${back.error.message}`, { details: { fieldId } }));
    out.push({ m: m!, sql, json: m!.module.toJson(value, m!.spec) });
  }
  return out;
}

const sameSql = (a: SqlValue, b: SqlValue) => (typeof a === 'bigint' || typeof b === 'bigint' ? a !== null && b !== null && BigInt(a as never) === BigInt(b as never) : a === b);

/** Verknüpfte Datensätze müssen existieren und dürfen nicht im Papierkorb liegen (der Fremdschlüssel prüft nur die Existenz). */
async function checkReferences(tx: SqlTx, cells: { m: FieldModel; sql: SqlValue }[]): Promise<void> {
  for (const c of cells) {
    if (c.m.field.type !== 'reference' || c.sql === null || !c.m.relation) continue;
    if (c.m.storage.kind === 'link') {
      const ids = linkIds(c.sql);
      const found = await tx.all<{ id: string }>(`SELECT id FROM ${q(tableName(c.m.relation.to.tableId))} WHERE id IN (${ids.map(() => '?').join(', ')}) AND _deleted_at IS NULL`, ids);
      if (found.length < ids.length) fail(forgeError('record.reference_missing', `„${c.m.field.label}“: ein verknüpfter Datensatz existiert nicht oder liegt im Papierkorb`, { details: { fieldId: c.m.field.id } }));
      continue;
    }
    const [r] = await tx.all<{ n: number }>(`SELECT count(*) AS n FROM ${q(tableName(c.m.relation.to.tableId))} WHERE id = ? AND _deleted_at IS NULL`, [c.sql]);
    if (!Number(r?.n)) fail(forgeError('record.reference_missing', `„${c.m.field.label}“: verknüpfter Datensatz existiert nicht oder liegt im Papierkorb`, { details: { fieldId: c.m.field.id } }));
  }
  // Datei-/Bildfelder: jeder Verweis muss auf eine registrierte Datei zeigen (Stufe F1, ADR-0027)
  for (const c of cells) {
    if ((c.m.field.type !== 'file' && c.m.field.type !== 'image') || c.sql === null) continue;
    const shas = blobsOf(JSON.parse(String(c.sql)));
    if (!shas.length) continue;
    const found = await tx.all<{ sha256: string }>(`SELECT sha256 FROM _forge_blob WHERE sha256 IN (${shas.map(() => '?').join(', ')})`, shas);
    if (found.length < new Set(shas).size) fail(forgeError('record.blob_missing', `„${c.m.field.label}“: Datei fehlt im Speicher – bitte erneut hochladen`, { details: { fieldId: c.m.field.id } }));
  }
}

/** `reload: false` (Massenimport): den Eintrag nicht noch einmal lesen, sondern aus den geschriebenen Werten zurückgeben. */
export async function createRecord(tx: SqlTx, ctx: WriteContext, tm: TableModel, values: FieldValues, opts: { id?: string; reload?: boolean } = {}): Promise<RecordData> {
  const cells = prepare(tm, values);
  await checkReferences(tx, cells);
  const id = opts.id ?? ctx.ws.uuid.next();
  const now = ctx.ws.nowIso();
  const hlc = ctx.ws.hlc.now();
  const fieldHlc = Object.fromEntries(cells.map((c) => [c.m.field.id, hlc]));
  const colCells = cells.filter((c) => c.m.storage.kind === 'column');
  const cols = ['id', '_created_at', '_updated_at', '_created_by', '_updated_by', '_hlc', '_field_hlc', ...colCells.map((c) => q((c.m.storage as { column: string }).column))];
  const params: SqlValue[] = [id, now, now, ctx.actor, ctx.actor, hlc, JSON.stringify(fieldHlc), ...colCells.map((c) => c.sql)];
  await tx.run(`INSERT INTO ${q(tm.sqlName)} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, params);
  for (const c of cells) if (c.m.storage.kind === 'link') await writeLinks(tx, c.m, id, linkIds(c.sql), now, hlc);
  await writeJournal(tx, ctx, { appId: tm.appId, kind: 'record.insert', tableId: tm.table.id, recordId: id, payload: { values: Object.fromEntries(cells.map((c) => [c.m.field.id, c.json])) } }, hlc);
  if (opts.reload === false) return { id, version: 1, createdAt: now, updatedAt: now, deletedAt: null, hlc, values: { ...values } };
  return (await loadRow(tx, tm, id))!;
}

export async function updateRecord(tx: SqlTx, ctx: WriteContext, tm: TableModel, id: string, patch: FieldValues, expectedVersion: number): Promise<RecordData> {
  const cells = prepare(tm, patch);
  const current = await loadRow(tx, tm, id);
  if (!current || current.deletedAt !== null) return fail(forgeError('record.not_found', 'Datensatz existiert nicht oder ist gelöscht', { details: { id } }));
  if (current.version !== expectedVersion) {
    return fail(forgeError('record.version_conflict', 'Der Datensatz wurde zwischenzeitlich geändert', { details: { id, expected: expectedVersion, actual: current.version } }));
  }
  const changed = cells.filter((c) => !sameSql(c.sql, c.m.module.toSql(current.values[c.m.field.id] ?? null, c.m.spec)));
  if (!changed.length) return current;
  await checkReferences(tx, changed);

  const hlc = ctx.ws.hlc.now();
  const colChanged = changed.filter((c) => c.m.storage.kind === 'column');
  const sets = colChanged.map((c) => `${q((c.m.storage as { column: string }).column)} = ?, `);
  const fieldHlc = Object.fromEntries(changed.map((c) => [c.m.field.id, hlc]));
  const now = ctx.ws.nowIso();
  const res = await tx.run(
    `UPDATE ${q(tm.sqlName)} SET ${sets.join('')}_updated_at = ?, _updated_by = ?, _hlc = ?, _version = _version + 1, _field_hlc = json_patch(_field_hlc, ?) WHERE id = ? AND _version = ?`,
    [...colChanged.map((c) => c.sql), now, ctx.actor, hlc, JSON.stringify(fieldHlc), id, expectedVersion],
  );
  if (res.changes !== 1) fail(forgeError('record.version_conflict', 'Der Datensatz wurde zwischenzeitlich geändert', { details: { id } }));
  for (const c of changed) if (c.m.storage.kind === 'link') await writeLinks(tx, c.m, id, linkIds(c.sql), now, hlc);
  const before = Object.fromEntries(changed.map((c) => [c.m.field.id, c.m.module.toJson(current.values[c.m.field.id] ?? null, c.m.spec)]));
  await writeJournal(tx, ctx, { appId: tm.appId, kind: 'record.update', tableId: tm.table.id, recordId: id, payload: { values: Object.fromEntries(changed.map((c) => [c.m.field.id, c.json])), before } }, hlc);
  return (await loadRow(tx, tm, id))!;
}

/** Löschen = Papierkorb (Tombstone). Wiederherstellbar. */
export async function deleteRecord(tx: SqlTx, ctx: WriteContext, tm: TableModel, id: string): Promise<RecordData> {
  const hlc = ctx.ws.hlc.now();
  const now = ctx.ws.nowIso();
  const res = await tx.run(`UPDATE ${q(tm.sqlName)} SET _deleted_at = ?, _updated_at = ?, _updated_by = ?, _hlc = ?, _field_hlc = json_set(_field_hlc, '$._del', ?), _version = _version + 1 WHERE id = ? AND _deleted_at IS NULL`, [now, now, ctx.actor, hlc, hlc, id]);
  if (res.changes !== 1) fail(forgeError('record.not_found', 'Datensatz existiert nicht oder ist bereits gelöscht', { details: { id } }));
  await writeJournal(tx, ctx, { appId: tm.appId, kind: 'record.delete', tableId: tm.table.id, recordId: id, payload: {} }, hlc);
  return (await loadRow(tx, tm, id))!;
}

export async function restoreRecord(tx: SqlTx, ctx: WriteContext, tm: TableModel, id: string): Promise<RecordData> {
  const hlc = ctx.ws.hlc.now();
  const now = ctx.ws.nowIso();
  const res = await tx.run(
    `UPDATE ${q(tm.sqlName)} SET _deleted_at = NULL, _updated_at = ?, _updated_by = ?, _hlc = ?, _field_hlc = json_set(_field_hlc, '$._del', ?), _version = _version + 1 WHERE id = ? AND _deleted_at IS NOT NULL AND json_extract(_field_hlc, '$._purged') IS NULL`,
    [now, ctx.actor, hlc, hlc, id],
  );
  if (res.changes !== 1) fail(forgeError('record.not_in_trash', 'Datensatz ist nicht im Papierkorb oder wurde endgültig gelöscht', { details: { id } }));
  await writeJournal(tx, ctx, { appId: tm.appId, kind: 'record.restore', tableId: tm.table.id, recordId: id, payload: {} }, hlc);
  return (await loadRow(tx, tm, id))!;
}

/**
 * Endgültig löschen (nur aus dem Papierkorb): Fachwerte werden entfernt, die Zeile bleibt als Tombstone
 * (für Synchronisation). Auch die Werte im Journal dieses Datensatzes werden entfernt (Datenschutz, Löschpflicht).
 */
export async function purgeRecord(tx: SqlTx, ctx: WriteContext, tm: TableModel, id: string): Promise<void> {
  const cols = tm.ordered.filter((m) => m.storage.kind === 'column').map((m) => `${q((m.storage as { column: string }).column)} = NULL`);
  const hlc = ctx.ws.hlc.now();
  const res = await tx.run(
    `UPDATE ${q(tm.sqlName)} SET ${[...cols, `_field_hlc = json_object('_purged', ?)`, '_hlc = ?', '_version = _version + 1'].join(', ')} WHERE id = ? AND _deleted_at IS NOT NULL`,
    [hlc, hlc, id],
  );
  if (res.changes !== 1) fail(forgeError('record.not_in_trash', 'Nur Datensätze im Papierkorb können endgültig gelöscht werden', { details: { id } }));
  // n:m-Zuordnungen des Eintrags entfernen (Datenschutz); Verweise anderer Einträge auf ihn zählen ohnehin nicht mehr
  for (const m of tm.ordered) if (m.storage.kind === 'link') await tx.run(`UPDATE ${q(m.storage.linkTable)} SET _deleted_at = ?, _hlc = ? WHERE left_id = ? AND _deleted_at IS NULL`, [ctx.ws.nowIso(), hlc, id]);
  await tx.run(`UPDATE _forge_journal SET payload = '{"purged":true}' WHERE table_id = ? AND record_id = ?`, [tm.table.id, id]);
  await writeJournal(tx, ctx, { appId: tm.appId, kind: 'record.purge', tableId: tm.table.id, recordId: id, payload: {} }, hlc);
}
