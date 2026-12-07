/**
 * Migrationsplaner (M3, docs/architecture/08 §3, ADR-0009): Diff zwischen aktiver Revision und Entwurf
 * über STABILE IDs → Schritte mit Einstufung und Vorschau auf echten Daten.
 * Läuft innerhalb einer Transaktion: lesend für die Vorschau, schreibend unmittelbar vor der Ausführung.
 */
import { canonicalJson } from '@forge/foundation';
import { convertValue, conversionClass, type CanonicalValue, type FieldSpec } from '@forge/field-types';
import { definitionHash, type AppDefinition, type FieldDef, type TableDef } from '@forge/definition';
import { checkDefinitionFormulas } from '@forge/formula';
import type { SqlTx, SqlValue } from '@forge/ports';
import { buildAppModel, type AppModel, type FieldModel, type TableModel } from '../model.ts';
import { rowToRecord, selectList } from '../records.ts';
import { changes, studioDataPlan } from './studio-data.ts';
import { q } from '../sql.ts';

export type StepSeverity = 'safe' | 'lossy' | 'destructive';

export interface ValueSample {
  recordId: string;
  before: string;
  after: string | null;
  reason: string;
}

interface StepBase {
  /** Stabile Kennung, mit der der Anwender verlustbehaftete/destruktive Schritte bestätigt. */
  id: string;
  severity: StepSeverity;
  /** Für Menschen: was passiert. */
  description: string;
}

export type MigrationStep = StepBase &
  (
    | { op: 'create_table'; tableId: string }
    | { op: 'archive_table' | 'unarchive_table'; tableId: string }
    | { op: 'purge_table'; tableId: string; rows: number }
    | { op: 'add_field'; tableId: string; fieldId: string }
    | { op: 'archive_field' | 'unarchive_field'; tableId: string; fieldId: string }
    | { op: 'purge_field'; tableId: string; fieldId: string; nonEmptyRows: number }
    | {
        op: 'change_type';
        tableId: string;
        fieldId: string;
        from: FieldSpec;
        to: FieldSpec;
        rows: number;
        changedRows: number;
        failedRows: number;
        samples: ValueSample[];
      }
    | { op: 'relation_edit'; relationId: string }
    | { op: 'csv_seed'; tableId: string }
    | { op: 'create_link_table'; relationId: string }
    | { op: 'sync_indexes'; tableId: string }
    | { op: 'metadata' }
  );

export interface PlanIssue {
  code: string;
  message: string;
}

export interface MigrationPlan {
  appId: string;
  fromRevision: number;
  toRevision: number;
  /** Plan gilt nur für genau diesen Entwurf. */
  definitionHash: string;
  steps: MigrationStep[];
  severity: StepSeverity;
  /** Blockierende Probleme: Der Plan kann nicht ausgeführt werden. */
  errors: PlanIssue[];
  warnings: PlanIssue[];
}

const RANK: Record<StepSeverity, number> = { safe: 0, lossy: 1, destructive: 2 };
const SAMPLE_LIMIT = 5;

/** Ändert sich die Speicherung eines Feldes so, dass Werte umgewandelt werden müssen? */
export function needsConversion(a: FieldDef, b: FieldDef): boolean {
  if (a.type !== b.type) return true;
  const o1 = a.options ?? {};
  const o2 = b.options ?? {};
  if (['decimal', 'percent', 'currency'].includes(a.type) && (o1.scale ?? null) !== (o2.scale ?? null)) return true;
  if (a.type === 'currency' && o1.currency !== o2.currency) return true;
  return false;
}

async function count(tx: SqlTx, sql: string, params: SqlValue[] = []): Promise<number> {
  const [r] = await tx.all<{ n: number }>(sql, params);
  return Number(r?.n ?? 0);
}

const NOT_PURGED = "json_extract(_field_hlc, '$._purged') IS NULL";
const colOf = (m: FieldModel) => (m.storage as { column: string }).column;

export async function computePlan(tx: SqlTx, from: AppModel, to: AppDefinition): Promise<MigrationPlan> {
  const toModel = buildAppModel(to);
  const steps: MigrationStep[] = [];
  const errors: PlanIssue[] = [];
  const warnings: PlanIssue[] = [];
  const fromDef = from.def;

  if (to.app.id !== fromDef.app.id) errors.push({ code: 'migration.app_mismatch', message: 'Entwurf gehört zu einer anderen App' });
  if (to.app.revision <= fromDef.app.revision) {
    errors.push({ code: 'migration.revision', message: `Revision ${to.app.revision} muss größer sein als die aktive Revision ${fromDef.app.revision}` });
  }

  for (const i of checkDefinitionFormulas(to)) errors.push({ code: i.code, message: `Formel: ${i.message}` });

  const fromTables = new Map(fromDef.tables.map((t) => [t.id, t] as const));
  const toTables = new Map(to.tables.map((t) => [t.id, t] as const));

  // ---------- Tabellen ----------
  for (const t of to.tables) {
    const old = fromTables.get(t.id);
    if (!old) {
      steps.push({ id: `create_table:${t.id}`, op: 'create_table', tableId: t.id, severity: 'safe', description: `Tabelle „${t.name}“ anlegen` });
      continue;
    }
    if (!old.archived && t.archived && to.relations?.some(r=>r.from.tableId===t.id || r.to.tableId===t.id)) {
      errors.push({code:'migration.table_related',message:'Vor der Archivierung von „'+t.name+'“ zuerst alle betroffenen Beziehungen lösen oder umstellen.'});
    }
    if (!old.archived && t.archived) steps.push({ id: `archive_table:${t.id}`, op: 'archive_table', tableId: t.id, severity: 'safe', description: `Tabelle „${t.name}“ archivieren (Daten bleiben erhalten)` });
    if (old.archived && !t.archived) steps.push({ id: `unarchive_table:${t.id}`, op: 'unarchive_table', tableId: t.id, severity: 'safe', description: `Tabelle „${t.name}“ wiederherstellen` });
  }
  for (const old of fromDef.tables) {
    if (toTables.has(old.id)) continue;
    if (!old.archived) {
      errors.push({ code: 'migration.delete_requires_archive', message: `Tabelle „${old.name}“ muss zuerst archiviert und veröffentlicht werden, bevor sie gelöscht werden kann` });
      continue;
    }
    const rows = await count(tx, `SELECT count(*) AS n FROM ${q(from.tables.get(old.id)!.sqlName)} WHERE ${NOT_PURGED}`);
    steps.push({ id: `purge_table:${old.id}`, op: 'purge_table', tableId: old.id, rows, severity: 'destructive', description: `Tabelle „${old.name}“ mit ${rows} Datensätzen endgültig löschen` });
  }

  const editedEnds = new Set<string | undefined>();
  for (const edit of changes(to)) {
    const rel = from.relations.get(edit?.relationId);
    if (rel) { editedEnds.add(rel.from.fieldId); editedEnds.add(rel.to.inverseFieldId); }
  }
  // ---------- Felder ----------
  for (const t of to.tables) {
    const oldT = fromTables.get(t.id);
    if (!oldT) continue;
    const fromTm = from.tables.get(t.id)!;
    const toTm = toModel.tables.get(t.id)!;
    await diffFields(tx, oldT, t, fromTm, toTm, steps, errors, warnings, editedEnds);
  }

  // ---------- Beziehungen ----------
  const fromRels = new Map((fromDef.relations ?? []).map((r) => [r.id, r] as const));
  for (const r of to.relations ?? []) {
    const old = fromRels.get(r.id);
    if (!old) {
      if (r.kind === 'many_to_many') steps.push({ id: `create_link_table:${r.id}`, op: 'create_link_table', relationId: r.id, severity: 'safe', description: 'Verknüpfungstabelle anlegen' });
      continue;
    }
    if (!changes(to).some(c => c?.relationId === r.id) && (old.kind !== r.kind || old.from.fieldId !== r.from.fieldId || old.to.tableId !== r.to.tableId)) {
      errors.push({ code: 'migration.relation_change', message: 'Bestehende Beziehungen bitte über „Beziehungen → Beziehung lösen / Zieltabelle ändern“ ändern' });
    }
  }
  for (const old of fromDef.relations ?? []) {
    if (!changes(to).some(c => c?.relationId === old.id) && !(to.relations ?? []).some((r) => r.id === old.id)) errors.push({ code: 'migration.relation_change', message: 'Beziehungen bitte über „Beziehungen → Beziehung lösen“ entfernen' });
  }

  await studioDataPlan(tx, from, to, steps, errors);

  // ---------- Indizes je Tabelle (deklarativer Abgleich bei der Ausführung) ----------
  for (const t of to.tables) {
    const oldT = fromTables.get(t.id);
    if (!oldT) continue;
    const before = canonicalJson({ i: oldT.indexes ?? [], u: oldT.fields.filter((f) => f.unique).map((f) => f.id).sort() });
    const after = canonicalJson({ i: t.indexes ?? [], u: t.fields.filter((f) => f.unique).map((f) => f.id).sort() });
    if (before !== after || steps.some((s) => s.op === 'change_type' && s.tableId === t.id)) {
      steps.push({ id: `sync_indexes:${t.id}`, op: 'sync_indexes', tableId: t.id, severity: 'safe', description: `Indizes von „${t.name}“ abgleichen` });
    }
  }

  // ---------- Reine Metadaten (Bezeichnungen, Ansichten, Formulare, Navigation …) ----------
  if (canonicalJson({ ...fromDef, app: { ...fromDef.app, revision: 0, updatedAt: null } }) !== canonicalJson({ ...to, app: { ...to.app, revision: 0, updatedAt: null } }) && !errors.length) {
    steps.push({ id: 'metadata', op: 'metadata', severity: 'safe', description: 'Bezeichnungen, Ansichten, Formulare und weitere Angaben übernehmen' });
  }

  const severity = steps.reduce<StepSeverity>((m, s) => (RANK[s.severity] > RANK[m] ? s.severity : m), 'safe');
  return { appId: to.app.id, fromRevision: fromDef.app.revision, toRevision: to.app.revision, definitionHash: definitionHash(to), steps, severity, errors, warnings };
}

async function diffFields(
  tx: SqlTx,
  oldT: TableDef,
  t: TableDef,
  fromTm: TableModel,
  toTm: TableModel,
  steps: MigrationStep[],
  errors: PlanIssue[],
  warnings: PlanIssue[],
  relationFields: Set<string | undefined>,
): Promise<void> {
  const oldFields = new Map(oldT.fields.map((f) => [f.id, f] as const));
  const newFields = new Map(t.fields.map((f) => [f.id, f] as const));
  const table = q(fromTm.sqlName);

  for (const f of t.fields) {
    const old = oldFields.get(f.id);
    const nm = toTm.fields.get(f.id)!;
    if (!old) {
      if (nm.storage.kind === 'column') steps.push({ id: `add_field:${f.id}`, op: 'add_field', tableId: t.id, fieldId: f.id, severity: 'safe', description: `Feld „${f.label}“ in „${t.name}“ hinzufügen` });
      if (f.required) {
        const n = await count(tx, `SELECT count(*) AS n FROM ${table} WHERE _deleted_at IS NULL`);
        if (n) warnings.push({ code: 'migration.required_empty', message: `Neues Pflichtfeld „${f.label}“ ist bei ${n} bestehenden Datensätzen leer` });
      }
      continue;
    }
    const om = fromTm.fields.get(f.id)!;
    if (!old.archived && f.archived) steps.push({ id: `archive_field:${f.id}`, op: 'archive_field', tableId: t.id, fieldId: f.id, severity: 'safe', description: `Feld „${f.label}“ archivieren (Werte bleiben erhalten)` });
    if (old.archived && !f.archived) steps.push({ id: `unarchive_field:${f.id}`, op: 'unarchive_field', tableId: t.id, fieldId: f.id, severity: 'safe', description: `Feld „${f.label}“ wiederherstellen` });

    if (needsConversion(old, f)) {
      if (om.storage.kind !== 'column' || nm.storage.kind !== 'column' || old.type === 'reference' || f.type === 'reference') {
        errors.push({ code: 'migration.storage_change', message: `Typänderung von „${f.label}“ (${old.type} → ${f.type}) wird nicht unterstützt` });
        continue;
      }
      if (old.type !== f.type && conversionClass(old.type, f.type) === null) {
        errors.push({ code: 'migration.conversion_forbidden', message: `„${f.label}“: Umwandlung ${old.type} → ${f.type} ist nicht erlaubt – bitte neues Feld anlegen` });
        continue;
      }
      steps.push(await previewConversion(tx, fromTm, om, nm, t));
    } else if (om.storage.kind === 'column' && (f.type === 'single_select' || f.type === 'multi_select')) {
      // Entfernte Auswahloptionen dürfen nicht mehr verwendet werden (erst archivieren).
      const keep = new Set((f.options?.choices ?? []).map((c) => c.id));
      const removed = (old.options?.choices ?? []).filter((c) => !keep.has(c.id));
      for (const c of removed) {
        const col = q(colOf(om));
        const used = await count(
          tx,
          f.type === 'single_select' ? `SELECT count(*) AS n FROM ${table} WHERE ${col} = ? AND ${NOT_PURGED}` : `SELECT count(*) AS n FROM ${table}, json_each(${col}) WHERE json_each.value = ? AND ${NOT_PURGED}`,
          [c.id],
        );
        if (used) errors.push({ code: 'migration.choice_in_use', message: `Auswahl „${c.label}“ in „${f.label}“ wird von ${used} Datensätzen verwendet – archivieren statt entfernen` });
      }
    }

    if (!old.unique && f.unique && nm.storage.kind === 'column') {
      const col = q(colOf(om));
      const dups = await count(tx, `SELECT count(*) AS n FROM (SELECT ${col} FROM ${table} WHERE _deleted_at IS NULL AND ${col} IS NOT NULL GROUP BY ${col} HAVING count(*) > 1)`);
      if (dups && !needsConversion(old, f)) errors.push({ code: 'migration.unique_conflict', message: `„${f.label}“ kann nicht eindeutig werden: ${dups} Werte kommen mehrfach vor` });
    }
    if (!old.required && f.required && nm.storage.kind === 'column') {
      const n = await count(tx, `SELECT count(*) AS n FROM ${table} WHERE _deleted_at IS NULL AND ${q(colOf(om))} IS NULL`);
      if (n) warnings.push({ code: 'migration.required_empty', message: `Pflichtfeld „${f.label}“ ist bei ${n} Datensätzen leer` });
    }
  }

  for (const old of oldT.fields) {
    if (newFields.has(old.id) || (old.type === 'reference' && relationFields.has(old.id))) continue;
    const om = fromTm.fields.get(old.id)!;
    if (!old.archived) {
      errors.push({ code: 'migration.delete_requires_archive', message: `Feld „${old.label}“ muss zuerst archiviert und veröffentlicht werden, bevor es gelöscht werden kann` });
      continue;
    }
    if (om.storage.kind !== 'column') {
      steps.push({ id: `purge_field:${old.id}`, op: 'purge_field', tableId: t.id, fieldId: old.id, nonEmptyRows: 0, severity: 'safe', description: `Feld „${old.label}“ entfernen (ohne gespeicherte Werte)` });
      continue;
    }
    if (old.type === 'reference') {
      errors.push({ code: 'migration.storage_change', message: `Referenzfeld „${old.label}“ bitte über „Beziehungen → Beziehung lösen“ entfernen` });
      continue;
    }
    const n = await count(tx, `SELECT count(*) AS n FROM ${table} WHERE ${q(colOf(om))} IS NOT NULL`);
    steps.push({ id: `purge_field:${old.id}`, op: 'purge_field', tableId: t.id, fieldId: old.id, nonEmptyRows: n, severity: 'destructive', description: `Feld „${old.label}“ mit ${n} gefüllten Werten endgültig löschen` });
  }
}

async function previewConversion(tx: SqlTx, fromTm: TableModel, om: FieldModel, nm: FieldModel, t: TableDef): Promise<MigrationStep> {
  const rows = await tx.all<Record<string, SqlValue>>(`SELECT ${selectList(fromTm)} FROM ${q(fromTm.sqlName)} WHERE ${NOT_PURGED}`);
  let changed = 0;
  let failed = 0;
  const samples: ValueSample[] = [];
  const fmt = (m: FieldModel, v: CanonicalValue | null) => (v === null ? '' : m.module.format(v, m.spec, { locale: 'de-DE' }));
  for (const row of rows) {
    const rec = rowToRecord(fromTm, row);
    const v = rec.values[om.field.id] ?? null;
    if (v === null) continue;
    const out = convertValue(v, om.spec, nm.spec, { locale: 'de-DE' });
    if (out.kind === 'same') continue;
    if (out.kind === 'failed') failed++;
    else changed++;
    if (samples.length < SAMPLE_LIMIT) samples.push({ recordId: rec.id, before: fmt(om, v), after: out.kind === 'failed' ? null : fmt(nm, out.value), reason: out.reason });
  }
  const lossy = changed + failed > 0;
  const f = nm.field;
  return {
    id: `change_type:${f.id}`,
    op: 'change_type',
    tableId: t.id,
    fieldId: f.id,
    from: om.spec,
    to: nm.spec,
    rows: rows.length,
    changedRows: changed,
    failedRows: failed,
    samples,
    severity: lossy ? 'lossy' : 'safe',
    description: lossy
      ? `„${f.label}“ umwandeln (${om.field.type} → ${f.type}): ${changed} Werte verändert, ${failed} nicht übertragbar – Originale bleiben in einer Schattenspalte erhalten`
      : `„${f.label}“ umwandeln (${om.field.type} → ${f.type}) ohne Verluste`,
  };
}
