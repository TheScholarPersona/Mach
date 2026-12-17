import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition, AutomationDef } from '@forge/definition';
import type { HttpRequest } from '@forge/ports';
import { ForgeService } from '../src/index.ts';

const APP = 'app_aufgaben0001';
const AUF = 'tbl_aufgaben0001';
const F = { titel: 'fld_titel000001', status: 'fld_status00001', faellig: 'fld_faellig0001', erledigt: 'fld_erledigt001' };
const S = { offen: 'opt_offen000001', erledigt: 'opt_erledigt001', ueber: 'opt_ueberfaell1' };
const local = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();

async function setup() {
  const def: AppDefinition = JSON.parse(readFileSync(new URL('../../definition/test/fixtures/v1/automationen.forge.json', import.meta.url), 'utf8'));
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => local(2, 10) } }));
  const calls: HttpRequest[] = [];
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000'), http: { request: async (r) => (calls.push(r), { status: 200, contentType: 'application/json', text: '{}' }) } });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(def));
  const create = async (values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId: APP, tableId: AUF, values: values as never });
    if (!r.ok) throw new Error(r.error.message);
    await user.automationsIdle();
    return (await user.getRecord(APP, AUF, r.record!.id))!;
  };
  const auto = (id: string) => structuredClone(def.automations!.find((a) => a.id === id)!) as AutomationDef;
  return { designer, user, calls, create, auto };
}

describe('Automationen: Probelauf (ADR-0092)', () => {
  it('zeitgesteuert: alle passenden Einträge mit geplanten Werten; nichts wird geändert, nichts protokolliert', async () => {
    const { designer, user, create, auto } = await setup();
    const a = await create({ [F.titel]: 'Steuer', [F.faellig]: '2026-11-30', [F.status]: S.offen });
    await create({ [F.titel]: 'Später', [F.faellig]: '2026-12-05', [F.status]: S.offen });
    await create({ [F.titel]: 'Alt', [F.faellig]: '2026-11-01', [F.status]: S.erledigt });
    const runsBefore = (await user.automationRuns(APP)).length;
    // im Entwurf ausgeschaltet – der Probelauf geht trotzdem
    const p = unwrap(await designer.previewAutomation(APP, auto('aut_ueberfaell1')));
    expect(p).toMatchObject({ mode: 'all', matched: 1, scanned: 1, truncated: false });
    expect(p.records).toEqual([{ recordId: a.id, label: 'Steuer', effects: [{ kind: 'set_fields', changes: [{ label: 'Status', before: 'Offen', after: 'Überfällig', changed: true }] }] }]);
    expect((await user.getRecord(APP, AUF, a.id))!.values[F.status]).toBe(S.offen);
    expect((await user.automationRuns(APP)).length).toBe(runsBefore);
  });

  it('geändert: letzte Einträge mit erfüllter Bedingung; Felder, neuer Eintrag mit Verweis, Webhook – nichts gesendet', async () => {
    const { designer, calls, create, auto } = await setup();
    await create({ [F.titel]: 'Offen bleibt', [F.status]: S.offen });
    const done = await create({ [F.titel]: 'Dach prüfen', [F.status]: S.erledigt });
    const p = unwrap(await designer.previewAutomation(APP, auto('aut_erledigt001')));
    expect(p.mode).toBe('sample');
    expect(p.scanned).toBe(2);
    expect(p.matched).toBe(1);
    const r = p.records[0]!;
    expect(r.label).toBe('Dach prüfen');
    expect(r.problem).toBeUndefined();
    expect(r.effects[0]).toEqual({ kind: 'set_fields', changes: [{ label: 'Erledigt am', before: '', after: '02.12.2026', changed: true }] });
    expect(r.effects[1]).toMatchObject({ kind: 'create_record', tableName: 'Protokoll', values: [{ label: 'Eintrag', value: 'Dach prüfen' }, { label: 'Zeit' }, { label: 'Aufgabe', value: 'Dach prüfen' }] });
    expect(r.effects[2]).toEqual({ kind: 'webhook', url: 'http://localhost:1880/forge/erledigt', allowed: true });
    expect(r.recordId).toBe(done.id);
    expect(calls).toEqual([]);
  });

  it('Probleme: Wert, an dem der Lauf scheitern würde; Entwurf mit unveröffentlichtem Feld; nur Designer', async () => {
    const { designer, user, create, auto } = await setup();
    await create({ [F.titel]: 'Leeren', [F.status]: S.erledigt });
    const a = auto('aut_erledigt001');
    // Besteht die Definitionsprüfung, scheitert aber am Datensatz: Pflichtfeld „Eintrag“ aus dem leeren „Fällig“
    a.actions = [{ kind: 'create_record', tableId: 'tbl_protokoll01', values: [{ fieldId: 'fld_eintrag0001', fromField: F.faellig }] }];
    const p = unwrap(await designer.previewAutomation(APP, a));
    expect(p.records[0]!.problem).toContain('Eintrag');
    expect(p.records[0]!.effects[0]!.kind).toBe('create_record');

    const leer = auto('aut_erledigt001');
    leer.actions = [{ kind: 'set_fields', values: [{ fieldId: F.titel, value: null }] }];
    const statisch = await designer.previewAutomation(APP, leer);
    expect(!statisch.ok && statisch.error.code).toBe('automation.preview_invalid');

    const neu = auto('aut_erledigt001');
    neu.actions = [{ kind: 'set_fields', values: [{ fieldId: 'fld_neuimentwurf', value: 'x' }] }];
    const bad = await designer.previewAutomation(APP, neu);
    expect(!bad.ok && bad.error.code).toBe('automation.preview_invalid');
    expect(!bad.ok && bad.error.message).toContain('erst veröffentlichen');
    const denied = await user.previewAutomation(APP, auto('aut_erledigt001'));
    expect(denied.ok).toBe(false);
  });
});
