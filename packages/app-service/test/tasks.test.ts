import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { ForgeService, taskBucket, taskDateValue } from '../src/index.ts';

/** Aufgaben zentral (ADR-0088): alle offenen Einträge der Aufgabenquellen, auch später und ohne Datum. */
describe('Aufgaben zentral: Einteilung (ADR-0088)', () => {
  it('überfällig, heute, Woche (bis heute + 7), später, ohne Datum; Jahreswechsel', () => {
    expect(taskBucket('2026-12-13', '2026-12-14')).toBe('overdue');
    expect(taskBucket('2026-12-14', '2026-12-14')).toBe('today');
    expect(taskBucket('2026-12-21', '2026-12-14')).toBe('week');
    expect(taskBucket('2026-12-22', '2026-12-14')).toBe('later');
    expect(taskBucket(null, '2026-12-14')).toBe('none');
    expect(taskBucket('2027-01-04', '2026-12-28')).toBe('week');
  });

  it('Datum für neue Aufgaben: Datum unverändert, Zeitpunkt um 9 Uhr Ortszeit, Ungültiges leer', () => {
    expect(taskDateValue('2026-12-20', 'date')).toBe('2026-12-20');
    expect(taskDateValue('2026-12-20', 'datetime')).toBe(new Date(2026, 11, 20, 9, 0).toISOString());
    expect(taskDateValue('2026-02-30', 'date')).toBeNull();
    expect(taskDateValue('20.12.2026', 'date')).toBeNull();
    expect(taskDateValue('', 'date')).toBeNull();
    expect(taskDateValue(null, 'datetime')).toBeNull();
  });
});

describe('Aufgaben zentral im Dienst (ADR-0088)', () => {
  async function setup() {
    const now = new Date(2026, 11, 14, 12, 0).getTime();
    const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => now } }));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const user = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const tpl = JSON.parse(readFileSync(new URL('../../../schema/templates/aufgaben.forgetemplate.json', import.meta.url), 'utf8'));
    const { appId } = unwrap(await user.installTemplate(tpl, { withData: false }));
    const t = (await user.getDefinition(appId)).tables[0]!;
    const id = (k: string) => t.fields.find((f) => f.key === k)!.id;
    const choice = (label: string) => t.fields.find((f) => f.key === 'status')!.options!.choices!.find((c) => c.label === label)!.id;
    const add = async (titel: string, faellig: string | null, status = 'Offen') => {
      const r = await user.execute({ type: 'record.create', appId, tableId: t.id, values: { [id('titel')]: titel, [id('status')]: choice(status), [id('faellig')]: faellig } });
      if (!r.ok) throw Error(r.error.message);
      return r.record!.id;
    };
    return { user, appId, t, id, add };
  }

  it('alle offenen Aufgaben nach Gruppen; Erledigtes fehlt; Abhaken mit Rückgängig', async () => {
    const { user, appId, t, id, add } = await setup();
    expect(await user.tasks()).toMatchObject({ today: '2026-12-14', sources: [], items: [], truncated: false });

    await add('Alt', '2026-12-01');
    const heute = await add('Heute', '2026-12-14');
    await add('Bald', '2026-12-21');
    await add('Später', '2027-03-01');
    await add('Schon erledigt', '2026-12-10', 'Erledigt');
    await add('Ohne Datum', null);
    unwrap(await user.updateNexusSettings({ due: [{ appId, tableId: t.id, dateFieldId: id('faellig'), doneFieldId: id('status') }] }));

    const o = await user.tasks();
    expect(o.sources).toEqual([{ appId, appName: 'Aufgaben', tableId: t.id, tableName: t.name, quick: true, dateType: 'date' }]);
    expect(o.items.map((i) => [i.label, i.bucket])).toEqual([['Alt', 'overdue'], ['Heute', 'today'], ['Bald', 'week'], ['Später', 'later'], ['Ohne Datum', 'none']]);
    expect(o.items.every((i) => i.canComplete)).toBe(true);

    const done = unwrap(await user.completeDue(appId, t.id, heute));
    expect((await user.tasks()).items.map((i) => i.label)).not.toContain('Heute');
    unwrap(await user.undo(done.txId));
    expect((await user.tasks()).items.map((i) => i.label)).toContain('Heute');
  });

  it('„+ Aufgabe“: mit und ohne Datum; nur in Aufgabenquellen (tasks.no_source); ungültiges Datum (tasks.date)', async () => {
    const { user, appId, t, id } = await setup();
    const none = await user.addTask(appId, t.id, 'Steuer machen', null);
    expect(!none.ok && none.error.code).toBe('tasks.no_source');
    unwrap(await user.updateNexusSettings({ due: [{ appId, tableId: t.id, dateFieldId: id('faellig'), doneFieldId: id('status') }] }));

    const a = unwrap(await user.addTask(appId, t.id, '  Steuer machen ', '2026-12-20'));
    expect((await user.getRecord(appId, t.id, a.recordId))?.values[id('faellig')]).toBe('2026-12-20');
    unwrap(await user.addTask(appId, t.id, 'Irgendwann', null));
    expect((await user.tasks()).items.map((i) => [i.label, i.bucket])).toEqual([['Steuer machen', 'week'], ['Irgendwann', 'none']]);

    const bad = await user.addTask(appId, t.id, 'X', '2026-02-30');
    expect(!bad.ok && bad.error.code).toBe('tasks.date');
    const empty = await user.addTask(appId, t.id, '   ', null);
    expect(!empty.ok && empty.error.code).toBe('quick.empty');
    unwrap(await user.undo(a.txId));
    expect((await user.tasks()).items.map((i) => i.label)).toEqual(['Irgendwann']);
  });
});
