import { describe, expect, it } from 'vitest';
import { unwrap } from '@forge/foundation';
import type { AppDefinition, FieldDef } from '@forge/definition';
import {
  applyMigration,
  columnName,
  createApp,
  createRecord,
  inWriteTransaction,
  loadActiveApp,
  planMigration,
  requireTable,
  runQuery,
  shadowColumnName,
  tableName,
  type Workspace,
} from '../src/index.ts';
import { ACTOR, freshWorkspace } from './helpers.ts';

const T = 'tbl_mig0000001';
const F = { name: 'fld_name000001', code: 'fld_code000001', amount: 'fld_amount0001', tag: 'fld_tag0000001' };
const base = (): AppDefinition => ({
  format: 'forge.app',
  formatVersion: 1,
  app: { id: 'app_mig0000001', key: 'mig', name: 'Migration', revision: 1 },
  tables: [
    {
      id: T,
      key: 'eintraege',
      name: 'Einträge',
      primaryFieldId: F.name,
      fields: [
        { id: F.name, key: 'name', label: 'Name', type: 'text' },
        { id: F.code, key: 'code', label: 'Code', type: 'text' },
        { id: F.amount, key: 'betrag', label: 'Betrag', type: 'integer' },
        { id: F.tag, key: 'tag', label: 'Tag', type: 'single_select', options: { choices: [{ id: 'opt_rot0000001', label: 'Rot' }, { id: 'opt_blau000001', label: 'Blau' }] } },
      ],
    },
  ],
});
const next = (d: AppDefinition, fn: (d: AppDefinition) => void): AppDefinition => {
  const c = structuredClone(d);
  c.app.revision++;
  fn(c);
  return c;
};
const field = (d: AppDefinition, id: string) => d.tables[0]!.fields.find((f) => f.id === id)!;

async function setup(rows: Record<string, unknown>[] = []): Promise<Workspace> {
  const ws = await freshWorkspace();
  const { model } = unwrap(await createApp(ws, base(), { actor: ACTOR }));
  const tm = requireTable(model, T);
  for (const r of rows) unwrap(await inWriteTransaction(ws, ACTOR, (tx, ctx) => createRecord(tx, ctx, tm, r as never)));
  return ws;
}
async function publish(ws: Workspace, draft: AppDefinition, confirmAll = true) {
  const p = unwrap(await planMigration(ws, 'app_mig0000001', draft));
  return applyMigration(ws, 'app_mig0000001', draft, {
    actor: ACTOR,
    confirmedSteps: confirmAll ? p.plan.steps.map((s) => s.id) : [],
    expectedDefinitionHash: p.plan.definitionHash,
  });
}
const columns = (ws: Workspace) => ws.storage.transaction((tx) => tx.all<{ name: string; type: string }>('SELECT name, type FROM pragma_table_info(?)', [tableName(T)]), 'read');
const values = async (ws: Workspace) => {
  const m = unwrap(await loadActiveApp(ws, 'app_mig0000001'));
  const tm = requireTable(m, T);
  const r = await ws.storage.transaction((tx) => runQuery(tx, tm, { tableId: T, scope: 'all', orderBy: [{ fieldId: F.name, dir: 'asc' }] }), 'read');
  return r.records.map((x) => x.values);
};

describe('Migrationsplaner', () => {
  it('additive Änderungen sind sicher: neue Tabelle, neues Feld, Bezeichnungen, App-Key', async () => {
    const ws = await setup([{ [F.name]: 'A' }]);
    const draft = next(base(), (d) => {
      d.app.key = 'umbenannt';
      field(d, F.name).label = 'Bezeichnung';
      d.tables[0]!.fields.push({ id: 'fld_neu0000001', key: 'notiz', label: 'Notiz', type: 'long_text', createdInRevision: 2 });
      d.tables.push({ id: 'tbl_neu0000001', key: 'weitere', name: 'Weitere', primaryFieldId: 'fld_neu0000002', fields: [{ id: 'fld_neu0000002', key: 'titel', label: 'Titel', type: 'text' }] });
    });
    const p = unwrap(await planMigration(ws, 'app_mig0000001', draft)).plan;
    expect(p.severity).toBe('safe');
    expect(p.steps.map((s) => s.op).sort()).toEqual(['add_field', 'create_table', 'metadata']);
    const r = unwrap(await publish(ws, draft, false)); // sichere Schritte brauchen keine Bestätigung
    expect(r.model.def.app.revision).toBe(2);
    expect((await columns(ws)).map((c) => c.name)).toContain(columnName('fld_neu0000001'));
    const views = await ws.storage.transaction((tx) => tx.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'view' ORDER BY name"), 'read');
    expect(views.map((v) => v.name)).toEqual(['v_umbenannt__eintraege', 'v_umbenannt__weitere']);
    expect(await values(ws)).toEqual([expect.objectContaining({ [F.name]: 'A', fld_neu0000001: null })]);
    const log = await ws.storage.transaction((tx) => tx.all<{ from_revision: number; to_revision: number }>('SELECT from_revision, to_revision FROM _forge_schema_migration'), 'read');
    expect(log).toEqual([{ from_revision: 1, to_revision: 2 }]);
  });

  it('verlustbehaftete Typänderung: Vorschau, Bestätigungspflicht, Umwandlung, Originale in Schattenspalte', async () => {
    const ws = await setup([{ [F.name]: 'a', [F.code]: '42' }, { [F.name]: 'b', [F.code]: '1.234' }, { [F.name]: 'c', [F.code]: 'abc' }, { [F.name]: 'd', [F.code]: null }]);
    const draft = next(base(), (d) => (field(d, F.code).type = 'integer'));
    const p = unwrap(await planMigration(ws, 'app_mig0000001', draft)).plan;
    const step = p.steps.find((s) => s.op === 'change_type')!;
    expect(step).toMatchObject({ severity: 'lossy', rows: 4, changedRows: 1, failedRows: 1 });
    expect((step as { samples: unknown[] }).samples).toEqual([
      expect.objectContaining({ before: '1.234', after: '1.234', reason: 'als „1234“ übernommen' }),
      expect.objectContaining({ before: 'abc', after: null }),
    ]);

    const unconfirmed = await publish(ws, draft, false);
    expect(!unconfirmed.ok && unconfirmed.error.code).toBe('migration.unconfirmed');
    expect((await columns(ws)).find((c) => c.name === columnName(F.code))?.type).toBe('TEXT'); // unverändert

    unwrap(await publish(ws, draft));
    const cols = await columns(ws);
    expect(cols.find((c) => c.name === columnName(F.code))?.type).toBe('INTEGER');
    expect(cols.map((c) => c.name)).toContain(shadowColumnName(F.code, 1));
    expect((await values(ws)).map((v) => v[F.code])).toEqual([42, 1234, null, null]);
    const shadow = await ws.storage.transaction((tx) => tx.all(`SELECT "${shadowColumnName(F.code, 1)}" AS s FROM ${tableName(T)} ORDER BY "${columnName(F.name)}"`), 'read');
    expect(shadow.map((r) => (r as { s: unknown }).s)).toEqual(['42', '1.234', 'abc', null]);
  });

  it('verlustfreie Typänderung hinterlässt keine Schattenspalte', async () => {
    const ws = await setup([{ [F.name]: 'a', [F.amount]: 7 }]);
    unwrap(await publish(ws, next(base(), (d) => Object.assign(field(d, F.amount), { type: 'decimal', options: { scale: 2 } }))));
    expect((await columns(ws)).map((c) => c.name).some((n) => n.includes('__r'))).toBe(false);
    expect((await values(ws))[0]![F.amount]).toBe(700n);
  });

  it('Löschen nur nach Archivieren; endgültiges Löschen ist destruktiv und braucht Bestätigung', async () => {
    const ws = await setup([{ [F.name]: 'a', [F.code]: 'x' }]);
    const without = next(base(), (d) => (d.tables[0]!.fields = d.tables[0]!.fields.filter((f) => f.id !== F.code)));
    const blocked = unwrap(await planMigration(ws, 'app_mig0000001', without)).plan;
    expect(blocked.errors.map((e) => e.code)).toEqual(['migration.delete_requires_archive']);

    const archived = next(base(), (d) => (field(d, F.code).archived = true));
    unwrap(await publish(ws, archived, false));
    expect((await columns(ws)).map((c) => c.name)).toContain(columnName(F.code)); // Werte bleiben

    const purge = next(archived, (d) => (d.tables[0]!.fields = d.tables[0]!.fields.filter((f) => f.id !== F.code)));
    const p = unwrap(await planMigration(ws, 'app_mig0000001', purge)).plan;
    expect(p.steps.find((s) => s.op === 'purge_field')).toMatchObject({ severity: 'destructive', nonEmptyRows: 1 });
    expect((await publish(ws, purge, false)).ok).toBe(false);
    unwrap(await publish(ws, purge));
    expect((await columns(ws)).map((c) => c.name)).not.toContain(columnName(F.code));
  });

  it('blockiert Eindeutigkeit bei Dubletten und entfernte, noch verwendete Auswahloptionen', async () => {
    const ws = await setup([{ [F.name]: 'a', [F.code]: 'x', [F.tag]: 'opt_rot0000001' }, { [F.name]: 'b', [F.code]: 'x' }]);
    const uniq = unwrap(await planMigration(ws, 'app_mig0000001', next(base(), (d) => (field(d, F.code).unique = true)))).plan;
    expect(uniq.errors.map((e) => e.code)).toEqual(['migration.unique_conflict']);
    const choice = unwrap(await planMigration(ws, 'app_mig0000001', next(base(), (d) => (field(d, F.tag).options!.choices = [{ id: 'opt_blau000001', label: 'Blau' }])))).plan;
    expect(choice.errors.map((e) => e.code)).toEqual(['migration.choice_in_use']);
    // Archivieren statt Entfernen ist erlaubt
    const arch = unwrap(await planMigration(ws, 'app_mig0000001', next(base(), (d) => (field(d, F.tag).options!.choices![0]!.archived = true)))).plan;
    expect(arch.errors).toEqual([]);
  });

  it('Eindeutigkeit ohne Dubletten erzeugt den Index; Entfernen löscht ihn', async () => {
    const ws = await setup([{ [F.name]: 'a', [F.code]: 'x' }]);
    const u = next(base(), (d) => (field(d, F.code).unique = true));
    unwrap(await publish(ws, u));
    const idx = () => ws.storage.transaction((tx) => tx.all<{ name: string }>('SELECT name FROM pragma_index_list(?) ORDER BY name', [tableName(T)]), 'read');
    expect((await idx()).map((i) => i.name)).toContain(`u_${F.code}`);
    unwrap(await publish(ws, next(u, (d) => (field(d, F.code).unique = false))));
    expect((await idx()).map((i) => i.name)).not.toContain(`u_${F.code}`);
  });

  it('rollt bei einem Fehler mitten in der Migration vollständig zurück', async () => {
    // „1“ und „01“ werden beide zu 1 → der neue Unique-Index scheitert NACH der Umwandlung.
    const ws = await setup([{ [F.name]: 'a', [F.code]: '1' }, { [F.name]: 'b', [F.code]: '01' }]);
    const draft = next(base(), (d) => Object.assign(field(d, F.code), { type: 'integer', unique: true }));
    const before = await columns(ws);
    const r = await publish(ws, draft);
    expect(r.ok).toBe(false);
    expect(await columns(ws)).toEqual(before);
    expect(unwrap(await loadActiveApp(ws, 'app_mig0000001')).def.app.revision).toBe(1);
    expect((await values(ws)).map((v) => v[F.code])).toEqual(['1', '01']);
  });

  it('schützt vor falschem Entwurf, alter Revision und legt vorher einen Schnappschuss ab', async () => {
    const ws = await setup();
    const draft = next(base(), (d) => (field(d, F.name).label = 'X'));
    const wrong = await applyMigration(ws, 'app_mig0000001', draft, { actor: ACTOR, confirmedSteps: [], expectedDefinitionHash: 'falsch' });
    expect(!wrong.ok && wrong.error.code).toBe('migration.draft_changed');
    const same = unwrap(await planMigration(ws, 'app_mig0000001', base())).plan;
    expect(same.errors.map((e) => e.code)).toEqual(['migration.revision']);
    let snap: Uint8Array | null = null;
    const p = unwrap(await planMigration(ws, 'app_mig0000001', draft)).plan;
    unwrap(await applyMigration(ws, 'app_mig0000001', draft, { actor: ACTOR, confirmedSteps: [], expectedDefinitionHash: p.definitionHash, storeSnapshot: async (b) => ((snap = b), 'snap-1') }));
    expect(snap!.byteLength).toBeGreaterThan(0);
    const [row] = await ws.storage.transaction((tx) => tx.all<{ snapshot_ref: string }>('SELECT snapshot_ref FROM _forge_schema_migration'), 'read');
    expect(row!.snapshot_ref).toBe('snap-1');
  });
});

export { base, next, field, F, T };
export type { FieldDef };
