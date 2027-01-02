import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { journalOfTx, openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import type { HttpRequest } from '@forge/ports';
import { checkDefinitionFormulas } from '@forge/formula';
import { DATE_CATCH_UP_DAYS, dateReachedWhere, ForgeService, isDue } from '../src/index.ts';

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

async function setup(opts: { def?: AppDefinition; status?: number; start?: number; answer?: Promise<void> } = {}) {
  const now = { t: opts.start ?? local(2, 10) };
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => now.t } }));
  const calls: HttpRequest[] = [];
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000'), http: { request: async (r) => (calls.push(r), await opts.answer, { status: opts.status ?? 200, contentType: 'application/json', text: '{}' }) } });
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

  it('gleichzeitiges Installieren einer App löst Automationen anderer Änderungen nicht doppelt aus (ADR-0113)', async () => {
    const { designer, user, create, protokoll, calls } = await setup();
    const other = JSON.parse(readFileSync(new URL('../../../schema/templates/lifeos.forgetemplate.json', import.meta.url), 'utf8')) as { definition: unknown };
    const a = await create({ [F.titel]: 'Dach prüfen' });
    const [installed, changed] = await Promise.all([
      designer.installApp(other.definition),
      user.execute({ type: 'record.update', appId: APP, tableId: AUF, recordId: a.id, patch: { [F.status]: S.erledigt } as never, expectedVersion: a.version }),
    ]);
    expect([installed.ok, changed.ok]).toEqual([true, true]);
    await user.automationsIdle();
    expect(calls).toHaveLength(1);
    expect(await protokoll()).toHaveLength(1);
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

  it('Rückgängig nimmt zurück, was eine Automation darauf am selben Eintrag ergänzt hat; spätere Änderungen von Hand sperren es (ADR-0116)', async () => {
    const { user, create, update, protokoll } = await setup();
    const a = await create({ [F.titel]: 'Dach prüfen' });
    const done = async () => {
      const cur = (await user.getRecord(APP, AUF, a.id))!;
      const r = await user.execute({ type: 'record.update', appId: APP, tableId: AUF, recordId: a.id, patch: { [F.status]: S.erledigt } as never, expectedVersion: cur.version });
      if (!r.ok) throw new Error(r.error.message);
      await user.automationsIdle();
      return r.txId;
    };
    const tx = await done();
    expect((await user.getRecord(APP, AUF, a.id))!.values[F.erledigt]).toBe('2026-12-02');
    unwrap(await user.undo(tx));
    const back = (await user.getRecord(APP, AUF, a.id))!;
    expect([back.values[F.status], back.values[F.erledigt] ?? null, back.values[F.titel]]).toEqual([S.offen, null, 'Dach prüfen']);
    expect(await protokoll()).toHaveLength(1); // ein angelegter Eintrag in einer anderen Tabelle bleibt
    const twice = await user.undo(tx);
    expect(!twice.ok && twice.error.code).toBe('undo.already');

    const again = await done();
    await update(a.id, { [F.titel]: 'Dach und Keller prüfen' });
    const conflict = await user.undo(again);
    expect(!conflict.ok && conflict.error.code).toBe('undo.conflict');
    expect((await user.getRecord(APP, AUF, a.id))!.values[F.status]).toBe(S.erledigt);
  });

  it('Rückgängig nach dem Anlegen, obwohl eine Automation den neuen Eintrag ergänzt hat (ADR-0116)', async () => {
    const { user } = await setup();
    const r = await user.execute({ type: 'record.create', appId: APP, tableId: AUF, values: { [F.titel]: 'Neu' } as never });
    if (!r.ok) throw new Error(r.error.message);
    await user.automationsIdle();
    expect((await user.getRecord(APP, AUF, r.record!.id))!.values[F.status]).toBe(S.offen);
    unwrap(await user.undo(r.txId));
    expect(await user.getRecord(APP, AUF, r.record!.id)).toBeNull();
  });

  it('Rückgängig wartet auf eine Automation, die noch auf die Änderung reagiert (ADR-0116)', async () => {
    let answer = () => {};
    const { user, create, calls } = await setup({ answer: new Promise((r) => (answer = r)) });
    const a = await create({ [F.titel]: 'Dach prüfen' });
    const r = await user.execute({ type: 'record.update', appId: APP, tableId: AUF, recordId: a.id, patch: { [F.status]: S.erledigt } as never, expectedVersion: a.version });
    if (!r.ok) throw new Error(r.error.message);
    while (!calls.length) await new Promise((next) => setTimeout(next, 5)); // Felder gesetzt, der Webhook antwortet noch nicht
    const undo = user.undo(r.txId);
    answer();
    unwrap(await undo);
    expect((await user.getRecord(APP, AUF, a.id))!.values[F.status]).toBe(S.offen);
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

  describe('Datum erreicht, Werte rechnen, Hinweis (ADR-0071)', () => {
    const frist = (edit?: (a: NonNullable<AppDefinition['automations']>[number]) => void) =>
      definition((d) => {
        const a: NonNullable<AppDefinition['automations']>[number] = {
          id: 'aut_frist000001',
          name: 'Frist naht',
          tableId: AUF,
          trigger: { kind: 'date_reached', fieldId: F.faellig, offsetDays: -3, at: '08:00' },
          actions: [
            { kind: 'notify', message: 'Frist in 3 Tagen' },
            {
              kind: 'set_fields',
              values: [
                { fieldId: F.erledigt, formula: { source: 'DATEADD([Fällig]; 7)', ast: { fn: 'DATEADD', args: [{ field: F.faellig }, { lit: 7 }] } } },
                { fieldId: F.titel, formula: { source: '[Titel] & " (bald fällig)"', ast: { op: '&', args: [{ field: F.titel }, { lit: ' (bald fällig)' }] } } },
              ],
            },
          ],
        };
        edit?.(a);
        d.automations!.push(a);
      });

    it('läuft ab der Uhrzeit für Einträge, deren Datum minus 3 Tage erreicht ist; einmal je Tag, Verpasstes nachholen', async () => {
      const { now, user, create } = await setup({ def: frist(), start: local(2, 7) });
      const a = await create({ [F.titel]: 'A', [F.faellig]: '2026-12-05' });
      const b = await create({ [F.titel]: 'B', [F.faellig]: '2026-12-06' });
      const c = await create({ [F.titel]: 'C', [F.faellig]: '2026-12-04' }); // schon vorbei, als die Automation begann
      expect(await user.runDueAutomations()).toEqual([]); // vor 08:00
      now.t = local(2, 8, 1);
      const [run] = await user.runDueAutomations();
      expect([run!.automationId, run!.trigger, run!.records, run!.ok, run!.message]).toEqual(['aut_frist000001', 'date_reached', 1, true, '1× Felder gesetzt, 1× Hinweis']);
      const ra = (await user.getRecord(APP, AUF, a.id))!;
      expect([ra.values[F.titel], ra.values[F.erledigt]]).toEqual(['A (bald fällig)', '2026-12-12']);
      expect(await user.runDueAutomations()).toEqual([]); // heute schon gelaufen
      // CUONG OS war vom 3. bis 4. geschlossen: am 5. werden die Tage 3–5 nachgeholt (Fällig 6.–8.) → B, nicht C
      now.t = local(5, 9);
      const [late] = await user.runDueAutomations();
      expect(late!.records).toBe(1);
      expect((await user.getRecord(APP, AUF, b.id))!.values[F.titel]).toBe('B (bald fällig)');
      expect((await user.getRecord(APP, AUF, c.id))!.values[F.titel]).toBe('C');
      const notices = await user.automationNotices();
      expect(notices.map((n) => [n.label, n.message, n.read, n.recordId])).toEqual([
        ['B', 'Frist in 3 Tagen', false, b.id],
        ['A', 'Frist in 3 Tagen', false, a.id],
      ]);
      expect(await user.automationNotices('app_andere00001')).toEqual([]);
      expect(await user.markNoticesRead([notices[0]!.id])).toBe(1);
      expect(await user.markNoticesRead()).toBe(0);
      expect((await user.automationNotices()).every((n) => n.read)).toBe(true);
    });

    it('von Hand: die Einträge, deren Datum heute erreicht ist; Hinweis mit dem Namen zum Zeitpunkt der Aktion', async () => {
      const { user, designer, create } = await setup({ def: frist(), start: local(2, 7) });
      await create({ [F.titel]: 'A', [F.faellig]: '2026-12-05' });
      await create({ [F.titel]: 'D', [F.faellig]: '2026-12-09' });
      const manual = unwrap(await designer.runAutomationNow(APP, 'aut_frist000001'));
      expect([manual.trigger, manual.records]).toEqual(['manual', 1]);
      expect((await user.automationNotices()).map((n) => n.label)).toEqual(['A']);
    });

    it('Rechenergebnis passt nicht ins Zielfeld: Fehler im Protokoll, nichts geändert', async () => {
      const def = frist((a) => (a.actions = [{ kind: 'set_fields', values: [{ fieldId: F.erledigt, formula: { source: 'x', ast: { fn: 'DATEADD', args: [{ field: F.faellig }, { lit: '1.5', kind: 'decimal' }] } } }] }]));
      const { now, user, create } = await setup({ def, start: local(2, 7) });
      const a = await create({ [F.titel]: 'A', [F.faellig]: '2026-12-05' });
      now.t = local(2, 9);
      const [run] = await user.runDueAutomations();
      expect(run!.ok).toBe(false);
      expect(run!.message).toContain('„Erledigt am“');
      expect((await user.getRecord(APP, AUF, a.id))!.values[F.erledigt] ?? null).toBeNull();
    });

    it('Typprüfung der Formeln beim Veröffentlichen (Text in ein Datumsfeld)', () => {
      const def = frist((a) => (a.actions = [{ kind: 'set_fields', values: [{ fieldId: F.erledigt, formula: { source: '[Titel]', ast: { field: F.titel } } }] }]));
      expect(checkDefinitionFormulas(def).map((i) => [i.code, i.path])).toEqual([['formula.result_type', '/automations/3/actions/0/values/0/formula/ast']]);
      expect(checkDefinitionFormulas(frist())).toEqual([]);
    });

    it('Zeitfenster: erster Lauf nur heute, danach seit dem letzten Lauf, höchstens 31 Tage nachholen', () => {
      const a = frist().automations![3]!;
      const range = (today: string, last: string | null) => {
        const w = dateReachedWhere(a, today, last) as { args: { value: string }[] } | null;
        return w && [w.args[0]!.value, w.args[1]!.value];
      };
      expect(range('2026-12-02', null)).toEqual(['2026-12-05', '2026-12-05']);
      expect(range('2026-12-05', '2026-12-02')).toEqual(['2026-12-06', '2026-12-08']);
      expect(range('2026-12-05', '2026-12-05')).toBeNull();
      expect(range('2026-12-31', '2026-01-01')).toEqual([`2026-12-04`, '2027-01-03']);
      expect(DATE_CATCH_UP_DAYS).toBe(31);
      expect(isDue(a.trigger, null, local(2, 7, 59))).toBe(false);
      expect(isDue(a.trigger, null, local(2, 8))).toBe(true);
    });
  });
});
