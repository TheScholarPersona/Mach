/**
 * Ausführung eines Migrationsplans (docs/architecture/08 §3.1–3.3):
 * Schnappschuss → EINE Transaktion: Plan neu berechnen und gegen Bestätigungen prüfen → Views entfernen →
 * Tabellen/Spalten/Umwandlungen/Löschungen → Indizes abgleichen → Views neu → Revision, Protokoll, Journal.
 * Schlägt irgendetwas fehl, bleibt der alte Stand vollständig erhalten.
 *
 * Umwandlungen werden NICHT pro Datensatz ins Journal geschrieben: Sie sind deterministisch aus Plan und
 * Ausgangsdaten ableitbar; andere Geräte wenden später denselben Plan an (docs/architecture/06 §3.3).
 */
import { forgeError, type Result } from '@forge/foundation';
import { CSV_SEED, RELATION_CHANGES, definitionHash, canonicalDefinition, loadDefinition, type AppDefinition } from '@forge/definition';
import type { SqlTx, SqlValue } from '@forge/ports';
import { convertValue } from '@forge/field-types';
import { columnDefinition, createTableStatements, indexStatements, linkTableStatementsFor, listAppViewsQuery } from '../ddl.ts';
import { writeJournal, type RemoteOrigin } from '../journal.ts';
import { buildAppModel, type AppModel, type FieldModel, type TableModel } from '../model.ts';
import { loadActiveApp, rebuildViews, type RevisionSource } from '../publish.ts';
import { dropSearchIndex, dropSearchTriggers, syncSearchIndexes } from '../search.ts';
import { q, shadowColumnName } from '../sql.ts';
import { fail, inWriteTransaction } from '../write.ts';
import type { Workspace } from '../workspace.ts';
import { changes, applyRelationEdit, seedCsv } from './studio-data.ts';
import { computePlan, type MigrationPlan } from './plan.ts';

export interface PlanResult {
  plan: MigrationPlan;
  draft: AppDefinition;
}

/** Vorschau: validiert den Entwurf und berechnet den Plan (nur lesend). */
export async function planMigration(ws: Workspace, appId: string, draftInput: unknown): Promise<Result<PlanResult>> {
  const loaded = loadDefinition(draftInput);
  if (!loaded.valid || !loaded.definition) {
    const first = loaded.issues.find((i) => i.severity === 'error');
    return { ok: false, error: forgeError('migration.invalid_draft', `Entwurf ungültig: ${first?.message ?? 'unbekannt'}`, { path: first?.path, details: { issues: loaded.issues } }) };
  }
  const from = await loadActiveApp(ws, appId);
  if (!from.ok) return from;
  const draft = loaded.definition;
  const plan = await ws.storage.transaction((tx) => computePlan(tx, from.value, draft), 'read');
  return { ok: true, value: { plan, draft } };
}

export interface ApplyOptions {
  actor: string;
  /** IDs der bestätigten verlustbehafteten/destruktiven Schritte. */
  confirmedSteps: readonly string[];
  /** Hash des Entwurfs aus der Vorschau – schützt davor, einen anderen Entwurf zu veröffentlichen als den geprüften. */
  expectedDefinitionHash: string;
  source?: RevisionSource;
  /** Schnappschuss vor der Migration ablegen; Rückgabe = Verweis (wird im Protokoll vermerkt). */
  storeSnapshot?: (bytes: Uint8Array, plan: MigrationPlan) => Promise<string | undefined>;
  /** Läuft innerhalb DERSELBEN Transaktion nach der Migration (z. B. Entwurf entfernen). */
  afterApply?: (tx: SqlTx) => Promise<void>;
  /** Übernahme einer Revision von einem anderen Gerät (Synchronisation, ADR-0082): Journal behält op_id/HLC/Gerät. */
  remote?: RemoteOrigin;
  txId?: string;
}

export interface AppliedMigration {
  model: AppModel;
  plan: MigrationPlan;
  migrationId: string;
}

export async function applyMigration(ws: Workspace, appId: string, draftInput: unknown, opts: ApplyOptions): Promise<Result<AppliedMigration>> {
  const preview = await planMigration(ws, appId, draftInput);
  if (!preview.ok) return preview;
  const { draft } = preview.value;
  if (preview.value.plan.definitionHash !== opts.expectedDefinitionHash) {
    return { ok: false, error: forgeError('migration.draft_changed', 'Der Entwurf weicht von der geprüften Vorschau ab – bitte erneut prüfen') };
  }
  if (preview.value.plan.errors.length) return { ok: false, error: forgeError('migration.blocked', preview.value.plan.errors[0]!.message, { details: { errors: preview.value.plan.errors } }) };

  const snapshot = await ws.storage.snapshot();
  const snapshotRef = (await opts.storeSnapshot?.(snapshot, preview.value.plan)) ?? null;
  if (changes(draft).length && !snapshotRef) return {ok:false,error:forgeError('migration.snapshot_required','Die Beziehung erfordert einen gespeicherten Schnappschuss.')};
  const published = structuredClone(draft);
  delete published[RELATION_CHANGES];
  for (const t of published.tables) delete t[CSV_SEED];
  const toModel = buildAppModel(published);
  const migrationId = ws.uuid.next();

  return inWriteTransaction(ws, opts.actor, async (tx, ctx) => {
    // Aktiven Stand innerhalb der Transaktion neu laden und Plan gegen die AKTUELLEN Daten neu berechnen.
    const [active] = await tx.all<{ active_revision: number; definition: string; key: string }>(
      'SELECT a.active_revision, a.key, r.definition FROM _forge_app a JOIN _forge_app_revision r ON r.app_id = a.id AND r.revision = a.active_revision WHERE a.id = ?',
      [appId],
    );
    if (!active) return fail(forgeError('app.not_found', `App ${appId} nicht gefunden`));
    const from = buildAppModel(loadDefinition(active.definition).definition!);
    const plan = await computePlan(tx, from, draft);
    if (plan.fromRevision !== preview.value.plan.fromRevision) fail(forgeError('migration.concurrent', 'Die App wurde zwischenzeitlich verändert – bitte erneut prüfen'));
    if (plan.errors.length) fail(forgeError('migration.blocked', plan.errors[0]!.message, { details: { errors: plan.errors } }));
    const confirmed = new Set(opts.confirmedSteps);
    const missing = plan.steps.filter((s) => s.severity !== 'safe' && !confirmed.has(s.id));
    if (missing.length) {
      fail(forgeError('migration.unconfirmed', `Nicht bestätigt: ${missing.map((s) => s.description).join('; ')}`, { details: { steps: missing.map((s) => s.id) } }));
    }

    // 0. Such-Trigger entfernen – sie verweisen auf Spalten und blockieren DROP COLUMN (ADR-0025).
    for (const id of from.tables.keys()) await dropSearchTriggers(tx, id);
    // 1. Views entfernen (alter und ggf. neuer App-Key) – Views blockieren DROP COLUMN/DROP TABLE.
    for (const key of new Set([active.key, draft.app.key])) {
      const lv = listAppViewsQuery(key);
      for (const v of await tx.all<{ name: string }>(lv.sql, lv.params)) await tx.run(`DROP VIEW ${q(v.name)}`);
    }

    // 2. Struktur in fester Reihenfolge.
    for (const s of plan.steps) if (s.op === 'create_table') for (const stmt of createTableStatements(toModel.tables.get(s.tableId)!, toModel)) await tx.run(stmt);
    for (const s of plan.steps) if (s.op === 'create_link_table') for (const stmt of linkTableStatementsFor(toModel.relations.get(s.relationId)!)) await tx.run(stmt);
    for (const s of plan.steps) {
      if (s.op !== 'add_field') continue;
      const tm = toModel.tables.get(s.tableId)!;
      const m = tm.fields.get(s.fieldId)!;
      await tx.run(`ALTER TABLE ${q(tm.sqlName)} ADD COLUMN ${q((m.storage as { column: string }).column)} ${columnDefinition(m, toModel)}`);
    }
    for (const s of plan.steps) {
      if (s.op !== 'change_type') continue;
      await convertColumn(tx, from.tables.get(s.tableId)!, toModel.tables.get(s.tableId)!, s.fieldId, plan.fromRevision);
    }
    for (const s of plan.steps) {
      if (s.op !== 'purge_field') continue;
      const tm = from.tables.get(s.tableId)!;
      const m = tm.fields.get(s.fieldId)!;
      if (m.storage.kind !== 'column') continue;
      await dropIndexesOnColumn(tx, tm.sqlName, m.storage.column);
      for (const c of await columnsOf(tx, tm.sqlName)) if (c.startsWith(`${m.storage.column}__r`)) await tx.run(`ALTER TABLE ${q(tm.sqlName)} DROP COLUMN ${q(c)}`);
      await tx.run(`ALTER TABLE ${q(tm.sqlName)} DROP COLUMN ${q(m.storage.column)}`);
    }
    for (const change of changes(draft)) await applyRelationEdit(tx,ctx,from.relations.get(change.relationId)!,toModel,change,dropIndexesOnColumn);
    for (const s of plan.steps) if (s.op === 'purge_table') {
      await dropSearchIndex(tx, s.tableId);
      await tx.run(`DROP TABLE ${q(from.tables.get(s.tableId)!.sqlName)}`);
    }

    // 3. Indizes deklarativ abgleichen (Soll aus der Definition, Ist aus sqlite_schema).
    for (const tm of toModel.tables.values()) await syncIndexes(tx, tm);

    // 4. Views, Revision, Protokoll, Journal.
    await rebuildViews(tx, toModel);
    await syncSearchIndexes(tx, toModel);
    await seedCsv(tx,ctx,toModel,draft);
    const now = ws.nowIso();
    await tx.run("UPDATE _forge_app_revision SET status = 'superseded' WHERE app_id = ? AND status = 'published'", [appId]);
    await tx.run(
      'INSERT INTO _forge_app_revision (app_id, revision, format_version, status, definition, sha256, parent_revision, created_at, created_by, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [appId, draft.app.revision, draft.formatVersion, 'published', canonicalDefinition(published), definitionHash(published), plan.fromRevision, now, opts.actor, opts.source ?? 'studio'],
    );
    await tx.run('UPDATE _forge_app SET active_revision = ?, key = ?, updated_at = ? WHERE id = ?', [draft.app.revision, draft.app.key, now, appId]);
    const hlc = ws.hlc.now();
    await tx.run(
      'INSERT INTO _forge_schema_migration (id, app_id, from_revision, to_revision, plan, confirmed_steps, snapshot_ref, applied_at, hlc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [migrationId, appId, plan.fromRevision, plan.toRevision, JSON.stringify(plan), JSON.stringify([...confirmed]), snapshotRef, now, hlc],
    );
    await writeJournal(tx, ctx, { kind: 'definition.publish', appId, payload: { revision: draft.app.revision, parentRevision: plan.fromRevision, sha256: definitionHash(published), migrationId } }, hlc);
    await opts.afterApply?.(tx);
    return { model: toModel, plan, migrationId };
  }, undefined, { ...(opts.remote ? { remote: opts.remote } : {}), ...(opts.txId ? { txId: opts.txId } : {}) });
}

async function columnsOf(tx: SqlTx, table: string): Promise<string[]> {
  return (await tx.all<{ name: string }>('SELECT name FROM pragma_table_info(?)', [table])).map((r) => r.name);
}

async function dropIndexesOnColumn(tx: SqlTx, table: string, column: string): Promise<void> {
  const idx = await tx.all<{ name: string }>(
    "SELECT DISTINCT il.name FROM pragma_index_list(?) AS il, pragma_index_info(il.name) AS ii WHERE ii.name = ? AND il.origin = 'c'",
    [table, column],
  );
  for (const i of idx) await tx.run(`DROP INDEX ${q(i.name)}`);
}

/**
 * Typänderung ohne Tabellen-Neuaufbau: alte Spalte → Schattenspalte (Originalwerte), neue Spalte anlegen,
 * Werte umgewandelt kopieren. Gab es keine Verluste, wird die Schattenspalte wieder entfernt.
 */
async function convertColumn(tx: SqlTx, fromTm: TableModel, toTm: TableModel, fieldId: string, fromRevision: number): Promise<void> {
  const om = fromTm.fields.get(fieldId)! as FieldModel & { storage: { column: string } };
  const nm = toTm.fields.get(fieldId)! as FieldModel & { storage: { column: string } };
  const table = q(fromTm.sqlName);
  const shadow = shadowColumnName(fieldId, fromRevision);
  await dropIndexesOnColumn(tx, fromTm.sqlName, om.storage.column);
  await tx.run(`ALTER TABLE ${table} RENAME COLUMN ${q(om.storage.column)} TO ${q(shadow)}`);
  await tx.run(`ALTER TABLE ${table} ADD COLUMN ${q(nm.storage.column)} ${columnDefinition(nm, buildAppModelFor(toTm))}`);
  // Zeilen über das Ausgangsmodell lesen – dessen Spalte heißt jetzt wie die Schattenspalte.
  const rows = await tx.all<Record<string, SqlValue>>(`SELECT id, ${q(shadow)} AS v FROM ${table}`);
  let lossy = 0;
  for (const row of rows) {
    const old = om.module.fromSql(row.v, om.spec);
    if (!old.ok) {
      lossy++;
      continue;
    }
    if (old.value === null) continue;
    const out = convertValue(old.value, om.spec, nm.spec, { locale: 'de-DE' });
    if (out.kind !== 'same') lossy++;
    if (out.kind === 'failed' || out.value === null) continue;
    await tx.run(`UPDATE ${table} SET ${q(nm.storage.column)} = ? WHERE id = ?`, [nm.module.toSql(out.value, nm.spec), String(row.id)]);
  }
  if (!lossy) await tx.run(`ALTER TABLE ${table} DROP COLUMN ${q(shadow)}`);
}

/** Minimales Modell für columnDefinition (Fremdschlüssel nur bei Referenzen, die hier nicht umgewandelt werden). */
function buildAppModelFor(tm: TableModel): AppModel {
  return { def: { tables: [tm.table], relations: [] } as unknown as AppDefinition, tables: new Map([[tm.table.id, tm]]), relations: new Map() };
}

async function syncIndexes(tx: SqlTx, tm: TableModel): Promise<void> {
  const wanted = new Map<string, string>();
  for (const stmt of [createTableStatements(tm, buildAppModelFor(tm))[1]!, ...indexStatements(tm)]) {
    const name = /INDEX "([^"]+)"/.exec(stmt)?.[1];
    if (name) wanted.set(name, stmt);
  }
  const existing = await tx.all<{ name: string; sql: string | null }>("SELECT name, sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL", [tm.sqlName]);
  for (const e of existing) {
    if (wanted.get(e.name) !== e.sql) await tx.run(`DROP INDEX ${q(e.name)}`);
  }
  const have = new Set(existing.filter((e) => wanted.get(e.name) === e.sql).map((e) => e.name));
  for (const [name, stmt] of wanted) if (!have.has(name)) await tx.run(stmt);
}
