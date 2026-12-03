import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { instantiateTemplate, parseTemplate, type AppDefinition, type AppTemplate } from '@forge/definition';
import { ForgeService, type SessionService } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', km: 'fld_0q4w6e8r1t', halter: 'fld_2a4s6d8f0g', jeKm: 'fld_4d6f8g0h2j', name: 'fld_7c9v1b3n5m' };

function example(): AppDefinition {
  const d: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
  d.dashboards = [{ id: 'dsh_flotte0000', name: 'Flotte', widgets: [{ id: 'wdg_summe00000', type: 'kpi', title: 'Summe', source: { tableId: FZ }, measure: { fn: 'sum', fieldId: F.preis } }] }];
  return d;
}

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  unwrap(await designer.installApp(example()));
  return { designer, user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }) };
}
const create = async (u: SessionService, appId: string, tableId: string, values: Record<string, unknown>) => {
  const r = await u.execute({ type: 'record.create', appId, tableId, values: values as never });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.record!;
};

describe('Vorlagen (Stufe E3)', () => {
  it('Vorlage mit Beispieldaten: zweimal installiert = zwei unabhängige Apps; Verknüpfungen, Formeln, Dashboard', async () => {
    const { designer, user } = await setup();
    const h = await create(user, APP, HA, { [F.name]: 'Erika' });
    await create(user, APP, FZ, { [F.kz]: 'M-A 1', [F.hersteller]: 'VW', [F.preis]: 2_000_000n, [F.km]: 10_000, [F.halter]: h.id });
    const t = unwrap(await designer.exportTemplate(APP, { name: 'Fuhrpark', description: 'Mit Beispiel', withData: true }));
    const file = JSON.parse(JSON.stringify(t)) as AppTemplate; // wie eine Datei (BigInt → Text über toJson)
    expect(file.sampleData?.[FZ]?.[0]?.values[F.preis]).toBe('20000.00');

    const a = unwrap(await designer.installTemplate(file));
    const b = unwrap(await designer.installTemplate(file));
    expect([a.records, b.records]).toEqual([2, 2]);
    const apps = await designer.listApps();
    expect(apps.map((x) => x.name).sort()).toEqual(['Fahrzeugverwaltung', 'Fahrzeugverwaltung (2)', 'Fahrzeugverwaltung (3)']);
    expect(new Set(apps.map((x) => x.key)).size).toBe(3);

    const def = await designer.getDefinition(a.appId);
    expect(def.app.revision).toBe(1);
    expect(def.tables.map((x) => x.id)).not.toContain(FZ); // neue IDs
    const fz = def.tables[0]!;
    const fld = (label: string) => fz.fields.find((f) => f.label === label)!.id;
    const cars = (await user.query(a.appId, { tableId: fz.id })).records;
    expect(cars).toHaveLength(1);
    const owner = cars[0]!.values[fld('Halter')] as string;
    expect((await user.getRecord(a.appId, def.tables[1]!.id, owner))?.values[def.tables[1]!.primaryFieldId]).toBe('Erika'); // Verknüpfung umgesetzt
    expect(cars[0]!.values[fld('Kaufpreis je km')]).toBe(200n); // Formel rechnet in der Kopie (20 000 € / 10 000 km)
    const dash = def.dashboards![0]!;
    expect(dash.id).not.toBe('dsh_flotte0000');
    const dd = unwrap(await user.dashboardData(a.appId, dash.id));
    expect(dd.widgets[0]!.ok && dd.widgets[0]!.data.value).toBe(2_000_000n);
    // Die Kopien sind unabhängig: Löschen in A ändert B nicht
    await user.execute({ type: 'record.delete', appId: a.appId, tableId: fz.id, recordId: cars[0]!.id });
    expect((await user.query(b.appId, { tableId: (await designer.getDefinition(b.appId)).tables[0]!.id })).total).toBe(1);
  });

  it('ohne Beispieldaten installieren; speichern, auflisten, laden, löschen; Rollen', async () => {
    const { designer, user } = await setup();
    const t = unwrap(await designer.exportTemplate(APP, { name: 'Leer' }));
    expect(t.sampleData).toBeUndefined();
    expect(unwrap(await designer.installTemplate(t, { name: 'Flotte Nord' })).records).toBe(0);
    expect((await designer.listApps()).some((x) => x.name === 'Flotte Nord')).toBe(true);
    const { id } = unwrap(await designer.saveTemplate(t));
    expect((await user.listTemplates()).map((x) => x.name)).toEqual(['Leer']);
    expect(unwrap(await user.getTemplate(id)).template.name).toBe('Leer');
    expect((await user.saveTemplate(t)).ok).toBe(false); // nur Designer
    expect((await user.installTemplate(t)).ok).toBe(false);
    unwrap(await designer.deleteTemplate(id));
    expect(await user.listTemplates()).toEqual([]);
  });

  it('kaputte oder fremde Dateien werden abgelehnt', async () => {
    const { designer } = await setup();
    const good = unwrap(await designer.exportTemplate(APP, { name: 'X' }));
    expect(parseTemplate({ ...good, format: 'forge.app' }).ok).toBe(false);
    expect(parseTemplate({ ...good, formatVersion: 2 }).ok).toBe(false);
    expect(parseTemplate(good, 9 * 1024 * 1024).ok).toBe(false);
    expect(parseTemplate({ ...good, sampleData: { [FZ]: [{ id: 'r1', values: { [F.kz]: { evil: true } } }] } }).ok).toBe(false);
    expect(parseTemplate({ ...good, sampleData: { [FZ]: Array.from({ length: 5001 }, (_, i) => ({ id: `r${i}`, values: {} })) } }).ok).toBe(false);
    const broken = structuredClone(good);
    broken.definition.tables[0]!.primaryFieldId = 'fld_gibtsnicht0';
    const s = await designer.saveTemplate(broken);
    expect(!s.ok && s.error.code).toBe('template.definition');
    expect((await designer.installTemplate(broken)).ok).toBe(false);
    // ungültige Beispielwerte: App bleibt leer, Meldung nennt das Feld
    const bad = structuredClone(good);
    bad.sampleData = { [FZ]: [{ id: 'r1', values: { [F.kz]: 'M-X 1', [F.hersteller]: 'VW', [F.km]: -5 } }] };
    const r = unwrap(await designer.installTemplate(bad));
    expect(r.records).toBe(0);
    expect(r.dataError).toMatch(/Kilometerstand/);
  });

  it('Neuvergabe der IDs ersetzt auch Verweise in Formeln, Filtern und Navigation', () => {
    const def = example();
    def.navigation!.items.push({ id: 'nav_dashboard0', label: 'D', target: { type: 'dashboard', id: 'dsh_flotte0000' } });
    const t: AppTemplate = { format: 'forge.template', formatVersion: 1, template: { name: 'T', createdAt: '2026-11-30T00:00:00.000Z' }, definition: def };
    const inst = instantiateTemplate(t);
    const json = JSON.stringify(inst.definition);
    // als Wert (in Anführungszeichen) – Freitext wie Beschreibungen bleibt unverändert
    for (const old of [APP, FZ, HA, F.preis, F.km, 'rel_5g7h9j1k3l', 'opt_benzin0001', 'viw_5y7u9i1o3p', 'dsh_flotte0000', 'nav_dashboard0']) expect(json).not.toContain(`"${old}"`);
    expect(inst.idMap.size).toBeGreaterThan(30);
  });
});
