import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import type { HttpRequest } from '@forge/ports';
import { ForgeService } from '../src/index.ts';

const APP = 'app_aufgaben0001';
const AUF = 'tbl_aufgaben0001';
const PROT = 'tbl_protokoll01';
const F = { titel: 'fld_titel000001', status: 'fld_status00001', faellig: 'fld_faellig0001', erledigt: 'fld_erledigt001' };
const S = { offen: 'opt_offen000001', erledigt: 'opt_erledigt001', ueber: 'opt_ueberfaell1' };
const local = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();

/** Beispiel-App „Aufgaben“ mit Freigabe an „Erledigt“ und an der (eingeschalteten) zeitgesteuerten Automation. */
async function setup() {
  const def: AppDefinition = JSON.parse(readFileSync(new URL('../../definition/test/fixtures/v1/automationen.forge.json', import.meta.url), 'utf8'));
  for (const a of def.automations!) {
    if (a.id === 'aut_erledigt001' || a.id === 'aut_ueberfaell1') a.approval = true;
    if (a.id === 'aut_ueberfaell1') delete a.enabled;
  }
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
  const setStatus = async (id: string, status: string) => {
    const rec = (await user.getRecord(APP, AUF, id))!;
    const r = await user.execute({ type: 'record.update', appId: APP, tableId: AUF, recordId: id, patch: { [F.status]: status } as never, expectedVersion: rec.version });
    if (!r.ok) throw new Error(r.error.message);
    await user.automationsIdle();
  };
  const protocol = async () => (await user.query(APP, { tableId: PROT })).records.length;
  return { designer, user, calls, create, setStatus, protocol };
}

describe('Automationen: Freigaben (ADR-0093)', () => {
  it('geändert: Lauf wartet statt zu wirken, einmal je Eintrag; Freigeben führt mit aktuellen Werten aus', async () => {
    const { designer, user, calls, create, setStatus, protocol } = await setup();
    const rec = await create({ [F.titel]: 'Dach prüfen' });
    await setStatus(rec.id, S.erledigt);
    expect((await user.getRecord(APP, AUF, rec.id))!.values[F.erledigt] ?? null).toBeNull();
    expect(await protocol()).toBe(0);
    expect(calls).toHaveLength(0);
    let waiting = await user.automationApprovals(APP);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ automationId: 'aut_erledigt001', trigger: 'record_updated', recordIds: [rec.id], label: 'Dach prüfen' });
    // erneut ausgelöst: weiter nur ein wartender Lauf
    await setStatus(rec.id, S.offen);
    await setStatus(rec.id, S.erledigt);
    waiting = await user.automationApprovals(APP);
    expect(waiting).toHaveLength(1);

    expect((await user.approveAutomation(waiting[0]!.id)).ok).toBe(false); // nur Designer
    const run = unwrap(await designer.approveAutomation(waiting[0]!.id));
    expect(run.ok).toBe(true);
    expect(run.message).toMatch(/^Freigegeben: /);
    expect(run.txIds.length).toBeGreaterThan(0);
    expect((await user.getRecord(APP, AUF, rec.id))!.values[F.erledigt]).toBe('2026-12-02');
    expect(await protocol()).toBe(1);
    expect(calls).toHaveLength(1);
    expect(await user.automationApprovals()).toEqual([]);
    expect((await user.automationRuns(APP))[0]).toMatchObject({ automationId: 'aut_erledigt001', message: run.message });
  });

  it('Verwerfen ändert nichts; trifft die Bedingung nicht mehr zu, entfällt der Eintrag; unbekannte Freigabe abgelehnt', async () => {
    const { designer, user, calls, create, setStatus, protocol } = await setup();
    const a = await create({ [F.titel]: 'Steuer' });
    await setStatus(a.id, S.erledigt);
    const [x] = await user.automationApprovals();
    const rejected = unwrap(await designer.rejectAutomation(x!.id));
    expect(rejected).toMatchObject({ ok: true, message: 'Verworfen – nicht ausgeführt', txIds: [] });
    expect(await user.automationApprovals()).toEqual([]);
    expect(await protocol()).toBe(0);

    const b = await create({ [F.titel]: 'Garten' });
    await setStatus(b.id, S.erledigt);
    const [y] = await user.automationApprovals();
    await setStatus(b.id, S.offen); // inzwischen wieder offen
    const run = unwrap(await designer.approveAutomation(y!.id));
    expect(run.records).toBe(0);
    expect(run.message).toContain('kein Eintrag erfüllt die Bedingung');
    expect(await protocol()).toBe(0);
    expect(calls).toHaveLength(0);

    const missing = await designer.approveAutomation(y!.id); // schon erledigt
    expect(!missing.ok && missing.error.code).toBe('automation.approval_missing');
  });

  it('zeitgesteuert: ein wartender Lauf mit allen passenden Einträgen, ersetzt den vorigen; „Jetzt ausführen“ wirkt sofort', async () => {
    const { designer, user, create } = await setup();
    const steuer = await create({ [F.titel]: 'Steuer', [F.faellig]: '2026-11-30', [F.status]: S.offen });
    const alt = await create({ [F.titel]: 'Alt', [F.faellig]: '2026-11-01', [F.status]: S.offen });
    await create({ [F.titel]: 'Später', [F.faellig]: '2026-12-05', [F.status]: S.offen });
    expect(await user.runDueAutomations()).toEqual([]);
    const waiting = (await user.automationApprovals()).filter((x) => x.automationId === 'aut_ueberfaell1');
    expect(waiting).toHaveLength(1);
    expect(new Set(waiting[0]!.recordIds)).toEqual(new Set([steuer.id, alt.id]));
    expect((await user.getRecord(APP, AUF, steuer.id))!.values[F.status]).toBe(S.offen);

    const run = unwrap(await designer.approveAutomation(waiting[0]!.id));
    expect(run).toMatchObject({ ok: true, records: 2, trigger: 'schedule' });
    expect((await user.getRecord(APP, AUF, steuer.id))!.values[F.status]).toBe(S.ueber);
    expect((await user.getRecord(APP, AUF, alt.id))!.values[F.status]).toBe(S.ueber);

    const neu = await create({ [F.titel]: 'Neu', [F.faellig]: '2026-11-15', [F.status]: S.offen });
    const manual = unwrap(await designer.runAutomationNow(APP, 'aut_ueberfaell1'));
    expect(manual).toMatchObject({ ok: true, records: 1, trigger: 'manual' });
    expect((await user.getRecord(APP, AUF, neu.id))!.values[F.status]).toBe(S.ueber);
    expect((await user.automationApprovals()).filter((x) => x.automationId === 'aut_ueberfaell1')).toEqual([]);
  });
});
