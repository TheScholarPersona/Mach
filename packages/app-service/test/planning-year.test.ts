import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { FieldDef } from '@forge/definition';
import { ForgeService, goalDoneValues, progressPercent, quarterOf, readGoalSources } from '../src/index.ts';

const tpl = (name: string) => JSON.parse(readFileSync(new URL(`../../../schema/templates/${name}.forgetemplate.json`, import.meta.url), 'utf8'));

/** Jahresplanung (ADR-0097): Ziele nach Quartal mit Fortschritt, Aufgaben je Monat. */
describe('Jahresplanung: reine Hilfen (ADR-0097)', () => {
  it('Fortschritt ohne Gleitkomma: Ganzzahl, Dezimalzahl, Prozent als Anteil, begrenzt auf 0–100; Quartal', () => {
    expect(progressPercent(40, 'integer', 0)).toBe(40);
    expect(progressPercent(140, 'integer', 0)).toBe(100);
    expect(progressPercent(-5, 'integer', 0)).toBe(0);
    expect(progressPercent(4250n, 'decimal', 2)).toBe(42);
    expect(progressPercent(7500n, 'percent', 4)).toBe(75); // 0,7500 = 75 %
    expect(progressPercent(null, 'integer', 0)).toBeNull();
    expect(progressPercent('x', 'decimal', 2)).toBeNull();
    expect([quarterOf('2027-01-01'), quarterOf('2027-03-31'), quarterOf('2027-04-01'), quarterOf('2027-12-31')]).toEqual([1, 1, 2, 4]);
  });

  it('Erreicht-Werte: „Erreicht“ und Erledigt-Wörter, nicht „Aufgegeben“; Quellen tolerant lesen', () => {
    const f = { id: 'f', key: 'status', label: 'Status', type: 'single_select', options: { choices: [{ id: 'a', label: 'Aktiv' }, { id: 'e', label: 'Erreicht' }, { id: 'x', label: 'Aufgegeben' }, { id: 'd', label: 'Erledigt' }] } } as FieldDef;
    expect(goalDoneValues(f)).toEqual(['e', 'd']);
    expect(readGoalSources([{ appId: 'a', tableId: 't', dateFieldId: 'd', progressFieldId: 'p' }, { appId: 'a', tableId: 't', dateFieldId: 'x' }, { appId: 'a' }, 'kaputt'])).toEqual([{ appId: 'a', tableId: 't', dateFieldId: 'd', progressFieldId: 'p' }]);
  });
});

describe('Jahresplanung im Dienst (ADR-0097)', () => {
  async function setup() {
    const now = new Date(2027, 1, 10, 12, 0).getTime();
    const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => now } }));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const user = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const life = unwrap(await user.installTemplate(tpl('lifeos'), { withData: false })).appId;
    const ziele = (await user.getDefinition(life)).tables.find((t) => t.name === 'Ziele')!;
    const zf = (k: string) => ziele.fields.find((f) => f.key === k)!.id;
    const status = (label: string) => ziele.fields.find((f) => f.key === 'status')!.options!.choices!.find((c) => c.label === label)!.id;
    const goal = async (titel: string, termin: string | null, st: string, fortschritt: number | null = null) => {
      const r = await user.execute({ type: 'record.create', appId: life, tableId: ziele.id, values: { [zf('titel')]: titel, [zf('status')]: status(st), [zf('zieltermin')]: termin, [zf('fortschritt')]: fortschritt } });
      if (!r.ok) throw Error(`${r.error.message} ${JSON.stringify(r.fieldIssues)}`);
      return r.record!.id;
    };
    const aufg = unwrap(await user.installTemplate(tpl('aufgaben'), { withData: false })).appId;
    const t = (await user.getDefinition(aufg)).tables[0]!;
    const id = (k: string) => t.fields.find((f) => f.key === k)!.id;
    const choice = (label: string) => t.fields.find((f) => f.key === 'status')!.options!.choices!.find((c) => c.label === label)!.id;
    const task = async (titel: string, faellig: string, st = 'Offen') => {
      const r = await user.execute({ type: 'record.create', appId: aufg, tableId: t.id, values: { [id('titel')]: titel, [id('status')]: choice(st), [id('faellig')]: faellig } });
      if (!r.ok) throw Error(r.error.message);
    };
    unwrap(await user.updateNexusSettings({ due: [{ appId: aufg, tableId: t.id, dateFieldId: id('faellig'), doneFieldId: id('status') }] }));
    return { user, life, ziele, zf, goal, task };
  }

  it('Kandidaten mit Vorschlag (Zieltermin, Fortschritt, Status); Prüfcodes beim Speichern', async () => {
    const { user, life, ziele, zf } = await setup();
    const c = (await user.goalCandidates()).find((a) => a.appId === life)!.tables.find((t) => t.tableId === ziele.id)!;
    expect(c.likely).toBe(true);
    expect(c.suggestion).toEqual({ appId: life, tableId: ziele.id, dateFieldId: zf('zieltermin'), progressFieldId: zf('fortschritt'), doneFieldId: zf('status') });
    const bad = await user.setGoalSources([{ appId: life, tableId: ziele.id, dateFieldId: zf('titel') }]);
    expect(!bad.ok && bad.error.code).toBe('planning.goal_date');
    const badP = await user.setGoalSources([{ appId: life, tableId: ziele.id, dateFieldId: zf('zieltermin'), progressFieldId: zf('titel') }]);
    expect(!badP.ok && badP.error.code).toBe('planning.goal_progress');
    const badD = await user.setGoalSources([{ appId: life, tableId: ziele.id, dateFieldId: zf('zieltermin'), doneFieldId: zf('jahres_prioritaet') }]);
    expect(badD.ok).toBe(true); // Ja/Nein zählt als erreicht
    const badE = await user.setGoalSources([{ appId: life, tableId: ziele.id, dateFieldId: zf('zieltermin'), doneFieldId: zf('titel') }]);
    expect(!badE.ok && badE.error.code).toBe('planning.goal_done');
    const badT = await user.setGoalSources([{ appId: life, tableId: 'tbl_gibtsnicht01', dateFieldId: zf('zieltermin') }]);
    expect(!badT.ok && badT.error.code).toBe('planning.goal_table');
    unwrap(await user.setGoalSources([c.suggestion]));
    expect(await user.goalSources()).toEqual([c.suggestion]);
  });

  it('Jahr: Ziele nach Quartal mit Fortschritt und Erreicht, offene ohne Termin, Aufgaben je Monat geplant/erledigt', async () => {
    const { user, goal, task, life, ziele } = await setup();
    await goal('Marathon', '2027-04-30', 'Aktiv', 40);
    await goal('Buch', '2027-12-01', 'Erreicht');
    await goal('Vorjahr', '2026-12-31', 'Aktiv');
    await goal('Irgendwann', null, 'Idee');
    await goal('Schon erreicht ohne Termin', null, 'Erreicht');
    await task('Jan offen', '2027-01-15');
    await task('Jan fertig', '2027-01-20', 'Erledigt');
    await task('Mär', '2027-03-03');
    await task('Vorjahr', '2026-12-30');
    unwrap(await user.setGoalSources((await user.goalCandidates()).find((a) => a.appId === life)!.tables.filter((t) => t.tableId === ziele.id).map((t) => t.suggestion)));
    const y = unwrap(await user.planYear(2027));
    expect(y).toMatchObject({ year: 2027, today: '2027-02-10', taskSources: 1, truncated: false });
    expect(y.goals.map((g) => [g.label, g.quarter, g.progress, g.done])).toEqual([['Marathon', 2, 40, false], ['Buch', 4, 100, true]]);
    expect(y.undated.map((g) => g.label)).toEqual(['Irgendwann']);
    expect(y.months.slice(0, 3)).toEqual([{ month: 1, planned: 2, done: 1 }, { month: 2, planned: 0, done: 0 }, { month: 3, planned: 1, done: 0 }]);
    expect(y.months.reduce((n, m) => n + m.planned, 0)).toBe(3);
    expect(y.sources.map((s) => s.tableName)).toEqual(['Ziele']);
    const bad = await user.planYear(12);
    expect(!bad.ok && bad.error.code).toBe('planning.range');
  });
});
