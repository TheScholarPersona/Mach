import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';
import { BLOCKS_PER_DAY, blockPatch, blockProblem, eventOnDay, ForgeService, groupField, readBlocks, skylineDay, WAITING_MAX, type FieldValues, type SkylineInput, type SkylineTaskInput } from '../src/index.ts';

/** Skyline (ADR-0116): Mittwoch, 2. Dezember 2026, 10 Uhr Ortszeit. */
const TODAY = '2026-12-02';
const at = (hm: string, d = 2) => new Date(2026, 11, d, Number(hm.slice(0, 2)), Number(hm.slice(3))).toISOString();
const ref = (recordId: string) => ({ appId: 'app_a', tableId: 'tbl_t', recordId });
const task = (id: string, day: string | null, more: Partial<SkylineTaskInput> = {}): SkylineTaskInput => ({ ...ref(id), label: id, tableName: 'Aufgaben', day, time: null, done: false, canComplete: true, ...more });
const pick = <T extends object>(id: string, more: T = {} as T) => ({ ...ref(id), label: id, tableName: 'Aufgaben', done: false, canComplete: true, ...more });
const input = (more: Partial<SkylineInput> = {}): SkylineInput => ({ today: TODAY, events: [], tasks: [], focus: {}, blocks: {}, goals: {}, ...more });

describe('Zeitblöcke: reine Hilfen (ADR-0116)', () => {
  it('Prüfung: echte Uhrzeit, 5 Minuten bis 12 Stunden, Ende spätestens um Mitternacht', () => {
    expect(blockProblem({ at: '09:00', minutes: 30 })).toBeNull();
    expect(blockProblem({ at: '23:30', minutes: 30 })).toBeNull();
    for (const wrong of ['24:00', '9:00', '12:60', '', null, 540]) expect(blockProblem({ at: wrong, minutes: 30 }), String(wrong)).toBe('Ungültige Uhrzeit');
    for (const wrong of [0, 4, 721, 7.5, NaN, '30']) expect(blockProblem({ at: '09:00', minutes: wrong }), String(wrong)).toMatch(/Dauer/);
    expect(blockProblem({ at: '23:30', minutes: 31 })).toMatch(/Mitternacht/);
  });

  it('gespeicherte Werte tolerant lesen, je Tag nach Beginn; Ungültiges entfällt', () => {
    const ok = { appId: 'a', tableId: 't', at: '10:00', minutes: 30 };
    expect(readBlocks({ blocks: { [TODAY]: { spaet: ok, frueh: { ...ok, at: '08:00' }, ohneApp: { ...ok, appId: undefined }, falsch: { ...ok, at: '25:00' }, leer: null }, gestern: { x: ok }, '2026-12-03': {} } })).toEqual({
      [TODAY]: [{ ...ok, recordId: 'frueh', at: '08:00' }, { ...ok, recordId: 'spaet' }],
    });
    for (const raw of [undefined, {}, { blocks: [] }, { blocks: 'x' }]) expect(readBlocks(raw)).toEqual({});
  });

  it('Änderung betrifft nur diesen Eintrag; Tage, die länger als 14 Tage zurückliegen, fallen weg', () => {
    const r = ref('r1');
    expect(blockPatch(['2026-11-17', '2026-11-18', TODAY], TODAY, r, { at: '10:00', minutes: 45 }, TODAY)).toEqual({ '2026-11-17': null, [TODAY]: { r1: { appId: 'app_a', tableId: 'tbl_t', at: '10:00', minutes: 45 } } });
    expect(blockPatch([TODAY], TODAY, r, null, TODAY)).toEqual({ [TODAY]: { r1: null } });
  });
});

describe('Skyline: reine Regeln (ADR-0116)', () => {
  it('Gruppe je Tabelle: an der Bezeichnung erkannt, die genauere zuerst; nie Titel, Archiviertes oder Mehrfachverweise', () => {
    const f = (label: string, type: FieldDef['type'], more: object = {}) => ({ id: `fld_${label}`, key: label.toLowerCase(), label, type, createdInRevision: 1, ...more }) as FieldDef;
    const t = (...fields: FieldDef[]) => ({ id: 'tbl_t', key: 't', name: 'T', primaryFieldId: 'fld_Titel', fields: [f('Titel', 'text'), ...fields] }) as TableDef;
    expect(groupField(t(f('Projekt', 'reference'), f('Lebensbereich', 'reference'), f('Kategorie', 'single_select')))!.label).toBe('Lebensbereich');
    expect(groupField(t(f('Kategorie', 'single_select'), f('Kalender', 'text')))!.label).toBe('Kalender');
    expect(groupField(t(f('Bereich', 'reference', { options: { multiple: true } }), f('Art', 'text', { archived: true }), f('Liste', 'integer')))).toBeNull();
    expect(groupField({ ...t(), primaryFieldId: 'fld_Typ', fields: [f('Typ', 'text')] })).toBeNull();
  });

  it('Termin an einem Tag: Haus mit Beginn und Ende, sonst ganztägig; über Mitternacht gehört der Rest bis 6 Uhr zum Vortag', () => {
    const e = (start: string, time: string | null, end = start, endTime: string | null = null) => ({ start, end, time, endTime });
    const day = TODAY, next = '2026-12-03';
    expect(eventOnDay(e(day, '09:00', day, '10:30'), day)).toEqual({ start: 540, end: 630, openEnd: false });
    expect(eventOnDay(e(day, '09:00'), day)).toEqual({ start: 540, end: 600, openEnd: true }); // ohne Ende: eine Stunde angenommen
    expect(eventOnDay(e(day, '23:30'), day)).toEqual({ start: 1410, end: 1440, openEnd: true });
    expect(eventOnDay(e(day, null), day)).toBe('all-day');
    expect(eventOnDay(e(day, '08:00', day, '21:00'), day)).toBe('all-day'); // länger als zwölf Stunden
    expect(eventOnDay(e(day, '22:15', next, '01:00'), day)).toEqual({ start: 1335, end: 1440, openEnd: false });
    expect(eventOnDay(e(day, '22:15', next, '01:00'), next)).toBeNull();
    expect(eventOnDay(e(day, '22:15', next, '08:00'), next)).toEqual({ start: 0, end: 480, openEnd: false });
    expect(eventOnDay(e(day, '18:00', '2026-12-04', '12:00'), next)).toBe('all-day');
    expect(eventOnDay(e(day, '09:00', next), day)).toBe('all-day'); // mehrtägig ohne Uhrzeit am Ende
    expect(eventOnDay(e(day, '09:00'), next)).toBeNull();
  });

  it('Aufgaben: mit Uhrzeit ein Haus, mit Zeitblock dort statt an der Fälligkeit, Erledigtes ohne Uhrzeit ein Stern', () => {
    const d = skylineDay(TODAY, input({
      tasks: [task('uhr', TODAY, { time: '14:00' }), task('block', TODAY, { time: '16:00' }), task('fertig', TODAY, { done: true }), task('fertig-uhr', TODAY, { time: '11:00', done: true }), task('fertig-morgen', '2026-12-03', { done: true })],
      blocks: { [TODAY]: [pick('block', { at: '09:30', minutes: 45 })] },
    }), new Map([['uhr', 'Familie']]));
    expect(d.houses.map((h) => [h.label, h.start, h.end, h.openEnd, h.block, h.done, h.group])).toEqual([
      ['block', 570, 615, false, true, false, 'Aufgaben'], ['fertig-uhr', 660, 690, true, false, true, 'Aufgaben'], ['uhr', 840, 870, true, false, false, 'Familie'],
    ]);
    expect([d.stars, d.waiting]).toEqual([1, []]);
  });

  it('noch ohne Uhrzeit: erst der Fokus, dann heute Fälliges, Liegengebliebenes, Undatiertes – nichts doppelt, nichts schon Eingeplantes', () => {
    const tasks = [task('ohne', null), task('alt', '2026-11-20'), task('gestern', '2026-12-01'), task('heute', TODAY), task('später', '2026-12-04'), task('fokus', '2026-12-04'), task('geplant', TODAY), task('erledigt', null, { done: true })];
    const focus = { [TODAY]: [pick('fremd'), pick('fokus'), pick('fokus-fertig', { done: true })] };
    const blocks = { '2026-12-04': [pick('geplant', { at: '09:00', minutes: 30 })], '2026-12-01': [pick('gestern', { at: '09:00', minutes: 30 })] };
    const d = skylineDay(TODAY, input({ tasks, focus, blocks }));
    expect(d.waiting.map((w) => [w.label, w.due, w.focus])).toEqual([['fremd', null, true], ['fokus', '2026-12-04', true], ['heute', TODAY, false], ['alt', '2026-11-20', false], ['gestern', '2026-12-01', false], ['ohne', null, false]]);
    expect(d.moreWaiting).toBe(false);
    const many = skylineDay(TODAY, input({ tasks: Array.from({ length: WAITING_MAX + 1 }, (_, i) => task(`t${i}`, null)) }));
    expect([many.waiting.length, many.moreWaiting]).toEqual([WAITING_MAX, true]);
  });

  it('Fokus: Rang am Haus; ein Termin im Fokus bekommt kein zweites Haus und wartet nicht', () => {
    const event = { ...ref('termin'), label: 'Termin', tableName: 'Termine', start: TODAY, end: TODAY, time: '10:00', endTime: '11:00', done: false };
    const d = skylineDay(TODAY, input({ events: [event, { ...event, ...ref('frei'), label: 'Urlaub', time: null, endTime: null }], focus: { [TODAY]: [pick('x', { done: true }), pick('termin')] }, blocks: { [TODAY]: [pick('termin', { at: '15:00', minutes: 30 })] }, goals: { [TODAY]: 'Angebot raus' } }));
    expect(d.houses.map((h) => [h.label, h.kind, h.start, h.focus])).toEqual([['Termin', 'event', 600, 1]]);
    expect(d.allDay.map((a) => a.label)).toEqual(['Urlaub']);
    expect([d.waiting, d.goal]).toEqual([[], 'Angebot raus']);
  });
});

// ================= Dienst =================

const CAL = { app: 'app_termine0001', table: 'tbl_termine0001', titel: 'fld_titel00000', beginn: 'fld_beginn0000', ende: 'fld_ende000000', kalender: 'fld_kalender00' };
function calendarApp(): AppDefinition {
  const f = (id: string, key: string, label: string, type: string, more: object = {}) => ({ id, key, label, type, createdInRevision: 1, ...more });
  return {
    format: 'forge.app', formatVersion: 1, app: { id: CAL.app, key: 'termine', name: 'Kalender', revision: 1 },
    tables: [{ id: CAL.table, key: 'termine', name: 'Termine', primaryFieldId: CAL.titel, fields: [f(CAL.titel, 'titel', 'Titel', 'text', { required: true }), f(CAL.beginn, 'beginn', 'Beginn', 'datetime'), f(CAL.ende, 'ende', 'Ende', 'datetime'), f(CAL.kalender, 'kalender', 'Kalender', 'text')] }],
  } as unknown as AppDefinition;
}

async function setup() {
  const now = { t: Date.parse(at('10:00')) };
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => now.t } }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(calendarApp()));
  const tpl = JSON.parse(readFileSync(new URL('../../../schema/templates/lifeos.forgetemplate.json', import.meta.url), 'utf8'));
  const { appId } = unwrap(await designer.installTemplate(tpl, { withData: true }));
  const tables = (await user.getDefinition(appId)).tables;
  const t = tables.find((x) => x.key === 'aufgaben')!;
  const fid = (k: string) => t.fields.find((f) => f.key === k)!.id;
  unwrap(await user.updateNexusSettings({ due: [{ appId, tableId: t.id, dateFieldId: fid('faellig_am'), doneFieldId: fid('erledigt') }], calendar: [{ appId: CAL.app, tableId: CAL.table, startFieldId: CAL.beginn, endFieldId: CAL.ende }] }));
  const create = async (app: string, table: string, values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId: app, tableId: table, values: values as FieldValues });
    if (!r.ok) throw new Error(r.error.message);
    return r.record!.id;
  };
  const event = (titel: string, beginn: string, ende: string | null, kalender = '') => create(CAL.app, CAL.table, { [CAL.titel]: titel, [CAL.beginn]: beginn, [CAL.ende]: ende, [CAL.kalender]: kalender });
  const add = (titel: string, faellig: string | null, more: Record<string, unknown> = {}) => create(appId, t.id, { [fid('titel')]: titel, [fid('faellig_am')]: faellig, ...Object.fromEntries(Object.entries(more).map(([k, v]) => [fid(k), v])) });
  const area = async (name: string) => (await user.recordOptions(appId, tables.find((x) => x.key === 'lebensbereiche')!.id)).find((o) => o.label === name)!.id;
  return { now, designer, user, appId, t, fid, event, add, area, own: (recordId: string) => ({ appId, tableId: t.id, recordId }) };
}

describe('Skyline im Dienst (ADR-0116)', () => {
  it('heute und drei weitere Tage: Termine mit Kalender, Aufgaben mit Lebensbereich, Ganztägiges, Ziel aus „Mein Tag“', async () => {
    const { designer, user, appId, event, add, area, own } = await setup();
    expect((await user.skyline()).cockpit).toBeNull();
    unwrap(await designer.lifeOsSetupDay(appId));
    unwrap(await user.lifeOsSaveDay(appId, { goal: 'Angebot verschicken' }));
    await event('Zahnarzt', at('15:15'), at('16:00'), 'Gesundheit');
    await event('Telefonat', at('11:00'), null);
    await event('Nachtzug', at('22:15'), at('01:00', 3), 'Reise');
    await event('Messe', at('00:00', 3), at('00:00', 5), 'Arbeit');
    await event('Später', at('09:00', 6), null);
    const gift = await add('Blumen kaufen', TODAY, { lebensbereich: await area('Familie') });
    unwrap(await user.setPlanBlock(TODAY, own(gift), { at: '12:30', minutes: 30 }));
    const s = await user.skyline();
    expect(s.days.map((d) => d.day)).toEqual([TODAY, '2026-12-03', '2026-12-04', '2026-12-05']);
    expect([s.today, s.sources, s.cockpit, s.truncated]).toEqual([TODAY, { calendars: 1, tasks: 1 }, appId, false]);
    const [today, next] = s.days;
    expect(today!.goal).toBe('Angebot verschicken');
    expect(today!.houses.map((h) => [h.label, h.start, h.end, h.openEnd, h.group, h.kind])).toEqual([
      ['Telefonat', 660, 720, true, 'Termine', 'event'],
      ['Blumen kaufen', 750, 780, false, 'Familie', 'task'],
      ['Zahnarzt', 915, 960, false, 'Gesundheit', 'event'],
      ['Nachtzug', 1335, 1440, false, 'Reise', 'event'],
    ]);
    expect([next!.goal, next!.houses.map((h) => h.label), next!.allDay.map((a) => a.label)]).toEqual([null, [], ['Messe']]);
  });

  it('Zeitblock: setzen, ändern, entfernen ohne den Eintrag zu ändern; Prüfcodes; die Planung zeigt ihn mit', async () => {
    const { user, appId, t, add, own } = await setup();
    const id = await add('Steuer', '2026-12-01');
    const before = await user.getRecord(appId, t.id, id);
    const code = async (r: ReturnType<typeof user.setPlanBlock>) => { const x = await r; return x.ok ? 'ok' : x.error.code; };
    expect(await code(user.setPlanBlock('gestern', own(id), { at: '10:00', minutes: 30 }))).toBe('planning.range');
    expect(await code(user.setPlanBlock(TODAY, own(id), { at: '25:00', minutes: 30 }))).toBe('planning.block');
    expect(await code(user.setPlanBlock(TODAY, own(id), { at: '23:50', minutes: 30 }))).toBe('planning.block');
    expect(await code(user.setPlanBlock(TODAY, own('fehlt'), { at: '10:00', minutes: 30 }))).toBe('record.not_found');
    expect((await user.skyline()).days[0]!.waiting.map((w) => w.label)).toEqual(['Steuer']);

    expect(unwrap(await user.setPlanBlock(TODAY, own(id), { at: '10:30', minutes: 30 }))).toEqual({ ...own(id), at: '10:30', minutes: 30 });
    unwrap(await user.setPlanBlock(TODAY, own(id), { at: '11:00', minutes: 90 }));
    const [day] = (await user.skyline()).days;
    expect(day!.houses.map((h) => [h.label, h.start, h.end, h.block, h.canComplete])).toEqual([['Steuer', 660, 750, true, true]]);
    expect(day!.waiting).toEqual([]);
    expect((await user.skyline()).days[1]!.waiting).toEqual([]); // heute eingeplant, also morgen nicht noch einmal angeboten
    expect(unwrap(await user.planning(TODAY, 1)).days[0]!.blocks).toEqual([{ ...own(id), at: '11:00', minutes: 90 }]);
    expect(await user.getRecord(appId, t.id, id)).toEqual(before);

    expect(unwrap(await user.setPlanBlock(TODAY, own(id), null))).toBeNull();
    expect((await user.skyline()).days[0]!.waiting.map((w) => w.label)).toEqual(['Steuer']);
  });

  it('höchstens 40 Zeitblöcke an einem Tag; ein vorhandener lässt sich dann noch ändern', async () => {
    const { user, add, own } = await setup();
    const ids: string[] = [];
    for (let i = 0; i <= BLOCKS_PER_DAY; i++) ids.push(await add(`Aufgabe ${i}`, null));
    for (const id of ids.slice(0, BLOCKS_PER_DAY)) unwrap(await user.setPlanBlock(TODAY, own(id), { at: '08:00', minutes: 5 }));
    const over = await user.setPlanBlock(TODAY, own(ids[BLOCKS_PER_DAY]!), { at: '09:00', minutes: 5 });
    expect(!over.ok && over.error.code).toBe('planning.block');
    unwrap(await user.setPlanBlock(TODAY, own(ids[0]!), { at: '09:00', minutes: 5 }));
    unwrap(await user.setPlanBlock('2026-12-03', own(ids[BLOCKS_PER_DAY]!), { at: '09:00', minutes: 5 }));
  });

  it('Erledigen macht das Licht aus, Rückgängig wieder an – auch wenn eine Automation das Erledigt-Datum ergänzt', async () => {
    const { user, appId, t, fid, add, own } = await setup();
    const planned = await add('Angebot', TODAY, { heute_wichtig: true });
    const loose = await add('Brief', TODAY);
    unwrap(await user.setPlanFocus(TODAY, [own(planned)]));
    unwrap(await user.setPlanBlock(TODAY, own(planned), { at: '14:00', minutes: 60 }));
    const first = unwrap(await user.completeDue(appId, t.id, planned));
    unwrap(await user.completeDue(appId, t.id, loose));
    await user.automationsIdle();
    expect((await user.getRecord(appId, t.id, planned))!.values[fid('erledigt_am')]).toBe(TODAY);
    const dark = (await user.skyline()).days[0]!;
    expect(dark.houses.map((h) => [h.label, h.done, h.focus])).toEqual([['Angebot', true, 0]]);
    expect([dark.stars, dark.waiting]).toEqual([1, []]);
    unwrap(await user.undo(first.txId));
    expect((await user.skyline()).days[0]!.houses.map((h) => [h.label, h.done])).toEqual([['Angebot', false]]);
    expect((await user.getRecord(appId, t.id, planned))!.values).toMatchObject({ [fid('heute_wichtig')]: true });
    expect((await user.getRecord(appId, t.id, planned))!.values[fid('erledigt_am')] ?? null).toBeNull();
  });

  it('gelöschte Einträge verschwinden samt Zeitblock; am nächsten Tag rückt die Stadt weiter', async () => {
    const { now, user, appId, t, add, own, event } = await setup();
    const id = await add('Weg damit', TODAY);
    unwrap(await user.setPlanBlock(TODAY, own(id), { at: '10:30', minutes: 30 }));
    await event('Morgen früh', at('08:00', 3), at('09:00', 3));
    expect((await user.execute({ type: 'record.delete', appId, tableId: t.id, recordId: id })).ok).toBe(true);
    expect((await user.skyline()).days[0]!.houses).toEqual([]);
    now.t += 86_400_000;
    const s = await user.skyline();
    expect([s.today, s.days[0]!.houses.map((h) => h.label)]).toEqual(['2026-12-03', ['Morgen früh']]);
  });

  it('ohne Quellen: leere Tage und die Auskunft, dass noch nichts gewählt ist', async () => {
    const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => Date.parse(at('10:00')) } }));
    const user = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') }).session({ actor: 'user:local', role: 'user', origin: 'ui' });
    const s = await user.skyline();
    expect(s.sources).toEqual({ calendars: 0, tasks: 0 });
    expect(s.days.flatMap((d) => [...d.houses, ...d.waiting, ...d.allDay])).toEqual([]);
  });
});
