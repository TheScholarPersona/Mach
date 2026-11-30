import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition, FieldDef } from '@forge/definition';
import { parseFormula } from '@forge/formula';
import { addFormulaField, startDraft } from '@forge/studio-core';
import { ForgeService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', km: 'fld_0q4w6e8r1t', halter: 'fld_2a4s6d8f0g', jeKm: 'fld_4d6f8g0h2j', name: 'fld_7c9v1b3n5m' };

function definition(): AppDefinition {
  const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  const [fz, ha] = def.tables as [AppDefinition['tables'][0], AppDefinition['tables'][0]];
  const formula = (table: typeof fz, id: string, label: string, src: string, resultType: string, extra: Record<string, unknown> = {}): FieldDef => ({
    id,
    key: id.slice(4),
    label,
    type: 'formula',
    options: { resultType, ...extra, expression: { languageVersion: 1, source: src, ast: unwrap(parseFormula(src, { def, table })) } },
  }) as FieldDef;
  fz.fields.push(formula(fz, 'fld_hn0000000a', 'Haltername', '"bei " & [Halter].[Name]', 'text'));
  fz.fields.push(formula(fz, 'fld_dp0000000a', 'Doppelt je km', '[Kaufpreis je km] * 2', 'currency', { currency: 'EUR', scale: 2 }));
  ha.fields.push(formula(ha, 'fld_sw0000000a', 'Gesamtwert', 'SUM([Fahrzeuge].[Kaufpreis])', 'currency', { currency: 'EUR', scale: 2 }));
  ha.fields.push(formula(ha, 'fld_an0000000a', 'Anzahl', 'COUNT([Fahrzeuge].[Kennzeichen])', 'integer'));
  return def;
}

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const installed = await designer.installApp(definition());
  if (!installed.ok) throw new Error(JSON.stringify(installed.error));
  return { user, designer };
}

describe('Formeln (Stufe B)', () => {
  it('berechnet exakt, über n:1-Lookup, Formel auf Formel und Aggregat der Rückwärtsseite', async () => {
    const { user } = await setup();
    const h = await user.execute({ type: 'record.create', appId: APP, tableId: HA, values: { [F.name]: 'Erika Muster' } as never });
    const hid = h.ok ? h.record!.id : '';
    const mk = (kz: string, preis: bigint, km: number) =>
      user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: kz, [F.hersteller]: 'VW', [F.preis]: preis, [F.km]: km, [F.halter]: hid } as never });
    await mk('M-AB 1', 2_499_900n, 48_200);
    await mk('M-AB 2', 10n, 3); // 0,10 € / 3 km = 0,0333… → 0,03
    await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-AB 3', [F.hersteller]: 'VW', [F.preis]: 100n, [F.km]: 0 } as never });

    const { records } = await user.query(APP, { tableId: FZ, orderBy: [{ fieldId: F.kz, dir: 'asc' }] });
    expect(records.map((r) => r.values[F.jeKm])).toEqual([52n, 3n, null]);
    expect(records.map((r) => r.values['fld_dp0000000a'])).toEqual([104n, 6n, null]);
    expect(records.map((r) => r.values['fld_hn0000000a'])).toEqual(['bei Erika Muster', 'bei Erika Muster', 'bei ']);
    expect(records.some((r) => r.formulaErrors)).toBe(false);

    const halter = await user.getRecord(APP, HA, hid);
    expect(halter?.values['fld_sw0000000a']).toBe(2_499_910n);
    expect(halter?.values['fld_an0000000a']).toBe(2);

    // Gelöschte Fahrzeuge zählen nicht mehr mit
    await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: records[1]!.id });
    expect((await user.getRecord(APP, HA, hid))?.values['fld_an0000000a']).toBe(1);
  });

  it('Formelfelder sind nicht schreibbar', async () => {
    const { user } = await setup();
    const r = await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-X 1', [F.hersteller]: 'VW', [F.jeKm]: 5n } as never });
    expect(!r.ok && r.fieldIssues?.[0]?.code).toBe('record.field_readonly');
  });

  it('neue Formel über Studio-Entwurf veröffentlichen; Planner blockiert Typfehler', async () => {
    const { user, designer } = await setup();
    const active = await designer.getDefinition(APP);
    const added = unwrap(addFormulaField(startDraft(active), FZ, 'Laufleistung Tsd', { source: 'ROUND([Kilometerstand] / 1000; 1)', resultType: 'decimal', scale: 1 }));
    unwrap(await designer.saveDraft(APP, added.def));
    const plan = unwrap(await designer.planPublish(APP));
    expect(plan.errors).toEqual([]);
    unwrap(await designer.publish(APP, { expectedDefinitionHash: plan.definitionHash, confirmedSteps: [] }));
    await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: 'M-K 1', [F.hersteller]: 'VW', [F.km]: 48_250 } as never });
    const { records } = await user.query(APP, { tableId: FZ });
    expect(records[0]?.values[added.fieldId]).toBe(483n); // 48,3 bei Skala 1

    // Typfehler im Entwurf (direkt bearbeitet) → Planner meldet Fehler
    const broken = structuredClone(added.def);
    broken.app.revision += 1;
    const bf = broken.tables[0]!.fields.find((f) => f.id === added.fieldId)!;
    bf.options!.expression!.ast = { op: '&', args: [{ lit: 'a' }, { lit: 'b' }] };
    unwrap(await designer.saveDraft(APP, broken));
    const p2 = unwrap(await designer.planPublish(APP));
    expect(p2.errors.map((e) => e.code)).toContain('formula.result_type');
  });
});
