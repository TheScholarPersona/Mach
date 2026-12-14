import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { buildRollupOptions, validateDefinition, type AppDefinition, type FieldDef, type RollupAggregate } from '@forge/definition';
import { addRollupField, setFieldArchived, removeField, rollupAggregatesFor, rollupSources, rollupTargetFields, startDraft } from '@forge/studio-core';
import { ForgeService } from '../src/index.ts';

/** Rollup-Felder (ADR-0087): SQL-Zusammenfassung über n:1 rückwärts und n:m, filter- und sortierbar. */
const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const REL = 'rel_5g7h9j1k3l';
const NM = 'rel_fav0000000a';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', datum: 'fld_1w3e5r7t9y', km: 'fld_0q4w6e8r1t', bestand: 'fld_8u0i2o4p6a', halter: 'fld_2a4s6d8f0g', name: 'fld_7c9v1b3n5m', fav: 'fld_fav0000000a' };
const R = { anzahl: 'fld_ra0000000a', summe: 'fld_rs0000000a', neuestes: 'fld_rd0000000a', imBestand: 'fld_rb0000000a', alle: 'fld_rl0000000a', eins: 'fld_re0000000a', modelle: 'fld_rv0000000a', favs: 'fld_rf0000000a', fans: 'fld_rn0000000a', minKm: 'fld_rk0000000a' };

function base(): AppDefinition {
  const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  def.tables[1]!.fields.push({ id: F.fav, key: 'lieblinge', label: 'Lieblinge', type: 'reference', options: { relationId: NM, multiple: true } });
  def.relations!.push({ id: NM, kind: 'many_to_many', from: { tableId: HA, fieldId: F.fav }, to: { tableId: FZ } });
  return def;
}

function definition(): AppDefinition {
  const def = base();
  const rollup = (tableId: string, id: string, label: string, relationId: string, aggregate: RollupAggregate, fieldId?: string): FieldDef => ({
    id,
    key: id.slice(4),
    label,
    type: 'rollup',
    options: buildRollupOptions(def, tableId, relationId, aggregate, fieldId)!,
  });
  const ha = def.tables[1]!;
  ha.fields.push(
    rollup(HA, R.anzahl, 'Anzahl Fahrzeuge', REL, 'count'),
    rollup(HA, R.summe, 'Gesamtwert', REL, 'sum', F.preis),
    rollup(HA, R.neuestes, 'Letzter Kauf', REL, 'max', F.datum),
    rollup(HA, R.imBestand, 'Im Bestand', REL, 'count_true', F.bestand),
    rollup(HA, R.alle, 'Alle im Bestand', REL, 'all_true', F.bestand),
    rollup(HA, R.eins, 'Eins im Bestand', REL, 'any_true', F.bestand),
    rollup(HA, R.modelle, 'Mit Kilometerstand', REL, 'count_values', F.km),
    rollup(HA, R.minKm, 'Kleinster Kilometerstand', REL, 'min', F.km),
    rollup(HA, R.favs, 'Anzahl Lieblinge', NM, 'count'),
  );
  def.tables[0]!.fields.push(rollup(FZ, R.fans, 'Beliebt bei', NM, 'count'));
  return def;
}

async function setup(def = definition()) {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const installed = await designer.installApp(def);
  if (!installed.ok) throw new Error(JSON.stringify(installed.error));
  return { user, designer };
}

const id = (r: { ok: boolean; record?: { id: string } | null }) => (r.ok && r.record ? r.record.id : '');

describe('Rollups (ADR-0087)', () => {
  it('fasst per SQL zusammen – gleiche Ergebnisse wie eine Berechnung im Speicher, Papierkorb zählt nicht', async () => {
    const { user } = await setup();
    const halter = async (name: string) => id(await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: name } as never }));
    const [erika, max, leer] = [await halter('Erika'), await halter('Max'), await halter('Ohne')];
    const cars: { h: string; preis: bigint; datum: string; km: number | null; bestand: boolean | null }[] = [
      { h: erika, preis: 2_499_900n, datum: '2024-03-01', km: 48_200, bestand: true },
      { h: erika, preis: 10n, datum: '2025-07-15', km: null, bestand: false },
      { h: erika, preis: 1_000n, datum: '2023-01-02', km: 3, bestand: null },
      { h: max, preis: 500n, datum: '2022-12-31', km: 7, bestand: true },
    ];
    const ids: string[] = [];
    for (const [i, c] of cars.entries())
      ids.push(id(await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: `M-R ${i}`, [F.hersteller]: 'VW', [F.preis]: c.preis, [F.datum]: c.datum, [F.km]: c.km, [F.bestand]: c.bestand, [F.halter]: c.h } as never })));
    // n:m: Erika mag Fahrzeug 0 und 3, Max mag Fahrzeug 3
    const up = await user.execute({ type: "record.update", appId: APP, tableId: HA, recordId: erika, patch: { [F.fav]: [ids[0], ids[3]] } as never, expectedVersion: 1 });
    expect(up.ok).toBe(true);
    expect((await user.execute({ type: 'record.update', appId: APP, tableId: HA, recordId: max, patch: { [F.fav]: [ids[3]] } as never, expectedVersion: 1 })).ok).toBe(true);

    const expected = (h: string) => {
      const mine = cars.filter((c) => c.h === h);
      return {
        [R.anzahl]: mine.length,
        [R.summe]: mine.reduce((a, c) => a + c.preis, 0n),
        [R.neuestes]: mine.length ? mine.map((c) => c.datum).sort().at(-1) : null,
        [R.imBestand]: mine.filter((c) => c.bestand === true).length,
        [R.alle]: mine.length ? mine.every((c) => c.bestand === true) : null,
        [R.eins]: mine.some((c) => c.bestand === true),
        [R.modelle]: mine.filter((c) => c.km !== null).length,
        [R.minKm]: mine.some((c) => c.km !== null) ? Math.min(...mine.filter((c) => c.km !== null).map((c) => c.km!)) : null,
      };
    };
    for (const h of [erika, max, leer]) {
      const rec = await user.getRecord(APP, HA, h);
      for (const [k, v] of Object.entries(expected(h))) expect([k, rec?.values[k]]).toEqual([k, v]);
    }
    expect((await user.getRecord(APP, HA, erika))?.values[R.favs]).toBe(2);
    expect((await user.getRecord(APP, FZ, ids[3]!))?.values[R.fans]).toBe(2);
    expect((await user.getRecord(APP, FZ, ids[1]!))?.values[R.fans]).toBe(0);

    // Papierkorb: gelöschtes Fahrzeug zählt nicht mehr
    expect((await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: ids[1]! })).ok).toBe(true);
    const after = await user.getRecord(APP, HA, erika);
    expect(after?.values[R.anzahl]).toBe(2);
    expect(after?.values[R.summe]).toBe(2_500_900n);
    expect(after?.values[R.neuestes]).toBe('2024-03-01');
    expect(after?.values[R.favs]).toBe(2);
  });

  it('filtert und sortiert nach Rollups in SQL', async () => {
    const { user } = await setup();
    const h = async (name: string, n: number) => {
      const hid = id(await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: name } as never }));
      for (let i = 0; i < n; i++) await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: `M-${name} ${i + 1}`, [F.hersteller]: 'VW', [F.preis]: 100n, [F.halter]: hid } as never });
    };
    await h('A', 2);
    await h('B', 0);
    await h('C', 3);
    const sorted = await user.query(APP, { tableId: HA, orderBy: [{ fieldId: R.anzahl, dir: 'desc' }] });
    expect(sorted.records.map((r) => r.values[F.name])).toEqual(['C', 'A', 'B']);
    const filtered = await user.query(APP, { tableId: HA, where: { op: 'gte', field: R.summe, value: '2.00' } as never });
    expect(filtered.records.map((r) => r.values[F.name]).sort()).toEqual(['A', 'C']);
    expect(filtered.total).toBe(2);
    const none = await user.query(APP, { tableId: HA, where: { op: 'eq', field: R.eins, value: false } as never });
    expect(none.records.map((r) => r.values[F.name])).toEqual(['B']);
  });

  it('Rollup-Felder sind nicht schreibbar', async () => {
    const { user } = await setup();
    const r = await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'X', [R.anzahl]: 5 } as never });
    expect(!r.ok && r.fieldIssues?.[0]?.code).toBe('record.field_readonly');
  });

  it('Definitionsprüfung: Verknüpfung, Feld, Zusammenfassung und Ergebnistyp', () => {
    const codes = (mut: (d: AppDefinition) => void) => {
      const d = definition();
      mut(d);
      const r = validateDefinition(d);
      return r.issues.filter((i) => i.severity === 'error').map((i) => i.code);
    };
    const field = (d: AppDefinition, fid: string) => d.tables.flatMap((t) => t.fields).find((f) => f.id === fid)!;
    expect(codes(() => {})).toEqual([]);
    // Fahrzeuge → Halter ist n:1 vorwärts: keine Liste zum Zusammenfassen
    expect(codes((d) => d.tables[0]!.fields.push({ id: 'fld_rx0000000a', key: 'x', label: 'X', type: 'rollup', options: { relationId: REL, aggregate: 'count', resultType: 'integer' } }))).toContain('rollup.relation');
    expect(codes((d) => (field(d, R.summe).options!.fieldId = 'fld_zz0000000a'))).toContain('rollup.field');
    expect(codes((d) => (field(d, R.summe).options!.fieldId = F.kz))).toContain('rollup.aggregate');
    expect(codes((d) => (field(d, R.summe).options!.resultType = 'integer'))).toContain('rollup.result');
  });

  it('Studio: Quellen, passende Zusammenfassungen, Anlegen, Schutz beim Entfernen', async () => {
    const def = base();
    expect(rollupSources(def, HA).map((s) => s.relationId).sort()).toEqual([NM, REL].sort());
    expect(rollupSources(def, FZ).map((s) => s.relationId)).toEqual([NM]);
    const targets = rollupTargetFields(def, HA, REL).map((f) => f.id);
    expect(targets).toEqual(expect.arrayContaining([F.preis, F.datum, F.km, F.bestand, F.kz]));
    const preis = def.tables[0]!.fields.find((f) => f.id === F.preis)!;
    expect(rollupAggregatesFor(preis).map((a) => a.aggregate)).toEqual(['count_values', 'sum', 'min', 'max']);
    expect(rollupAggregatesFor(undefined).map((a) => a.aggregate)).toEqual(['count']);
    expect(addRollupField(def, HA, 'Falsch', { relationId: REL, aggregate: 'sum', fieldId: F.kz }).ok).toBe(false);

    const { designer, user } = await setup(base());
    const added = unwrap(addRollupField(startDraft(await designer.getDefinition(APP)), HA, 'Gesamtwert', { relationId: REL, aggregate: 'sum', fieldId: F.preis }));
    unwrap(await designer.saveDraft(APP, added.def));
    const plan = unwrap(await designer.planPublish(APP));
    expect(plan.errors).toEqual([]);
    unwrap(await designer.publish(APP, { expectedDefinitionHash: plan.definitionHash, confirmedSteps: [] }));
    const hid = id(await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Neu' } as never }));
    await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'N-A 1', [F.hersteller]: 'VW', [F.preis]: 250n, [F.halter]: hid } as never });
    expect((await user.getRecord(APP, HA, hid))?.values[added.fieldId]).toBe(250n);

    // Das zusammengefasste Feld lässt sich nicht entfernen, solange die Zusammenfassung es verwendet
    const withDate = unwrap(addRollupField(added.def, HA, 'Letzter Kauf', { relationId: REL, aggregate: 'max', fieldId: F.datum }));
    const archived = unwrap(setFieldArchived(withDate.def, FZ, F.datum, true));
    const removed = removeField(archived, FZ, F.datum);
    expect(!removed.ok && removed.error.code).toBe('studio.rollup_in_use');
  });
});
