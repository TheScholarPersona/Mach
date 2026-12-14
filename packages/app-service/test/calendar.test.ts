import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { addField, startDraft } from '@forge/studio-core';
import { ForgeService, calendarRangeProblem, dayBound, eventEnd, readCalendarSources } from '../src/index.ts';

/** Kalender über alle Apps (ADR-0089). */
describe('Kalender über alle Apps: reine Hilfen (ADR-0089)', () => {
  it('Zeitraum prüfen, Grenzen für Datum und Zeitpunkt, Ende eines Eintrags', () => {
    expect(calendarRangeProblem('2026-11-30', '2027-01-10')).toBeNull();
    expect(calendarRangeProblem('2026-12-10', '2026-12-01')).toMatch(/vor dem Beginn/);
    expect(calendarRangeProblem('2026-01-01', '2026-12-31')).toMatch(/Höchstens 62 Tage/);
    expect(calendarRangeProblem('2026-02-30', '2026-03-01')).toBe('Ungültiger Zeitraum');
    expect(dayBound('2026-12-14', 'date')).toBe('2026-12-14');
    expect(dayBound('2026-12-14', 'datetime')).toBe(new Date(2026, 11, 14).toISOString());
    expect(eventEnd('2026-12-14', null)).toBe('2026-12-14');
    expect(eventEnd('2026-12-14', '2026-12-10')).toBe('2026-12-14');
    expect(eventEnd('2026-12-14', '2026-12-16')).toBe('2026-12-16');
    expect(eventEnd('2026-01-01', '2030-01-01')).toBe('2027-01-02');
  });

  it('gespeicherte Quellen tolerant lesen; fehlend = null (Aufgabenquellen gelten)', () => {
    expect(readCalendarSources(undefined)).toBeNull();
    expect(readCalendarSources([])).toEqual([]);
    expect(readCalendarSources([{ appId: 'a', tableId: 't', startFieldId: 's', endFieldId: 's' }, { appId: 'a', tableId: 't', startFieldId: 'x' }, { tableId: 'u' }])).toEqual([{ appId: 'a', tableId: 't', startFieldId: 's' }]);
  });
});

describe('Kalender über alle Apps im Dienst (ADR-0089)', () => {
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

  it('ohne eigene Wahl gelten die Aufgabenquellen; Einträge im Zeitraum mit Erledigt-Kennzeichen', async () => {
    const { user, appId, t, id, add } = await setup();
    await add('Vorher', '2026-11-29');
    await add('Erster', '2026-11-30');
    await add('Mitte', '2026-12-14');
    await add('Fertig', '2026-12-15', 'Erledigt');
    await add('Letzter', '2027-01-10');
    await add('Nachher', '2027-01-11');
    await add('Ohne Datum', null);
    expect(unwrap(await user.calendarEvents('2026-11-30', '2027-01-10')).events).toEqual([]);

    unwrap(await user.updateNexusSettings({ due: [{ appId, tableId: t.id, dateFieldId: id('faellig'), doneFieldId: id('status') }] }));
    const o = unwrap(await user.calendarEvents('2026-11-30', '2027-01-10'));
    expect(o.derived).toBe(true);
    expect(o.sources.map((s) => s.tableName)).toEqual([t.name]);
    expect(o.events.map((e) => [e.label, e.start, e.end, e.done])).toEqual([
      ['Erster', '2026-11-30', '2026-11-30', false],
      ['Mitte', '2026-12-14', '2026-12-14', false],
      ['Fertig', '2026-12-15', '2026-12-15', true],
      ['Letzter', '2027-01-10', '2027-01-10', false],
    ]);
    const bad = await user.calendarEvents('2026-01-01', '2026-12-31');
    expect(!bad.ok && bad.error.code).toBe('calendar.range');
  });

  it('eigene Quellen: Prüfcodes (calendar.table, calendar.start_field, calendar.end_field), leere Wahl, zurück zu den Aufgabenquellen', async () => {
    const { user, appId, t, id, add } = await setup();
    const startId = id('faellig');
    // Ende und Beginn müssen Datumsfelder sein
    const noEnd = await user.updateNexusSettings({ calendar: [{ appId, tableId: t.id, startFieldId: startId, endFieldId: id('titel') }] });
    expect(!noEnd.ok && noEnd.error.code).toBe('calendar.end_field');
    const noStart = await user.updateNexusSettings({ calendar: [{ appId, tableId: t.id, startFieldId: id('titel') }] });
    expect(!noStart.ok && noStart.error.code).toBe('calendar.start_field');
    const noTable = await user.updateNexusSettings({ calendar: [{ appId, tableId: 'tbl_gibtsnicht01', startFieldId: startId }] });
    expect(!noTable.ok && noTable.error.code).toBe('calendar.table');

    await add('Termin', '2026-12-20');
    unwrap(await user.updateNexusSettings({ calendar: [{ appId, tableId: t.id, startFieldId: startId }] }));
    const own = unwrap(await user.calendarEvents('2026-12-01', '2026-12-31'));
    expect(own.derived).toBe(false);
    expect(own.events.map((e) => e.label)).toEqual(['Termin']);
    expect(own.events[0]!.done).toBe(false); // keine Aufgabenquelle → kein Erledigt-Feld

    // Leere eigene Wahl: nichts im Kalender; zurücksetzen (calendar undefined) → wieder Aufgabenquellen
    unwrap(await user.updateNexusSettings({ calendar: [] }));
    expect(unwrap(await user.calendarEvents('2026-12-01', '2026-12-31')).events).toEqual([]);
    unwrap(await user.updateNexusSettings({ calendar: undefined }));
    expect((await user.nexusSettings()).calendar).toBeUndefined();
    expect((await user.calendarSources()).derived).toBe(true);
  });

  it('mehrtägige Einträge: reicht in den Zeitraum hinein, über den Monatswechsel, Ende vor Beginn zählt als eintägig', async () => {
    const { user, appId, t, id } = await setup();
    const draft = unwrap(addField(startDraft(await user.getDefinition(appId)), t.id, { label: 'Bis', type: 'date' }));
    unwrap(await user.saveDraft(appId, draft.def));
    const plan = unwrap(await user.planPublish(appId));
    unwrap(await user.publish(appId, { expectedDefinitionHash: plan.definitionHash, confirmedSteps: [] }));
    const mk = async (titel: string, von: string, bis: string | null) => {
      const r = await user.execute({ type: 'record.create', appId, tableId: t.id, values: { [id('titel')]: titel, [id('faellig')]: von, [draft.fieldId]: bis } as never });
      if (!r.ok) throw Error(r.error.message);
    };
    await mk('Reise', '2026-11-25', '2026-12-02');
    await mk('Vorbei', '2026-11-20', '2026-11-29');
    await mk('Verdreht', '2026-12-05', '2026-12-01');
    await mk('Ab Dezember', '2026-12-31', '2027-01-03');
    unwrap(await user.updateNexusSettings({ calendar: [{ appId, tableId: t.id, startFieldId: id('faellig'), endFieldId: draft.fieldId }] }));
    const o = unwrap(await user.calendarEvents('2026-11-30', '2026-12-31'));
    expect(o.events.map((e) => [e.label, e.start, e.end])).toEqual([
      ['Reise', '2026-11-25', '2026-12-02'],
      ['Verdreht', '2026-12-05', '2026-12-05'],
      ['Ab Dezember', '2026-12-31', '2027-01-03'],
    ]);
  });
});
