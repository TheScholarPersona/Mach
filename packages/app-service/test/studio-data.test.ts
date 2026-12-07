import { it, expect } from 'vitest';
import { createMemoryStorage, MemorySnapshotStore } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { linkTableName, q, openWorkspace } from '@forge/data-engine';
import { CSV_SEED, RELATION_CHANGES } from '@forge/definition';
import {
  newAppDefinition,
  addTable,
  addReferenceField,
  changeRelation,
  startDraft,
  tableFromCsv,
  setTableArchived,
  removeTable,
} from '@forge/studio-core';
import { ForgeService, newTableCsv } from '../src/index.ts';

async function fixture(kind: 'many_to_one' | 'one_to_one' | 'many_to_many' = 'many_to_one') {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, {
    forgeVersion: '0.1.0',
    snapshots: new MemorySnapshotStore(5),
    openTempStorage: () => createMemoryStorage('wsp_tmp0000000'),
  });
  const api = svc.session({ actor: 'tester', role: 'designer', origin: 'ui' });
  const base = newAppDefinition('Werkstatt');
  const a = unwrap(addTable(base, 'Altes Ziel')),
    b = unwrap(addTable(a.def, 'Neues Ziel'));
  const source = base.tables[0]!,
    old = a.def.tables.at(-1)!,
    target = b.def.tables.at(-1)!;
  const ref = unwrap(addReferenceField(b.def, source.id, { label: 'Verweis', targetTableId: old.id, inverseLabel: 'Einträge' }));
  ref.def.relations![0]!.kind = kind;
  // n:m-Ausgangsfelder tragen options.multiple (ADR-0057)
  if (kind === 'many_to_many') ref.def.tables.flatMap((t) => t.fields).find((f) => f.id === ref.fieldId)!.options!.multiple = true;
  const app = ref.def.app.id;
  unwrap(await api.installApp(ref.def));
  async function record(tableId: string, values: Record<string, string>) {
    const r = await api.execute({ type: 'record.create', appId: app, tableId, values });
    if (!r.ok) throw Error(r.error.message);
    return r.record!.id;
  }
  const oldId = await record(old.id, { [old.primaryFieldId]: 'Gleicher Name' }),
    newId = await record(target.id, { [target.primaryFieldId]: 'Gleicher Name' });
  const src = await record(source.id, { [source.primaryFieldId]: 'Quelle', ...(kind === 'many_to_many' ? {} : { [ref.fieldId]: oldId }) });
  const linkTable = q(linkTableName(ref.relationId));
  const link = (targetId: string) =>
    ws.storage.transaction((tx) =>
      tx.run(`INSERT INTO ${linkTable}(left_id,right_id,position,_created_at,_hlc) VALUES(?,?,3,?,?)`, [
        src,
        targetId,
        ws.nowIso(),
        ws.hlc.now(),
      ]),
    );
  if (kind === 'many_to_many') await link(oldId);
  async function publish(def: typeof base) {
    unwrap(await api.saveDraft(app, def));
    const plan = unwrap(await api.planPublish(app));
    return api.publish(app, { expectedDefinitionHash: plan.definitionHash, confirmedSteps: plan.steps.map((s) => s.id) });
  }
  const usage = await api.relationUsage(app, ref.relationId);
  const draft = (to: string | null, mapping: Record<string, string>) =>
    unwrap(changeRelation(startDraft(ref.def), { relationId: ref.relationId, target: to, mapping, fingerprint: usage.fingerprint }));
  return { ws, link, linkTable, api, app, source, old, target, ref, src, oldId, newId, record, publish, draft };
}

it('Zielwechsel verwirft fehlende, ungültige und veraltete Zuordnungen und übernimmt nur ausdrücklich gewählte Ziele', async () => {
  const f = await fixture();
  for (const mapping of [{}, { [f.oldId]: f.oldId }]) expect((await f.publish(f.draft(f.target.id, mapping))).ok).toBe(false);
  expect((await f.api.getRecord(f.app, f.source.id, f.src))?.values[f.ref.fieldId]).toBe(f.oldId);
  const mapped = f.draft(f.target.id, { [f.oldId]: f.newId });
  const newer = await f.record(f.source.id, { [f.source.primaryFieldId]: 'Weitere', [f.ref.fieldId]: f.oldId });
  expect((await f.publish(mapped)).ok).toBe(false);
  const r = await f.api.execute({
    type: 'record.update',
    appId: f.app,
    tableId: f.source.id,
    recordId: newer,
    expectedVersion: 1,
    patch: { [f.ref.fieldId]: null },
  });
  expect(r.ok).toBe(true);
  unwrap(await f.publish(mapped));
  expect((await f.api.getRecord(f.app, f.source.id, f.src))?.values[f.ref.fieldId]).toBe(f.newId);
  expect((await f.api.getDefinition(f.app))[RELATION_CHANGES]).toBeUndefined();
});

it('Lösen erhält beide Datensätze, ermöglicht separates Archivieren und Löschen und der Schnappschuss stellt die Zuordnung wieder her', async () => {
  const f = await fixture();
  expect(setTableArchived(f.ref.def, f.old.id, true).ok).toBe(false);
  unwrap(await f.publish(f.draft(null, {})));
  const snapshot = (await f.api.listSnapshots())[0]!;
  expect((await f.api.query(f.app, { tableId: f.source.id })).total).toBe(1);
  expect((await f.api.query(f.app, { tableId: f.old.id })).total).toBe(1);
  const archived = unwrap(setTableArchived(startDraft(await f.api.getDefinition(f.app)), f.old.id, true));
  unwrap(await f.publish(archived));
  unwrap(await f.publish(unwrap(removeTable(startDraft(archived), f.old.id))));
  expect((await f.api.getDefinition(f.app)).tables.some((t) => t.id === f.old.id)).toBe(false);
  unwrap(await f.api.restoreSnapshot(snapshot.ref));
  expect((await f.api.getRecord(f.app, f.source.id, f.src))?.values[f.ref.fieldId]).toBe(f.oldId);
});

it('CSV-Tabelle vergibt interne IDs und rollt bei Fehlern auch nach der ersten Zeile die neue Tabelle zurück', async () => {
  const f = await fixture();
  const data = newTableCsv(new TextEncoder().encode('\uFEFFID;Name\r\n001;"A;B"\r\n001;C'));
  const { def, tableId } = unwrap(tableFromCsv(startDraft(f.ref.def), 'Import', data.headers, data.rows));
  const table = def.tables.at(-1)!;
  table.fields[0]!.unique = true;
  expect((await f.publish(def)).ok).toBe(false);
  expect((await f.api.getDefinition(f.app)).tables.some((t) => t.id === tableId)).toBe(false);
  delete table.fields[0]!.unique;
  unwrap(await f.publish(def));
  const rows = (await f.api.query(f.app, { tableId })).records;
  expect(new Set(rows.map((r) => r.id)).size).toBe(2);
  expect(rows.every((r) => r.id !== '001' && r.values[table.primaryFieldId] === '001')).toBe(true);
  expect(rows.map((r) => r.values[table.fields[1]!.id])).toContain('A;B');
  expect((await f.api.getDefinition(f.app)).tables.at(-1)![CSV_SEED]).toBeUndefined();
  for (const csv of ['a;A\n1;2', 'a;\n1;2', 'a,b\n1,2,3', 'a,b\n"unvollständig'])
    expect(() => newTableCsv(new TextEncoder().encode(csv))).toThrow();
  expect(newTableCsv(new TextEncoder().encode('Spalte,Text\n007,"Zeile 1\nZeile 2"')).rows).toEqual([['007', 'Zeile 1\nZeile 2']]);
});

it('Unbelegte Beziehung wechselt ohne Zuordnung; ein verworfener Entwurf verändert das aktive Ziel nicht', async () => {
  const f = await fixture();
  const clear = await f.api.execute({
    type: 'record.update',
    appId: f.app,
    tableId: f.source.id,
    recordId: f.src,
    expectedVersion: 1,
    patch: { [f.ref.fieldId]: null },
  });
  expect(clear.ok).toBe(true);
  const usage = await f.api.relationUsage(f.app, f.ref.relationId);
  expect(usage.count).toBe(0);
  const d = unwrap(
    changeRelation(startDraft(f.ref.def), { relationId: f.ref.relationId, target: f.target.id, fingerprint: usage.fingerprint, mapping: {} }),
  );
  unwrap(await f.api.saveDraft(f.app, d));
  unwrap(await f.api.discardDraft(f.app));
  expect((await f.api.getDefinition(f.app)).relations![0]!.to.tableId).toBe(f.old.id);
  unwrap(await f.publish(d));
  expect((await f.api.getDefinition(f.app)).relations![0]!.to.tableId).toBe(f.target.id);
  expect((await f.api.getRecord(f.app, f.source.id, f.src))?.values[f.ref.fieldId]).toBeNull();
});

it('Verknüpfungstabelle und 1:1-Beziehung behalten ihre geprüften Zielwerte und Kardinalitäten', async () => {
  for (const kind of ['one_to_one', 'many_to_many'] as const) {
    const f = await fixture(kind);
    const secondOld = await f.record(f.old.id, { [f.old.primaryFieldId]: 'Zweites altes Ziel' });
    if (kind === 'many_to_many') await f.link(secondOld);
    else await f.record(f.source.id, { [f.source.primaryFieldId]: 'Zweite Quelle', [f.ref.fieldId]: secondOld });
    const secondNew = await f.record(f.target.id, { [f.target.primaryFieldId]: 'Zweites neues Ziel' });
    const { fingerprint, count } = await f.api.relationUsage(f.app, f.ref.relationId);
    expect(count).toBe(2);
    const draft = (second: string) =>
      unwrap(
        changeRelation(startDraft(f.ref.def), {
          relationId: f.ref.relationId,
          target: f.target.id,
          fingerprint,
          mapping: { [f.oldId]: f.newId, [secondOld]: second },
        }),
      );
    expect((await f.publish(draft(f.newId))).ok).toBe(false);
    unwrap(await f.publish(draft(secondNew)));
    const usage = await f.api.relationUsage(f.app, f.ref.relationId);
    expect(new Set(usage.targets)).toEqual(new Set([f.newId, secondNew]));
    if (kind === 'many_to_many') {
      const pairs = await f.ws.storage.transaction(
        (tx) => tx.all<{ left_id: string; position: number }>(`SELECT left_id,position FROM ${f.linkTable}`),
        'read',
      );
      expect(pairs).toEqual([
        { left_id: f.src, position: 3 },
        { left_id: f.src, position: 3 },
      ]);
    }
  }
});
