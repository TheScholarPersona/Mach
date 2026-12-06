import { canonicalHash } from '@forge/foundation';
import { CSV_SEED, RELATION_CHANGES, type AppDefinition, type CsvSeed, type RelationChange, type RelationDef } from '@forge/definition';
import type { SqlTx } from '@forge/ports';
import { columnName, linkTableName, q, tableName } from '../sql.ts';
import { columnDefinition, linkTableStatementsFor } from '../ddl.ts';
import type { AppModel } from '../model.ts';
import { createRecord } from '../records.ts';
import type { WriteContext } from '../journal.ts';
import type { MigrationStep, PlanIssue } from './plan.ts';

export function changes(def: AppDefinition): RelationChange[] {
  return Array.isArray(def[RELATION_CHANGES]) ? (def[RELATION_CHANGES] as RelationChange[]) : [];
}
async function pairs(tx: SqlTx, rel: RelationDef) {
  const col = q(columnName(rel.from.fieldId));
  const sql =
    rel.kind === 'many_to_many'
      ? `SELECT left_id AS source, right_id AS target FROM ${q(linkTableName(rel.id))} ORDER BY left_id, right_id`
      : `SELECT id AS source, ${col} AS target FROM ${q(tableName(rel.from.tableId))} WHERE ${col} IS NOT NULL ORDER BY id`;
  return tx.all<{ source: string; target: string }>(sql);
}
export async function relationUsage(tx: SqlTx, rel: RelationDef) {
  const rows = await pairs(tx, rel);
  return {
    count: rows.length,
    fingerprint: canonicalHash(rows.map((r) => [r.source, r.target])),
    targets: [...new Set(rows.map((r) => r.target))],
  };
}

export async function studioDataPlan(tx: SqlTx, from: AppModel, to: AppDefinition, steps: MigrationStep[], errors: PlanIssue[]) {
  const issue = (message: string) => errors.push({ code: 'migration.studio_data', message });
  if (to[RELATION_CHANGES] !== undefined && !Array.isArray(to[RELATION_CHANGES])) issue('Ungültiger Beziehungsentwurf.');
  const seen = new Set<string>();
  for (const change of changes(to)) {
    const old = from.relations.get(change?.relationId);
    const next = to.relations?.find((r) => r.id === old?.id);
    if (!old || seen.has(old.id) || !change.mapping || typeof change.mapping !== 'object' || Array.isArray(change.mapping)) {
      issue('Ungültige oder doppelte Beziehungsänderung.');
      continue;
    }
    seen.add(old.id);
    const owner = to.tables.find((t) => t.id === old.from.tableId)?.fields.find((f) => f.id === old.from.fieldId);
    if (
      change.target === null
        ? !!next || !!owner
        : !next ||
          !owner ||
          next.kind !== old.kind ||
          next.from.tableId !== old.from.tableId ||
          next.from.fieldId !== old.from.fieldId ||
          next.to.tableId !== change.target ||
          change.target === old.to.tableId ||
          !to.tables.some((t) => t.id === change.target && !t.archived)
    ) {
      issue('Der Entwurf stimmt nicht mit dem geprüften Beziehungsende überein.');
      continue;
    }
    if (old.to.inverseFieldId && to.tables.some((t) => t.fields.some((f) => f.id === old.to.inverseFieldId))) {
      issue('Das bisherige Rückwärtsfeld ist noch in Verwendung.');
      continue;
    }
    const usage = await relationUsage(tx, old);
    if (usage.fingerprint !== change.fingerprint) {
      issue('Die Zuordnungen haben sich seit der Vorschau geändert. Bitte den Beziehungsentwurf neu erstellen.');
      continue;
    }
    if (next) {
      const ids = new Set(
        from.tables.has(next.to.tableId)
          ? (await tx.all<{ id: string }>(`SELECT id FROM ${q(tableName(next.to.tableId))} WHERE _deleted_at IS NULL`)).map((r) => r.id)
          : [],
      );
      if (
        usage.targets.some((id) => !Object.hasOwn(change.mapping, id) || !ids.has(change.mapping[id]!)) ||
        Object.keys(change.mapping).length !== usage.targets.length
      ) {
        issue('Für jedes belegte alte Ziel ist genau eine ausdrückliche Zuordnung zu einem vorhandenen aktiven neuen Ziel erforderlich.');
        continue;
      }
    }
    if (next && old.kind === 'many_to_many') {
      const links = await pairs(tx, old);
      const unique = new Set(links.map((r) => JSON.stringify([r.source, change.mapping[r.target]])));
      if (unique.size !== links.length) {
        issue('Die Zuordnung würde mehrere Verknüpfungen derselben Quelle zusammenführen. Bitte unterschiedliche Ziele wählen.');
        continue;
      }
    }
    if (next && old.kind === 'one_to_one' && new Set(Object.values(change.mapping)).size !== usage.targets.length) {
      issue('Für diese 1:1-Beziehung muss jedes alte Ziel ein eigenes neues Ziel erhalten.');
      continue;
    }
    const table = from.tables.get(old.from.tableId)!;
    const name = table.table.name + ' · ' + table.fields.get(old.from.fieldId)!.field.label;
    steps.push({
      op: 'relation_edit',
      id: 'relation_edit:' + old.id,
      relationId: old.id,
      severity: 'lossy',
      description:
        name +
        ' → ' +
        from.tables.get(old.to.tableId)!.table.name +
        ': ' +
        usage.count +
        ' Zuordnungen ' +
        (next ? 'auf „' + to.tables.find((t) => t.id === next.to.tableId)!.name + '“ umstellen.' : 'lösen.') +
        ' Bisheriger Stand im Schnappschuss.',
    });
  }
  for (const table of to.tables) {
    if (table[CSV_SEED] === undefined) continue;
    const seed = table[CSV_SEED] as CsvSeed;
    if (
      from.tables.has(table.id) ||
      !seed ||
      !Array.isArray(seed.fields) ||
      !Array.isArray(seed.rows) ||
      seed.fields.length !== table.fields.length ||
      new Set(seed.fields).size !== seed.fields.length ||
      !table.fields.every(
        (f) => seed.fields.includes(f.id) && f.type === 'text' && !f.archived && !f.required && !f.validation && f.default === undefined,
      ) ||
      !seed.rows.every((row) => Array.isArray(row) && row.length === seed.fields.length && row.every((v) => typeof v === 'string'))
    ) {
      issue('CSV-Daten passen nicht zu einer neuen Tabelle mit unveränderten Textspalten.');
      continue;
    }
    steps.push({
      op: 'csv_seed',
      tableId: table.id,
      id: 'csv_seed:' + table.id,
      severity: 'safe',
      description: seed.rows.length + ' CSV-Zeilen in „' + table.name + '“ mit neuen internen IDs anlegen.',
    });
  }
}

export async function applyRelationEdit(
  tx: SqlTx,
  ctx: WriteContext,
  old: RelationDef,
  next: AppModel,
  change: RelationChange,
  dropIndexes: (tx: SqlTx, table: string, column: string) => Promise<void>,
) {
  const rel = next.relations.get(old.id);
  if (old.kind === 'many_to_many') {
    const table = q(linkTableName(old.id));
    const rows = rel
      ? await tx.all<{
          left_id: string;
          right_id: string;
          position: number | null;
          _created_at: string;
          _deleted_at: string | null;
          _hlc: string;
        }>(`SELECT * FROM ${table}`)
      : [];
    await tx.run(`DROP TABLE ${table}`);
    if (rel) {
      for (const stmt of linkTableStatementsFor(rel)) await tx.run(stmt);
      for (const r of rows)
        await tx.run(`INSERT INTO ${table}(left_id,right_id,position,_created_at,_deleted_at,_hlc) VALUES (?,?,?,?,?,?)`, [
          r.left_id,
          change.mapping[r.right_id]!,
          r.position,
          r._created_at,
          r._deleted_at,
          ctx.ws.hlc.now(),
        ]);
    }
    return;
  }
  const source = tableName(old.from.tableId),
    column = columnName(old.from.fieldId);
  const rows = await pairs(tx, old);
  await dropIndexes(tx, source, column);
  await tx.run(`ALTER TABLE ${q(source)} DROP COLUMN ${q(column)}`);
  if (rel) {
    const field = next.tables.get(old.from.tableId)!.fields.get(old.from.fieldId)!;
    await tx.run(`ALTER TABLE ${q(source)} ADD COLUMN ${q(column)} ${columnDefinition(field, next)}`);
  }
  for (const r of rows) {
    const hlc = ctx.ws.hlc.now();
    const assign = rel ? q(column) + ' = ?, ' : '';
    await tx.run(
      `UPDATE ${q(source)} SET ${assign}_version=_version+1, _updated_at=?, _updated_by=?, _hlc=?, _field_hlc=json_set(_field_hlc,?,?) WHERE id=?`,
      [...(rel ? [change.mapping[r.target]!] : []), ctx.ws.nowIso(), ctx.actor, hlc, '$.' + old.from.fieldId, hlc, r.source],
    );
  }
}
export async function seedCsv(tx: SqlTx, ctx: WriteContext, model: AppModel, draft: AppDefinition) {
  for (const table of draft.tables) {
    const seed = table[CSV_SEED] as CsvSeed | undefined;
    if (!seed) continue;
    for (const row of seed.rows)
      await createRecord(tx, ctx, model.tables.get(table.id)!, Object.fromEntries(seed.fields.map((id, i) => [id, row[i]!])), { reload: false });
  }
}
