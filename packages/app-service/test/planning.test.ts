import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { ForgeService, readPlanning, rescheduleValue, weekStart, withFocus } from '../src/index.ts';

/** Planung (ADR-0096): Tag und Woche, Fokus, Verschieben. */
describe('Planung: reine Hilfen (ADR-0096)', () => {
  it('Wochenbeginn Montag, auch über den Jahreswechsel; Verschieben behält die Uhrzeit', () => {
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
    expect(rescheduleValue('2026-12-01', '2026-12-18', 'date')).toBe('2026-12-18');
    expect(rescheduleValue(new Date(2026, 11, 1, 14, 30).toISOString(), '2026-12-18', 'datetime')).toBe(new Date(2026, 11, 18, 14, 30).toISOString());
    expect(rescheduleValue(null, '2026-12-18', 'datetime')).toBe(new Date(2026, 11, 18, 9, 0).toISOString());
    expect(rescheduleValue('2026-12-01', null, 'date')).toBeNull();
  });

  it('Fokus: höchstens drei, ohne Doppelte; alte Tage fallen nach 14 Tagen weg; Ungültiges wird ignoriert', () => {
    const r = (n: number) => ({ appId: 'a', tableId: 't', recordId: `r${n}` });
    expect(readPlanning({ focus: { '2026-12-14': [r(1), r(1), r(2), r(3), r(4)], 'gestern': [r(1)], '2026-12-15': [{ appId: 'a' }] } })).toEqual({ focus: { '2026-12-14': [r(1), r(2), r(3)] } });
    const p = withFocus({ focus: { '2026-11-01': [r(1)], '2026-12-10': [r(2)] } }, '2026-12-14', [r(3)], '2026-12-14');
    expect(p).toEqual({ focus: { '2026-12-10': [r(2)], '2026-12-14': [r(3)] } });
    expect(withFocus(p, '2026-12-14', [], '2026-12-14')).toEqual({ focus: { '2026-12-10': [r(2)] } });
  });
});

describe('Planung im Dienst (ADR-0096)', () => {
  async function setup() {
    const now = new Date(2026, 11, 16, 12, 0).getTime(); // Mittwoch
    const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => now } }));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const user = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const tpl = JSON.parse(readFileSync(new URL('../../../schema/templates/aufgaben.forgetemplate.json', import.meta.url), 'utf8'));
    const { appId } = unwrap(await user.installTemplate(tpl, { withData: false }));
    const termine = unwrap(await user.installTemplate(tpl, { withData: false, name: 'Termine' })).appId;
    const t = (await user.getDefinition(appId)).tables[0]!;
    const tt = (await user.getDefinition(termine)).tables[0]!;
    const id = (k: string) => t.fields.find((f) => f.key === k)!.id;
    const tid = (k: string) => tt.fields.find((f) => f.key === k)!.id;
    const choice = (label: string) => t.fields.find((f) => f.key === 'status')!.options!.choices!.find((c) => c.label === label)!.id;
    const add = async (titel: string, faellig: string | null, status = 'Offen') => {
      const r = await user.execute({ type: 'record.create', appId, tableId: t.id, values: { [id('titel')]: titel, [id('status')]: choice(status), [id('faellig')]: faellig } });
      if (!r.ok) throw Error(r.error.message);
      return r.record!.id;
    };
    const tr = await user.execute({ type: 'record.create', appId: termine, tableId: tt.id, values: { [tid('titel')]: 'Zahnarzt', [tid('faellig')]: '2026-12-17' } });
    if (!tr.ok) throw Error(tr.error.message);
    const termin = { record: tr.record! };
    unwrap(await user.updateNexusSettings({
      due: [{ appId, tableId: t.id, dateFieldId: id('faellig'), doneFieldId: id('status') }],
      calendar: [{ appId, tableId: t.id, startFieldId: id('faellig') }, { appId: termine, tableId: tt.id, startFieldId: tid('faellig') }],
    }));
    return { user, appId, t, id, add, termine, tt, termin };
  }

  it('Woche: Termine ohne Aufgaben-Doppel, Aufgaben je Tag, Überfälliges, ohne Datum, erledigt/geplant', async () => {
    const { user, appId, t, add, termine } = await setup();
    await add('Alt', '2026-12-10');
    await add('Mittwoch', '2026-12-16');
    await add('Freitag', '2026-12-18');
    await add('Montag erledigt', '2026-12-14', 'Erledigt');
    await add('Irgendwann', null);
    await add('Nächste Woche', '2026-12-22');
    const o = unwrap(await user.planning('2026-12-14', 7));
    expect(o).toMatchObject({ today: '2026-12-16', from: '2026-12-14', to: '2026-12-20', progress: { done: 1, planned: 3 } });
    expect(o.days.map((d) => d.day)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
    expect(o.days.map((d) => d.tasks.map((x) => x.label))).toEqual([[], [], ['Mittwoch'], [], ['Freitag'], [], []]);
    expect(o.days[3]!.events.map((e) => [e.label, e.appId])).toEqual([['Zahnarzt', termine]]);
    expect(o.days.flatMap((d) => d.events).every((e) => e.tableId !== t.id)).toBe(true);
    expect(o.overdue.map((x) => x.label)).toEqual(['Alt']);
    expect(o.unplanned.map((x) => x.label)).toEqual(['Irgendwann']);
    expect(o.sources.map((s) => s.appId)).toEqual([appId]);
    const bad = await user.planning('2026-12-14', 3 as 7);
    expect(!bad.ok && bad.error.code).toBe('planning.range');
  });

  it('Verschieben auf einen Tag und ohne Datum, mit Rückgängig; nur in Aufgabenquellen', async () => {
    const { user, appId, t, id, add, termine, tt, termin } = await setup();
    const alt = await add('Alt', '2026-12-10');
    unwrap(await user.rescheduleTask(appId, t.id, alt, '2026-12-16'));
    expect((await user.getRecord(appId, t.id, alt))?.values[id('faellig')]).toBe('2026-12-16');
    expect(unwrap(await user.planning('2026-12-16', 1)).days[0]!.tasks.map((x) => x.label)).toEqual(['Alt']);
    const n = unwrap(await user.rescheduleTask(appId, t.id, alt, null));
    expect(unwrap(await user.planning('2026-12-16', 1)).unplanned.map((x) => x.label)).toEqual(['Alt']);
    unwrap(await user.undo(n.txId));
    expect((await user.getRecord(appId, t.id, alt))?.values[id('faellig')]).toBe('2026-12-16');
    const notSource = await user.rescheduleTask(termine, tt.id, termin.record.id, '2026-12-18');
    expect(!notSource.ok && notSource.error.code).toBe('tasks.no_source');
    const badDay = await user.rescheduleTask(appId, t.id, alt, '2026-02-30');
    expect(!badDay.ok && badDay.error.code).toBe('tasks.date');
  });

  it('Fokus des Tages: höchstens drei, mit Erledigt-Status; gelöschte Einträge entfallen', async () => {
    const { user, appId, t, add, termine, tt, termin } = await setup();
    const a = await add('A', '2026-12-16');
    const b = await add('B', null);
    const c = await add('C', '2026-12-01', 'Erledigt');
    const ref = (recordId: string) => ({ appId, tableId: t.id, recordId });
    const f = unwrap(await user.setPlanFocus('2026-12-16', [ref(a), ref(b), { appId: termine, tableId: tt.id, recordId: termin.record.id }]));
    expect(f.map((x) => [x.label, x.done, x.canComplete])).toEqual([['A', false, true], ['B', false, true], ['Zahnarzt', false, false]]);
    const four = await user.setPlanFocus('2026-12-16', [ref(a), ref(b), ref(c), ref(a)]);
    expect(!four.ok && four.error.code).toBe('planning.focus_max');
    unwrap(await user.setPlanFocus('2026-12-17', [ref(c)]));
    const week = unwrap(await user.planning('2026-12-14', 7));
    expect(week.days[2]!.focus.map((x) => x.label)).toEqual(['A', 'B', 'Zahnarzt']);
    expect(week.days[3]!.focus.map((x) => [x.label, x.done])).toEqual([['C', true]]);
    const del = await user.execute({ type: 'record.delete', appId, tableId: t.id, recordId: b });
    expect(del.ok).toBe(true);
    expect(unwrap(await user.planning('2026-12-16', 1)).days[0]!.focus.map((x) => x.label)).toEqual(['A', 'Zahnarzt']);
    unwrap(await user.setPlanFocus('2026-12-16', []));
    expect(unwrap(await user.planning('2026-12-16', 1)).days[0]!.focus).toEqual([]);
    const missing = await user.setPlanFocus('2026-12-16', [ref('01aaaaaa-0000-7000-8000-000000000000')]);
    expect(!missing.ok && missing.error.code).toBe('record.not_found');
  });
});
