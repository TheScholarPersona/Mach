import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { journalOfTx, openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import type { HttpRequest } from '@forge/ports';
import { ForgeService, isDue } from '../src/index.ts';

const APP = 'app_aufgaben0001';
const AUF = 'tbl_aufgaben0001';
const PROT = 'tbl_protokoll01';
const F = { titel: 'fld_titel000001', status: 'fld_status00001', faellig: 'fld_faellig0001', erledigt: 'fld_erledigt001', eintrag: 'fld_eintrag0001', zeit: 'fld_zeit0000001', aufgabe: 'fld_aufgabe0001' };
const S = { offen: 'opt_offen000001', erledigt: 'opt_erledigt001', ueber: 'opt_ueberfaell1' };

function definition(edit?: (d: AppDefinition) => void): AppDefinition {
  const d: AppDefinition = JSON.parse(readFileSync(new URL('../../definition/test/fixtures/v1/automationen.forge.json', import.meta.url), 'utf8'));
  edit?.(d);
  return d;
}

/** Ortszeit (die Automationen rechnen in der Zeitzone der Laufzeit) – Tests laufen so in jeder Zeitzone. */
const local = (d: number, h: number, mi = 0, month = 12) => new Date(2026, month - 1, d, h, mi).getTime();

async function setup(opts: { def?: AppDefinition; status?: number; start?: number } = {}) {
  const now = { t: opts.start ?? local(2, 10) };
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => now.t } }));
  const calls: HttpRequest[] = [];
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000'), http: { request: async (r) => (calls.push(r), { status: opts.status ?? 200, contentType: 'application/json', text: '{}' }) } });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(opts.def ?? definition()));
  const create = async (values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId: APP, tableId: AUF, values: values as never });
    if (!r.ok) throw new Error(r.error.message);
    await user.automationsIdle();
    return (await user.getRecord(APP, AUF, r.record!.id))!;
  };
  const update = async (id: string, patch: Record<string, unknown>) => {
    const cur = (await user.getRecord(APP, AUF, id))!;
    const r = await user.execute({ type: 'record.update', appId: APP, tableId: AUF, recordId: id, patch: patch as never, expectedVersion: cur.version });
    if (!r.ok) throw new Error(r.error.message);
    await user.automationsIdle();
    return (await user.getRecord(APP, AUF, id))!;
  };
  const protokoll = async () => (await user.query(APP, { tableId: PROT })).records;
  return { ws, svc, now, calls, designer, user, create, update, protokoll };
}

describe('Automationen (ADR-0051)', () => {
  it('angelegt: setzt den Status, wenn er leer ist – nicht, wenn er angegeben wurde', async () => {
    const { create } = await setup();
    expect((await create({ [F.titel]: 'A' })).values[F.status]).toBe(S.offen);
    expect((await create({ [F.titel]: 'B', [F.status]: S.erledigt })).values[F.status]).toBe(S.erledigt);
  });

  it('geändert: Felder setzen, Eintrag anlegen, Webhook – Akteur im Journal, Protokoll mit Transaktionen', async () => {
    const { ws, user, create, update, protokoll, calls } = await setup();
    const a = await create({ [F.titel]: 'Dach prüfen' });
    const done = await update(a.id, { [F.status]: S.erledigt });
    expect(done.values[F.erledigt]).toBe('2026-12-02');
    const p = await protokoll();
    expect(p.map((r) => [r.values[F.eintrag], r.values[F.aufgabe], r.values[F.zeit]])).toEqual([['Dach prüfen', a.id, new Date(local(2, 10)).toISOString()]]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://localhost:1880/forge/erledigt');
    const body = JSON.parse(calls[0]!.body!);
    expect(body).toMatchObject({ event: 'record_updated', automation: { id: 'aut_erledigt001' }, table: { key: 'aufgaben' }, record: { id: a.id, values: { titel: 'Dach prüfen', status: 'Erledigt', erledigt_am: '2026-12-02' } } });
    const [run] = await user.automationRuns(APP);
    expect(run).toMatchObject({ automationId: 'aut_erledigt001', ok: true, records: 1, label: 'Dach prüfen', trigger: 'record_updated' });
    expect(run!.txIds).toHaveLength(2);
    const journal = await ws.storage.transaction((tx) => journalOfTx(tx, run!.txIds[0]!), 'read');
    expect(journal[0]!.actor).toBe('automation:aut_erledigt001');
  });

  it('löst nur beim Übergang aus, nur auf beobachtete Felder, nie auf eigene Änderungen und nicht beim Import', async () => {
    const { user, create, update, protokoll, calls } = await setup();
    const a = await create({ [F.titel]: 'X' }); // Status „Offen“ kam von einer Automation – löst keine weitere aus
    await update(a.id, { [F.titel]: 'X2' }); // nicht beobachtetes Feld
    expect(await protokoll()).toHaveLength(0);
    await update(a.id, { [F.status]: S.erledigt });
    await update(a.id, { [F.titel]: 'X3' });
    await update(a.id, { [F.status]: S.erledigt }); // keine Änderung
    expect(await protokoll()).toHaveLength(1);
    await update(a.id, { [F.status]: S.offen });
    await update(a.id, { [F.status]: S.erledigt }); // erneuter Übergang
    expect(await protokoll()).toHaveLength(2);
    unwrap(await user.importData(APP, [{ titel: 'Import', status: 'Erledigt' }], { mode: 'add', target: 'aufgaben' }));
    await user.automationsIdle();
    expect(await protokoll()).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });

  it('Fehler werden protokolliert; was davor geschah, lässt sich über die Transaktionen des Laufs zurücknehmen', async () => {
    const { user, create, update, protokoll } = await setup({ status: 500 });
    const a = await create({ [F.titel]: 'Y' });
    await update(a.id, { [F.status]: S.erledigt });
    const [run] = await user.automationRuns(APP);
    expect(run).toMatchObject({ ok: false, message: 'Webhook: http://localhost:1880 antwortet mit 500' });
    expect(await protokoll()).toHaveLength(1);
    for (const tx of [...run!.txIds].reverse()) unwrap(await user.undo(tx));
    expect(await protokoll()).toHaveLength(0);
    expect((await user.getRecord(APP, AUF, a.id))!.values[F.erledigt] ?? null).toBeNull();
  });

  it('Webhook an nicht freigegebene Adresse wird abgelehnt', async () => {
    const { user, create, update, calls } = await setup({ def: definition((d) => ((d.automations![0]!.actions[2] as { url: string }).url = 'https://hooks.example.org/x')) });
    const a = await create({ [F.titel]: 'Z' });
    await update(a.id, { [F.status]: S.erledigt });
    expect((await user.automationRuns(APP))[0]!.message).toMatch(/hooks\.example\.org ist nicht freigegeben/);
    expect(calls).toHaveLength(0);
  });

  it('zeitgesteuert: täglich ab der Uhrzeit einmal, Bedingung mit relativem Datum; von Hand nur als Designer', async () => {
    const { now, user, designer, create } = await setup({ def: definition((d) => delete d.automations![1]!.enabled), start: local(2, 5) });
    const alt = await create({ [F.titel]: 'Alt', [F.faellig]: '2026-11-30' });
    const neu = await create({ [F.titel]: 'Neu', [F.faellig]: '2026-12-10' });
    expect(await user.runDueAutomations()).toEqual([]); // vor 06:30
    now.t = local(2, 6, 31);
    const runs = await user.runDueAutomations();
    expect(runs.map((r) => [r.automationId, r.records, r.ok])).toEqual([['aut_ueberfaell1', 1, true]]);
    expect((await user.getRecord(APP, AUF, alt.id))!.values[F.status]).toBe(S.ueber);
    expect((await user.getRecord(APP, AUF, neu.id))!.values[F.status]).toBe(S.offen);
    now.t = local(2, 20);
    expect(await user.runDueAutomations()).toEqual([]); // heute schon gelaufen
    expect((await user.runAutomationNow(APP, 'aut_ueberfaell1')).ok).toBe(false); // nur Designer
    const manual = unwrap(await designer.runAutomationNow(APP, 'aut_ueberfaell1'));
    expect([manual.trigger, manual.records, manual.message]).toEqual(['manual', 0, 'Kein Eintrag erfüllt die Bedingung']);
    expect((await designer.runAutomationNow(APP, 'aut_erledigt001')).ok).toBe(false);
  });

  it('ausgeschaltete Automationen laufen nicht', async () => {
    const { create, protokoll, update } = await setup({ def: definition((d) => (d.automations![0]!.enabled = false)) });
    const a = await create({ [F.titel]: 'Q' });
    await update(a.id, { [F.status]: S.erledigt });
    expect(await protokoll()).toHaveLength(0);
  });

  it('Fälligkeit: stündlich je Stunde, täglich ab Uhrzeit einmal am Tag, Verpasstes einmal nachholen', () => {
    const hour = { kind: 'schedule', every: 'hour' } as const;
    const day = { kind: 'schedule', every: 'day', at: '06:30' } as const;
    expect(isDue(hour, null, local(2, 10, 15))).toBe(true);
    expect(isDue(hour, local(2, 10, 1), local(2, 10, 59))).toBe(false);
    expect(isDue(hour, local(2, 10, 59), local(2, 11, 0))).toBe(true);
    expect(isDue(day, null, local(2, 6, 29))).toBe(false);
    expect(isDue(day, null, local(2, 6, 30))).toBe(true);
    expect(isDue(day, local(2, 6, 30), local(2, 23))).toBe(false);
    expect(isDue(day, local(2, 5), local(2, 7))).toBe(true); // vorher von Hand gelaufen
    expect(isDue(day, local(20, 6, 30, 11), local(2, 9))).toBe(true); // lange geschlossen: einmal
    expect(isDue({ kind: 'record_created' }, null, local(2, 9))).toBe(false);
  });
});
