import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { journalOfTx, openWorkspace } from '@forge/data-engine';
import { validateDefinition, type AppDefinition } from '@forge/definition';
import { ForgeService } from '../src/index.ts';

// Ziele ↔ Lebensbereiche (n:m, ADR-0057)
const APP = 'app_nmtest00001';
const ZIEL = 'tbl_nmziele0001';
const BEREICH = 'tbl_nmbereich01';
const F = { titel: 'fld_nmtitel0001', bereiche: 'fld_nmbereiche1', name: 'fld_nmname00001', ziele: 'fld_nmziele0001' };

function definition(onDelete: 'restrict' | 'set_null' | 'cascade' = 'set_null'): AppDefinition {
  return {
    format: 'forge.app',
    formatVersion: 1,
    app: { id: APP, key: 'nmtest', name: 'n:m-Test', revision: 1 },
    tables: [
      { id: ZIEL, key: 'ziele', name: 'Ziele', primaryFieldId: F.titel, fields: [
        { id: F.titel, key: 'titel', label: 'Titel', type: 'text', required: true },
        { id: F.bereiche, key: 'bereiche', label: 'Lebensbereiche', type: 'reference', options: { relationId: 'rel_nmzielber01', multiple: true } },
      ] },
      { id: BEREICH, key: 'bereiche', name: 'Lebensbereiche', primaryFieldId: F.name, fields: [
        { id: F.name, key: 'name', label: 'Name', type: 'text', required: true },
        { id: F.ziele, key: 'ziele', label: 'Ziele', type: 'reference', options: { relationId: 'rel_nmzielber01' } },
      ] },
    ],
    relations: [{ id: 'rel_nmzielber01', kind: 'many_to_many', from: { tableId: ZIEL, fieldId: F.bereiche }, to: { tableId: BEREICH, inverseFieldId: F.ziele }, onDelete }],
  };
}

async function setup(onDelete?: 'restrict' | 'set_null' | 'cascade') {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(definition(onDelete)));
  const make = async (tableId: string, values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId: APP, tableId, values: values as never });
    if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
    return r.record!;
  };
  const a = await make(BEREICH, { [F.name]: 'Gesundheit' });
  const b = await make(BEREICH, { [F.name]: 'Arbeit' });
  const c = await make(BEREICH, { [F.name]: 'Liebe' });
  return { ws, user, make, a, b, c };
}

describe('n:m-Verknüpfungen (ADR-0057)', () => {
  it('Definition: multiple genau bei n:m; Schema und Semantik prüfen das', () => {
    expect(validateDefinition(definition()).issues.filter((i) => i.severity === 'error')).toEqual([]);
    const d = definition();
    delete (d.tables[0]!.fields[1]!.options as Record<string, unknown>).multiple;
    expect(validateDefinition(d).issues.map((i) => i.code)).toContain('relation.multiple');
    const e = definition();
    e.relations![0]!.kind = 'many_to_one';
    expect(validateDefinition(e).issues.map((i) => i.code)).toContain('relation.multiple');
  });

  it('anlegen und ändern: sortierte, eindeutige Liste; Journal mit vorher/nachher; Rückgängig', async () => {
    const { ws, user, make, a, b, c } = await setup();
    const z = await make(ZIEL, { [F.titel]: 'Marathon', [F.bereiche]: [b.id, a.id, a.id] });
    expect(z.values[F.bereiche]).toEqual([a.id, b.id].sort());
    const u = await user.execute({ type: 'record.update', appId: APP, tableId: ZIEL, recordId: z.id, patch: { [F.bereiche]: [c.id, b.id] } as never, expectedVersion: z.version });
    if (!u.ok) throw new Error(u.error.message);
    expect(u.record!.values[F.bereiche]).toEqual([b.id, c.id].sort());
    const [entry] = await ws.storage.transaction((tx) => journalOfTx(tx, u.txId), 'read');
    expect(entry!.payload).toEqual({ values: { [F.bereiche]: [b.id, c.id].sort() }, before: { [F.bereiche]: [a.id, b.id].sort() } });
    // unverändert = kein Schreibvorgang
    const same = await user.execute({ type: 'record.update', appId: APP, tableId: ZIEL, recordId: z.id, patch: { [F.bereiche]: [c.id, b.id] } as never, expectedVersion: u.record!.version });
    expect(same.ok && same.record!.version).toBe(u.record!.version);
    unwrap(await user.undo(u.txId));
    expect((await user.getRecord(APP, ZIEL, z.id))!.values[F.bereiche]).toEqual([a.id, b.id].sort());
    // leeren
    const cur = (await user.getRecord(APP, ZIEL, z.id))!;
    const cleared = await user.execute({ type: 'record.update', appId: APP, tableId: ZIEL, recordId: z.id, patch: { [F.bereiche]: [] } as never, expectedVersion: cur.version });
    expect(cleared.ok && (cleared.record!.values[F.bereiche] ?? null)).toBeNull();
  });

  it('lehnt unbekannte oder gelöschte Ziele und ungültige Werte ab', async () => {
    const { user, make, a } = await setup();
    const r1 = await user.execute({ type: 'record.create', appId: APP, tableId: ZIEL, values: { [F.titel]: 'X', [F.bereiche]: [a.id, '01a00000-0000-7000-8000-000000000000'] } as never });
    expect(!r1.ok && r1.error.code).toBe('record.reference_missing');
    const r2 = await user.execute({ type: 'record.create', appId: APP, tableId: ZIEL, values: { [F.titel]: 'X', [F.bereiche]: ['kein-id'] } as never });
    expect(r2.ok).toBe(false);
    expect((await make(ZIEL, { [F.titel]: 'ohne' })).values[F.bereiche] ?? null).toBeNull();
  });

  it('Filter enthält eine/alle/leer; Rückwärtsseite zeigt die verknüpften Ziele', async () => {
    const { user, make, a, b, c } = await setup();
    await make(ZIEL, { [F.titel]: 'Z1', [F.bereiche]: [a.id, b.id] });
    await make(ZIEL, { [F.titel]: 'Z2', [F.bereiche]: [b.id] });
    await make(ZIEL, { [F.titel]: 'Z3' });
    const titles = async (where: object) => (await user.query(APP, { tableId: ZIEL, where: where as never, orderBy: [{ fieldId: F.titel, dir: 'asc' }] })).records.map((r) => r.values[F.titel]);
    expect(await titles({ op: 'has_any', field: F.bereiche, value: [a.id, c.id] })).toEqual(['Z1']);
    expect(await titles({ op: 'has_all', field: F.bereiche, value: [a.id, b.id] })).toEqual(['Z1']);
    expect(await titles({ op: 'has_any', field: F.bereiche, value: [b.id] })).toEqual(['Z1', 'Z2']);
    expect(await titles({ op: 'is_empty', field: F.bereiche })).toEqual(['Z3']);
    expect(await titles({ op: 'not', arg: { op: 'has_any', field: F.bereiche, value: [a.id] } })).toEqual(['Z2', 'Z3']);
    await expect(user.query(APP, { tableId: ZIEL, where: { op: 'eq', field: F.bereiche, value: a.id } as never })).rejects.toThrow(/Operator/);
  }, 30_000);

  it('Ziel im Papierkorb: Zuordnung verschwindet und kommt beim Wiederherstellen zurück (Regel „leeren“)', async () => {
    const { user, make, a, b } = await setup('set_null');
    const z = await make(ZIEL, { [F.titel]: 'Z', [F.bereiche]: [a.id, b.id] });
    unwrap(await user.execute({ type: 'record.delete', appId: APP, tableId: BEREICH, recordId: a.id }).then((r) => (r.ok ? { ok: true as const, value: r } : r)));
    expect((await user.getRecord(APP, ZIEL, z.id))!.values[F.bereiche]).toEqual([b.id]);
    await user.execute({ type: 'record.restore', appId: APP, tableId: BEREICH, recordId: a.id });
    expect((await user.getRecord(APP, ZIEL, z.id))!.values[F.bereiche]).toEqual([a.id, b.id].sort());
    expect((await user.related(APP, 'rel_nmzielber01', b.id)).records.map((r) => r.label)).toEqual(['Z']);
  });

  it('Regel „verhindern“ blockiert, solange ein lebender Eintrag zuordnet', async () => {
    const { user, make, a } = await setup('restrict');
    const z = await make(ZIEL, { [F.titel]: 'Z', [F.bereiche]: [a.id] });
    const del = await user.execute({ type: 'record.delete', appId: APP, tableId: BEREICH, recordId: a.id });
    expect(!del.ok && del.error.code).toBe('record.referenced');
    await user.execute({ type: 'record.delete', appId: APP, tableId: ZIEL, recordId: z.id });
    expect((await user.execute({ type: 'record.delete', appId: APP, tableId: BEREICH, recordId: a.id })).ok).toBe(true);
  });

  it('JSON-Export und -Import in eine leere App behalten die Zuordnungen (IDs und Namen)', async () => {
    const { user, make, a, b } = await setup();
    await make(ZIEL, { [F.titel]: 'Z', [F.bereiche]: [a.id, b.id] });
    const file = JSON.parse((await user.exportData(APP)).text);
    const zielTable = file.tables.find((t: { key: string }) => t.key === 'ziele');
    expect(zielTable.records[0].values.bereiche).toEqual([a.id, b.id].sort());

    const other = await setup();
    // Namen statt IDs (z. B. aus einer Tabellenkalkulation)
    unwrap(await other.user.importData(APP, [{ titel: 'Aus Namen', bereiche: ['Arbeit', 'Liebe'] }], { mode: 'add', target: 'ziele' }));
    const imported = (await other.user.query(APP, { tableId: ZIEL })).records.find((r) => r.values[F.titel] === 'Aus Namen')!;
    expect(imported.values[F.bereiche]).toEqual([other.b.id, other.c.id].sort());
  });
});
