import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { validateDefinition } from '@forge/definition';
import { startDraft } from '@forge/studio-core';
import { ForgeService, dayEntryOf, dayHandovers, dayHistory, type DayEntry, type DayView } from '../src/index.ts';

// „Mein Tag“ im Life-OS-Cockpit (ADR-0111)
const entry = (id: string, date: string, more: Partial<DayEntry> = {}): DayEntry => ({ id, date, goal: `Ziel ${id}`, goalId: null, intention: null, result: null, review: null, createdAt: `${date}T07:00:00Z`, ...more });

async function setup() {
  let now = Date.parse('2026-12-28T08:00:00Z');
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => (now += 5) } }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const template = JSON.parse(readFileSync(new URL('../../../schema/templates/lifeos.forgetemplate.json', import.meta.url), 'utf8'));
  const { appId } = unwrap(await designer.installTemplate(template, { withData: true }));
  const def = await user.getDefinition(appId);
  const table = (key: string) => def.tables.find((t) => t.key === key)!;
  const field = (key: string, f: string) => table(key).fields.find((x) => x.key === f)!;
  const create = async (key: string, values: Record<string, unknown>) => {
    const r = await user.execute({ type: 'record.create', appId, tableId: table(key).id, values: Object.fromEntries(Object.entries(values).map(([k, v]) => [field(key, k).id, v])) as never });
    if (!r.ok) throw new Error(r.error.message);
    return r.record!.id;
  };
  const day = async () => unwrap(await user.lifeOs(appId)).day as Extract<DayView, { state: 'ready' }>;
  const ref = (recordId: string) => ({ appId, tableId: table('aufgaben').id, recordId });
  return { designer, user, appId, table, field, create, day, ref, nextDay: () => (now += 86_400_000) };
}

describe('Mein Tag: Auswertung (ADR-0111)', () => {
  it('Verlauf: je Tag gilt der zuerst angelegte Eintrag; Bilanz nur aus abgeschlossenen Tagen der letzten 30 Tage', () => {
    const days = [
      entry('heute', '2026-12-28', { result: 'ja' }),
      entry('doppelt', '2026-12-27', { result: 'ja', createdAt: '2026-12-27T09:00:00Z' }),
      entry('erster', '2026-12-27', { result: 'nein' }),
      entry('offen', '2026-12-26'),
      entry('alt', '2026-11-28', { result: 'ja' }),
      entry('rand', '2026-11-29', { result: 'teilweise' }),
    ];
    expect(dayEntryOf(days, '2026-12-27')!.id).toBe('erster');
    const h = dayHistory(days, '2026-12-28');
    expect(h.recent.map((d) => d.id)).toEqual(['erster', 'offen', 'rand', 'alt']);
    expect([h.closed, h.reached]).toEqual([3, 1]);
  });
});

describe('Mein Tag: Dienst (ADR-0111)', () => {
  it('Einrichten: nur Designer, ergänzt „Tage“ und fehlende Affirmationen in einer Revision, Vorhandenes bleibt gleich', async () => {
    const { designer, user, appId } = await setup();
    expect(unwrap(await user.lifeOs(appId)).day).toEqual({ state: 'missing' });
    expect((await user.lifeOsSetupDay(appId)).ok).toBe(false);
    const none = await user.lifeOsSaveDay(appId, { goal: 'x' });
    expect(!none.ok && none.error.code).toBe('lifeos.no_day');
    const before = await user.getDefinition(appId);
    unwrap(await designer.saveDraft(appId, startDraft(before)));
    const open = await designer.lifeOsSetupDay(appId);
    expect(!open.ok && open.error.code).toBe('lifeos.draft_open');
    unwrap(await designer.discardDraft(appId));
    unwrap(await designer.lifeOsSetupDay(appId));
    const after = await user.getDefinition(appId);
    expect(validateDefinition(after).issues).toEqual([]);
    expect(after.app.revision).toBe(before.app.revision + 1);
    expect(after.tables.slice(0, before.tables.length)).toEqual(before.tables);
    expect(after.tables.slice(before.tables.length).map((t) => t.key)).toEqual(['affirmationen', 'gezogene_karten', 'tage']);
    unwrap(await designer.lifeOsSetupDay(appId));
    expect((await user.getDefinition(appId)).app.revision).toBe(after.app.revision);
    expect(unwrap(await user.lifeOs(appId)).affirmations.state).toBe('empty');
    // Affirmationen schon vorhanden: nur „Tage“ kommt dazu
    const second = await setup();
    unwrap(await second.designer.lifeOsSetupAffirmations(second.appId));
    unwrap(await second.designer.lifeOsSetupDay(second.appId));
    expect((await second.user.getDefinition(second.appId)).tables.slice(-3).map((t) => t.key)).toEqual(['affirmationen', 'gezogene_karten', 'tage']);
  });

  it('Tag: ein Eintrag je Tag mit Ziel, Verknüpfung und Vorsatz; Abschluss zählt als tägliches Review; Rückgängig; neuer Tag beginnt leer', async () => {
    const { designer, user, appId, field, create, day, nextDay } = await setup();
    unwrap(await designer.lifeOsSetupDay(appId));
    const active = field('ziele', 'status').options!.choices!.find((c) => c.label === 'Aktiv')!.id;
    const goalId = await create('ziele', { titel: 'Selbstständig', status: active });
    const empty = await user.lifeOsSaveDay(appId, { goal: '  ', intention: 'ruhig' });
    expect(!empty.ok && empty.error.code).toBe('lifeos.day_goal');
    unwrap(await user.lifeOsSaveDay(appId, { goal: ' Angebot verschickt ', goalId, intention: 'Handy bleibt weg' }));
    unwrap(await user.lifeOsSaveDay(appId, { goal: 'Angebot ist raus' }));
    expect((await day()).entry).toMatchObject({ date: '2026-12-28', goal: 'Angebot ist raus', goalId, intention: 'Handy bleibt weg', result: null });
    const daily = async () => unwrap(await user.lifeOs(appId)).reviews.find((r) => r.cadence === 'tag')!.due;
    expect(await daily()).toBe(true);
    const closed = unwrap(await user.lifeOsSaveDay(appId, { result: 'ja', review: 'Früh anfangen hilft' }));
    expect(await daily()).toBe(false);
    expect(await day()).toMatchObject({ closed: 1, reached: 1, recent: [], entry: { result: 'ja', review: 'Früh anfangen hilft' } });
    unwrap(await user.undo(closed.txId));
    expect((await day()).entry).toMatchObject({ result: null, review: null });
    expect((await user.lifeOsSaveDay(appId, { result: 'x' as never })).ok).toBe(false);
    nextDay();
    expect(await day()).toMatchObject({ entry: null, recent: [{ goal: 'Angebot ist raus' }] });
  });

  it('Aufgaben: derselbe Fokus wie in der Planung; Offenes vom letzten Tag und Fälliges als Vorschlag ohne Dopplung', async () => {
    const { designer, user, appId, field, create, day, ref, nextDay } = await setup();
    unwrap(await designer.lifeOsSetupDay(appId));
    const done = await create('aufgaben', { titel: 'Fertig' });
    const open = await create('aufgaben', { titel: 'Offen', faellig_am: '2026-12-28' });
    const due = await create('aufgaben', { titel: 'Morgen fällig', faellig_am: '2026-12-29' });
    unwrap(await user.setPlanFocus('2026-12-28', [ref(done), ref(open)]));
    const rec = (await user.getRecord(appId, ref(done).tableId, done))!;
    expect((await user.execute({ type: 'record.update', appId, tableId: ref(done).tableId, recordId: done, patch: { [field('aufgaben', 'erledigt').id]: true }, expectedVersion: rec.version })).ok).toBe(true);
    const today = await day();
    expect(today.focus.map((f) => [f.label, f.done, f.own, f.canComplete])).toEqual([['Fertig', true, true, true], ['Offen', false, true, true]]);
    expect(today.suggestions).toEqual([]);
    nextDay();
    const next = await day();
    expect(next.focus).toEqual([]);
    expect(next.suggestions.map((s) => [s.label, s.openFrom])).toEqual([['Offen', '2026-12-28'], ['Morgen fällig', null]]);
    expect(next.suggestions[1]!.recordId).toBe(due);
  });

  it('AI Handover: Auftrag mit Stand des Tages, nur Tage, offene Aufgaben ohne Notiz und Ziele; Antwort legt den Tag an und schlägt Aufgaben vor', async () => {
    const { designer, user, appId, create, day } = await setup();
    const input = { today: '2026-12-28', affirmation: 'Ich bin ruhig.', goal: 'Angebot raus', intention: '', focus: [{ label: 'Angebot', done: true }], events: [{ label: 'Zahnarzt', time: '09:30' }] };
    expect(dayHandovers(await user.getDefinition(appId), input)).toBeNull();
    unwrap(await designer.lifeOsSetupDay(appId));
    const task = await create('aufgaben', { titel: 'Steuer sortieren', notiz: 'GEHEIME-NOTIZ' });
    await create('aufgaben', { titel: 'SCHON-FERTIG', erledigt: true });
    await create('journal', { titel: 'PRIVATES-JOURNAL', datum: '2026-12-28' });
    const h = dayHandovers(await user.getDefinition(appId), input)!;
    const plan = await user.handover(appId, h.plan);
    expect(plan.counts.map((c) => c.name)).toEqual(['Tage', 'Aufgaben', 'Ziele']);
    for (const s of ['Affirmation: Ich bin ruhig.', 'Ziel des Tages: Angebot raus', 'Vorsatz: –', 'Angebot (erledigt)', '09:30 Zahnarzt', 'Steuer sortieren', '## Änderungen zurückgeben']) expect(plan.markdown).toContain(s);
    for (const s of ['GEHEIME-NOTIZ', 'SCHON-FERTIG', 'PRIVATES-JOURNAL']) expect(plan.markdown).not.toContain(s);
    expect((await user.handover(appId, h.review)).markdown).toContain('auszuwerten');
    const reply = JSON.stringify({ cuong: 'aenderungen', aenderungen: [
      { aktion: 'anlegen', tabelle: 'Tage', werte: { 'Ziel des Tages': 'Angebot ist raus', Datum: '2026-12-28', Vorsatz: 'Eins nach dem anderen' } },
      { aktion: 'aendern', tabelle: 'Aufgaben', id: task, werte: { 'Heute wichtig': true } },
    ] });
    expect(unwrap(await user.handoverReply(appId, reply, 'apply')).items.map((i) => i.status)).toEqual(['approved', 'approved']);
    expect(await day()).toMatchObject({ entry: { goal: 'Angebot ist raus', intention: 'Eins nach dem anderen' }, suggestions: [{ label: 'Steuer sortieren' }] });
  });
});
