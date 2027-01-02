import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { cryptoRandom, unwrap } from '@forge/foundation';
import { openWorkspace, saveExternalPair } from '@forge/data-engine';
import { ForgeService, crmPerson, crmReminders, eventIsDue, heldBack, inQuietHours, lastTalk, NOTIFY_DEFAULTS, notificationText, parseTargetHash, readNotifySettings, targetHash, toMessages, type FieldValues, type NotifyMessage, type NotifySettings, type NotifyTarget, type Occasion } from '../src/index.ts';
import { appleAppDefinition } from '../src/apple-sync.ts';

/** Mitteilungen bei geschlossenem CUONG OS (ADR-0115): Mittwoch, 2. Dezember 2026, Ortszeit. */
const at = (h: number, m = 0, d = 2) => new Date(2026, 11, d, h, m).getTime();
const MIN = 60_000;
const on = (more: Partial<NotifySettings> = {}): NotifySettings => ({ ...NOTIFY_DEFAULTS, ...more });
const occasion = (n: number, more: Partial<Occasion> = {}): Occasion => ({ key: `e:${n}`, kind: 'event', title: `Termin ${n}`, detail: 'Kalender', at: at(14, n), target: { kind: 'record', appId: 'app_a', tableId: 'tbl_t', recordId: `r${n}` }, ...more });
const text = (m: NotifyMessage, more: Partial<Parameters<typeof notificationText>[1]> = {}) => notificationText(m, { lang: 'de', private: false, now: at(14), ...more });

describe('Mitteilungen: Regeln (ADR-0115)', () => {
  it('Werte tolerant lesen: Ungültiges behält den bisherigen Wert', () => {
    expect(readNotifySettings(undefined)).toEqual(NOTIFY_DEFAULTS);
    const s = readNotifySettings({ events: false, eventLead: 7, overviewAt: '24:00', quietFrom: '21:30', private: 'ja', fremd: 1 }, on({ eventLead: 30 }));
    expect(s).toEqual(on({ events: false, eventLead: 30, quietFrom: '21:30' }));
    expect(readNotifySettings({ eventLead: 1440, appleReminders: true })).toEqual(on({ eventLead: 1440, appleReminders: true }));
  });

  it('Ruhezeit auch über Mitternacht; gleiche Uhrzeiten = keine; zurückgehalten werden nur Hinweise und Verspätetes', () => {
    const s = on();
    expect([at(21, 59), at(22), at(3), at(6, 59), at(7)].map((t) => inQuietHours(s, t))).toEqual([false, true, true, true, false]);
    const noon = on({ quietFrom: '12:00', quietTo: '13:00' });
    expect([at(11, 59), at(12), at(13)].map((t) => inQuietHours(noon, t))).toEqual([false, true, false]);
    expect(inQuietHours(on({ quietFrom: '07:00' }), at(7))).toBe(false);
    expect(inQuietHours(on({ quiet: false }), at(3))).toBe(false);

    const night = at(23);
    expect(heldBack(s, 'notice', night, night)).toBe(true);
    expect(heldBack(s, 'approval', night, night)).toBe(true);
    expect(heldBack(s, 'task', night - 5 * MIN, night)).toBe(false); // pünktlich, auch in der Ruhezeit
    expect(heldBack(s, 'task', night - 6 * MIN, night)).toBe(true);
    expect(heldBack(s, 'event', night - 60 * MIN, night)).toBe(false);
    expect(heldBack(s, 'overview', at(6), at(6))).toBe(false);
    expect(heldBack(s, 'notice', at(12), at(12))).toBe(false);
  });

  it('Termin: ab dem Vorlauf bis fünf Minuten nach Beginn, nie einer von vor dem Einschalten', () => {
    const start = at(14, 30);
    expect([at(14, 14), at(14, 15), at(14, 34), at(14, 35)].map((now) => eventIsDue(start, 15, 0, now))).toEqual([false, true, true, false]);
    expect(eventIsDue(start, 15, at(14, 20), at(14, 20))).toBe(true); // später eingeschaltet, steht aber noch bevor
    expect(eventIsDue(start, 15, at(14, 31), at(14, 32))).toBe(false);
    expect(eventIsDue(at(0, 10, 3), 1440, 0, at(0, 10))).toBe(true);
  });

  it('Ziele: nur bekannte Formen mit Kennungen, alles andere wird verworfen', () => {
    const all: NotifyTarget[] = [{ kind: 'record', appId: 'app_1', tableId: 'tbl_2', recordId: '0190-ab' }, { kind: 'app', appId: 'app_1' }, { kind: 'planning' }, { kind: 'tasks' }, { kind: 'notices' }, { kind: 'settings' }];
    expect(all.map((t) => parseTargetHash(targetHash(t)))).toEqual(all);
    for (const bad of ['', '#ziel=', '#ziel=record/app_1/tbl_2', '#ziel=record/a/b/c/d', '#ziel=app', '#ziel=app/a/b', '#ziel=planning/x', '#ziel=javascript:alert(1)', '#ziel=record/a/b/<img>', '#ziel=fremd', '#forge-runner']) expect(parseTargetHash(bad), bad).toBeNull();
  });

  it('bis zu drei gleichartige einzeln, darüber als eine Nachricht mit allen Schlüsseln', () => {
    const three = toMessages([occasion(3), occasion(1), occasion(2), occasion(9, { key: 't:1', kind: 'task', title: 'Steuer' })], at(14));
    expect(three.map((m) => [m.kind, m.keys])).toEqual([['event', ['e:1']], ['event', ['e:2']], ['event', ['e:3']], ['task', ['t:1']]]);
    expect(three[0]).toMatchObject({ dueAt: at(14, 1), expiresAt: at(14, 6), target: { kind: 'record', recordId: 'r1' } });
    expect(three[3]!.expiresAt).toBe(at(14, 0, 3));

    const [four, ...rest] = toMessages([1, 2, 3, 4, 5].map((n) => occasion(n)), at(14));
    expect(rest).toEqual([]);
    expect(four).toMatchObject({ keys: ['e:1', 'e:2', 'e:3', 'e:4', 'e:5'], target: { kind: 'planning' }, expiresAt: at(14, 10) });
    expect(text(four!)).toEqual({ title: '5 Termine', body: '14:01 Termin 1, 14:02 Termin 2, 14:03 Termin 3 und 2 mehr' });
    expect(text(four!, { private: true })).toEqual({ title: '5 Termine', body: '' });
    expect(text(four!, { lang: 'en' })).toEqual({ title: '5 events', body: '14:01 Termin 1, 14:02 Termin 2, 14:03 Termin 3 and 2 more' });
  });

  it('Wortlaut: deutsch und englisch, anderer Tag mit Wochentag, „ohne Inhalt“ nennt keine Titel', () => {
    const one = (more: Partial<Occasion>) => toMessages([occasion(1, more)], at(14))[0]!;
    expect(text(one({ title: 'Zahnarzt', at: at(14, 30) }))).toEqual({ title: 'Zahnarzt', body: 'Termin um 14:30 Uhr · Kalender' });
    expect(text(one({ title: 'Zahnarzt', at: at(0, 30, 3) }))).toEqual({ title: 'Zahnarzt', body: 'Termin am Donnerstag um 00:30 Uhr · Kalender' });
    expect(text(one({ kind: 'task', title: 'Steuer', detail: 'Aufgaben', at: at(9) }), { lang: 'en' })).toEqual({ title: 'Steuer', body: 'Task at 09:00 · Aufgaben' });
    expect(text(one({ kind: 'notice', title: 'Bitte prüfen', detail: 'Rechnung 7 · Mahnlauf' }))).toEqual({ title: 'Bitte prüfen', body: 'Rechnung 7 · Mahnlauf' });
    expect(text(one({ kind: 'approval', title: 'Mahnlauf', detail: '' }))).toEqual({ title: 'Freigabe nötig: Mahnlauf', body: '' });
    expect((['event', 'task', 'notice', 'approval'] as const).map((kind) => text(one({ kind, title: 'Geheim', detail: 'Geheim', at: at(14, 30) }), { private: true }))).toEqual([
      { title: 'Termin um 14:30 Uhr', body: '' }, { title: 'Aufgabe um 14:30 Uhr', body: '' }, { title: 'Hinweis aus einer Automation', body: '' }, { title: 'Freigabe nötig', body: '' },
    ]);
  });

  it('Tagesübersicht: alles, nur Zahlen und ein leerer Tag', () => {
    const day = (o: object): NotifyMessage => ({ kind: 'overview', keys: ['o:x'], dueAt: at(7), expiresAt: at(12), target: { kind: 'planning' }, content: { overview: { events: [], tasks: [], overdue: 0, contacts: [], focus: [], ...o } } });
    const full = day({ events: [{ label: 'Zahnarzt', time: '09:00' }, { label: 'Messe', time: null }], tasks: ['A', 'B', 'C', 'D'], overdue: 2, contacts: ['Anna'], focus: ['Angebot'], goal: null });
    expect(text(full)).toEqual({ title: 'Mittwoch, 2. Dezember', body: '2 Termine: 09:00 Zahnarzt, Messe\n4 Aufgaben: A, B, C und 1 mehr\n2 überfällig\n1 Kontakt: Anna\nFokus: Angebot\nZiel des Tages: noch offen' });
    expect(text(full, { private: true }).body).toBe('2 Termine, 4 Aufgaben, 2 überfällig, 1 Kontakt');
    expect(text(day({}), { lang: 'en' })).toEqual({ title: 'Wednesday 2 December', body: 'No events, nothing due' });
    expect(text(day({ goal: 'Angebot abschicken' })).body).toBe('Keine Termine, nichts fällig\nZiel des Tages: Angebot abschicken');
  });

  it('auch mit überlangen Titeln bleibt eine Nachricht unter 4 KB', () => {
    const long = '👩🏽‍🚀 „Titel“\n'.repeat(400);
    const overview: NotifyMessage = { kind: 'overview', keys: [], dueAt: at(7), expiresAt: at(12), target: { kind: 'planning' }, content: { overview: { events: Array.from({ length: 9 }, () => ({ label: long, time: '09:00' })), tasks: Array(9).fill(long), overdue: 9, contacts: Array(9).fill(long), focus: Array(9).fill(long), goal: long } } };
    const single = toMessages([occasion(1, { title: long, detail: long })], at(14))[0]!;
    for (const m of [overview, single]) expect(new TextEncoder().encode(JSON.stringify(text(m))).length).toBeLessThan(3400);
    expect(text(single).title).not.toContain('\n');
  });
});

describe('CRM-Erinnerungen als gemeinsame Regel', () => {
  it('Rhythmus ab dem letzten Gespräch, Geburtstag mit Vorlauf, 29. Februar nur im Schaltjahr, Erledigtes bleibt erkennbar', () => {
    const p = crmPerson({ rhythmus: '30', start: '2026-01-01', geburtstag: '05.12.', vorlauf: '3', verlauf: JSON.stringify([{ id: 'g1', date: '2026-10-01' }, { id: 'g2', date: '2026-11-02' }]), termine: JSON.stringify([{ id: 'x', date: '2026-12-01', reason: 'Anrufen' }, { id: 'weg', date: '2026-12-01', reason: 'Ausgeblendet', hidden: true }]) });
    expect(lastTalk(p)).toBe('2026-11-02');
    expect(crmReminders(p, '2026-12-02').map((r) => [r.id, r.date])).toEqual([['x', '2026-12-01'], ['rhythmus-2026-12-02', '2026-12-02'], ['geburtstag-2026-12-05', '2026-12-02']]);
    const leap = crmPerson({ geburtstag: '29.02.' });
    expect(crmReminders(leap, '2026-12-02').map((r) => r.date)).toEqual(['2028-02-29']);
    expect(crmReminders(crmPerson({}), '2026-12-02')).toEqual([]);
    expect(() => crmPerson({ termine: '{kaputt' })).toThrow();
  });
});

describe('Mitteilungen im Dienst (ADR-0115)', () => {
  async function setup(start = at(8)) {
    let now = start;
    const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => now } }));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    const handled = new Set<string>();
    /** Ein Durchgang wie auf dem Server: fragen und die Anlässe als gemeldet merken. */
    const tick = async (settings: Partial<NotifySettings> = {}, since = at(0)) => {
      const r = await user.dueNotifications(on({ overview: false, ...settings }), since, (k) => handled.has(k));
      expect(r.problem).toBeNull();
      for (const m of r.messages) for (const k of m.keys) handled.add(k);
      return r.messages.map((m) => notificationText(m, { lang: 'de', private: false, now }));
    };
    const create = async (appId: string, tableId: string, values: Record<string, unknown>) => {
      const r = await user.execute({ type: 'record.create', appId, tableId, values: values as FieldValues });
      if (!r.ok) throw Error(r.error.message);
      return r.record!;
    };
    const template = async (name: string) => unwrap(await designer.installTemplate(JSON.parse(readFileSync(new URL(`../../../schema/templates/${name}.forgetemplate.json`, import.meta.url), 'utf8')), { withData: false })).appId;
    /** App „Kalender & Erinnerungen“: Termine mit Zeitpunkt, Erinnerungen mit Datum und eigenem Uhrzeit-Feld. */
    const calendar = async () => {
      const made = appleAppDefinition(new Set(), cryptoRandom);
      const appId = unwrap(await designer.installApp(made.definition));
      const ev = made.event, re = made.reminder;
      unwrap(await user.updateNexusSettings({
        due: [{ appId, tableId: re.tableId, dateFieldId: re.fields.start!, doneFieldId: re.fields.done! }],
        calendar: [{ appId, tableId: ev.tableId, startFieldId: ev.fields.start!, endFieldId: ev.fields.end! }, { appId, tableId: re.tableId, startFieldId: re.fields.start! }],
      }));
      const iso = (ms: number) => new Date(ms).toISOString();
      return {
        appId, ev, re,
        event: (title: string, from: number, to: number | null = null) => create(appId, ev.tableId, { [ev.fields.title!]: title, [ev.fields.start!]: iso(from), [ev.fields.end!]: to === null ? null : iso(to) }),
        reminder: (title: string, day: string, time: string | null, done = false) => create(appId, re.tableId, { [re.fields.title!]: title, [re.fields.start!]: day, [re.fields.time!]: time, [re.fields.done!]: done }),
      };
    };
    return { ws, designer, user, tick, create, template, calendar, handled, go: (ms: number) => (now = ms) };
  }

  it('Termin genau einmal, 15 Minuten vorher; verschoben ist er ein neuer Anlass; ganztägige melden sich nicht', async () => {
    const x = await setup();
    const c = await x.calendar();
    const rec = await c.event('Zahnarzt', at(14, 30));
    await c.event('Urlaub', at(0), at(0, 0, 5));
    x.go(at(14, 14));
    expect(await x.tick()).toEqual([]);
    x.go(at(14, 15));
    expect(await x.tick()).toEqual([{ title: 'Zahnarzt', body: 'Termin um 14:30 Uhr · Kalender & Erinnerungen' }]);
    x.go(at(14, 16));
    expect(await x.tick()).toEqual([]);
    const moved = await x.user.execute({ type: 'record.update', appId: c.appId, tableId: c.ev.tableId, recordId: rec.id, patch: { [c.ev.fields.start!]: new Date(at(16)).toISOString() } as FieldValues, expectedVersion: rec.version });
    expect(moved.ok).toBe(true);
    expect(await x.tick()).toEqual([]);
    x.go(at(15, 45));
    expect((await x.tick()).map((m) => m.body)).toEqual(['Termin um 16:00 Uhr · Kalender & Erinnerungen']);
    expect(await x.tick({ events: false, eventLead: 1440 })).toEqual([]);
  });

  it('Termin nach Mitternacht mit Vorlauf am Vorabend', async () => {
    const x = await setup();
    const c = await x.calendar();
    await c.event('Nachtzug', at(0, 20, 3));
    x.go(at(23, 20));
    expect(await x.tick({ eventLead: 60 })).toEqual([{ title: 'Nachtzug', body: 'Termin am Donnerstag um 00:20 Uhr · Kalender & Erinnerungen' }]);
  });

  it('Aufgabe zur Uhrzeit aus dem eigenen Uhrzeit-Feld; ohne Uhrzeit, erledigt oder von vor dem Einschalten nicht', async () => {
    const x = await setup();
    const c = await x.calendar();
    await c.reminder('Paket abholen', '2026-12-02', '17:30');
    await c.reminder('Irgendwann heute', '2026-12-02', null);
    await c.reminder('Schon fertig', '2026-12-02', '17:30', true);
    await c.reminder('Von früher', '2026-12-02', '09:00');
    x.go(at(17, 29));
    expect(await x.tick({}, at(10))).toEqual([]);
    x.go(at(17, 30));
    const first = await x.user.dueNotifications(on({ overview: false }), at(10), () => false);
    expect(first.messages).toMatchObject([{ kind: 'task', dueAt: at(17, 30), expiresAt: at(17, 30, 3), target: { kind: 'record', appId: c.appId, tableId: c.re.tableId } }]);
    expect(await x.tick({}, at(10))).toEqual([{ title: 'Paket abholen', body: 'Aufgabe um 17:30 Uhr · Kalender & Erinnerungen' }]);
    expect(await x.tick({}, at(10))).toEqual([]);
    expect(await x.tick({ tasks: false }, at(8))).toEqual([]);
  });

  it('Aufgabe aus einem Zeitpunktfeld; Verspätetes wartet auf das Ende der Ruhezeit, Pünktliches nicht', async () => {
    const x = await setup();
    const c = await x.calendar();
    await c.event('Spät', at(21));
    await c.event('In der Ruhezeit', at(23));
    await c.event('Ohne Uhrzeit', at(0));
    // Termine hier als Aufgabenquelle: Sie melden sich dann als Aufgabe, nicht zusätzlich als Termin
    unwrap(await x.user.updateNexusSettings({ due: [{ appId: c.appId, tableId: c.ev.tableId, dateFieldId: c.ev.fields.start! }] }));
    x.go(at(23)); // der Server war seit 21 Uhr aus
    expect((await x.tick()).map((m) => m.title)).toEqual(['In der Ruhezeit']);
    x.go(at(6, 59, 3));
    expect(await x.tick()).toEqual([]);
    x.go(at(7, 0, 3));
    expect(await x.tick()).toEqual([{ title: 'Spät', body: 'Aufgabe am Mittwoch um 21:00 Uhr · Kalender & Erinnerungen' }]);
  });

  it('mit Apple abgeglichene Erinnerungen meldet Apple, abgeglichene Termine CUONG OS; beides umstellbar und nur bei eingeschaltetem Abgleich', async () => {
    const x = await setup();
    const c = await x.calendar();
    const linked = [await c.reminder('Erinnerung bei Apple', '2026-12-02', '12:00'), await c.event('Termin bei Apple', at(12, 10))];
    await c.reminder('Nur hier', '2026-12-02', '12:00');
    const link = (id: string, kind: 'event' | 'reminder') => ({ id, kind, listId: id, listTitle: id, writable: true, appId: c.appId, tableId: (kind === 'event' ? c.ev : c.re).tableId, fields: (kind === 'event' ? c.ev : c.re).fields, direction: 'both' });
    const apple = (enabled: boolean) => x.ws.storage.transaction(async (tx) => {
      const [row] = await tx.all<{ settings: string }>('SELECT settings FROM _forge_workspace');
      await tx.run('UPDATE _forge_workspace SET settings = ?', [JSON.stringify({ ...JSON.parse(row!.settings), apple: { url: 'http://127.0.0.1:1', token: 'apple-test-schluessel', enabled, links: [link('l1', 'reminder'), link('l2', 'event')] } })]);
      await saveExternalPair(tx, 'l1', { externalId: 'a', recordId: linked[0]!.id, base: {} }, '2026-12-02T00:00:00.000Z');
      await saveExternalPair(tx, 'l2', { externalId: 'b', recordId: linked[1]!.id, base: {} }, '2026-12-02T00:00:00.000Z');
    }, 'write');
    const titles = async (settings: Partial<NotifySettings> = {}) => (await x.user.dueNotifications(on({ overview: false, ...settings }), at(0), () => false)).messages.map((m) => notificationText(m, { lang: 'de', private: false, now: at(12) }).title);
    await apple(true);
    x.go(at(12));
    expect(await titles()).toEqual(['Termin bei Apple', 'Nur hier']);
    expect(await titles({ appleEvents: false, appleReminders: true })).toEqual(['Erinnerung bei Apple', 'Nur hier']);
    await apple(false);
    expect(await titles()).toEqual(['Termin bei Apple', 'Erinnerung bei Apple', 'Nur hier']);
  });

  it('Hinweise und Freigaben aus Automationen: ungelesen, einmal, in der Ruhezeit erst danach', async () => {
    const x = await setup(at(10));
    const def = JSON.parse(readFileSync(new URL('../../definition/test/fixtures/v1/automationen.forge.json', import.meta.url), 'utf8'));
    def.automations = [
      { id: 'aut_hinweis0001', name: 'Eingang', tableId: 'tbl_aufgaben0001', trigger: { kind: 'record_created' }, actions: [{ kind: 'notify', message: 'Neue Aufgabe' }] },
      { id: 'aut_freigabe001', name: 'Abschluss', tableId: 'tbl_aufgaben0001', approval: true, trigger: { kind: 'record_created' }, actions: [{ kind: 'notify', message: 'Nie ohne Freigabe' }] },
    ];
    unwrap(await x.designer.installApp(def));
    const add = async (title: string) => {
      const r = await x.create('app_aufgaben0001', 'tbl_aufgaben0001', { fld_titel000001: title });
      await x.user.automationsIdle();
      return r;
    };
    const rec = await add('Dach');
    const raw = await x.user.dueNotifications(on({ overview: false }), at(0), () => false);
    expect(raw.messages.map((m) => m.target)).toEqual([{ kind: 'record', appId: 'app_aufgaben0001', tableId: 'tbl_aufgaben0001', recordId: rec.id }, { kind: 'notices' }]);
    expect(await x.tick()).toEqual([{ title: 'Neue Aufgabe', body: 'Dach · Eingang' }, { title: 'Freigabe nötig: Abschluss', body: 'Dach' }]);
    expect(await x.tick()).toEqual([]);

    x.go(at(23));
    await add('Keller');
    expect(await x.tick()).toEqual([]);
    await add('Gelesen');
    await x.user.markNoticesRead([(await x.user.automationNotices())[0]!.id]);
    x.go(at(7, 0, 3));
    expect((await x.tick()).map((m) => m.body)).toEqual(['Keller · Eingang', 'Keller', 'Gelesen']);
    x.go(at(12, 0, 3));
    await add('Aus');
    expect(await x.tick({ notices: false })).toEqual([]);
    expect(await x.tick({}, at(13, 0, 3))).toEqual([]); // erst danach eingeschaltet
  });

  it('Tagesübersicht: einmal am Tag zur eingestellten Zeit mit Terminen, Fälligem, Kontakten, Fokus und Ziel des Tages', async () => {
    const x = await setup(at(6));
    const c = await x.calendar();
    const appLife = await x.template('lifeos');
    unwrap(await x.designer.lifeOsSetupDay(appLife));
    const crm = await x.template('crm');
    const people = (await x.user.getDefinition(crm)).tables.find((t) => t.key === 'kontakte')!;
    const person = (name: string, reminders: unknown) => x.create(crm, people.id, { [people.primaryFieldId]: name, [people.fields.find((f) => f.key === 'termine')!.id]: typeof reminders === 'string' ? reminders : JSON.stringify(reminders) });
    await person('Anna', [{ id: '1', date: '2026-11-20', reason: 'Anrufen' }]);
    await person('Ben', [{ id: '2', date: '2026-12-02', reason: 'Treffen' }]);
    await person('Später', [{ id: '3', date: '2026-12-03', reason: 'Treffen' }]);
    await person('Erledigt', [{ id: '4', date: '2026-12-01', reason: 'Treffen', done: true }]);
    await person('Unlesbar', '{');
    await c.event('Zahnarzt', at(9));
    await c.event('Urlaub', at(0), at(0, 0, 5));
    const paket = await c.reminder('Paket', '2026-12-02', '17:30');
    await c.reminder('Steuer', '2026-11-30', null);
    unwrap(await x.user.setPlanFocus('2026-12-02', [{ appId: c.appId, tableId: c.re.tableId, recordId: paket.id }]));

    const morning = { overview: true, events: false };
    x.go(at(6, 59));
    expect(await x.tick(morning)).toEqual([]);
    x.go(at(7));
    const raw = await x.user.dueNotifications(on(morning), at(0), () => false);
    expect(raw.messages).toMatchObject([{ kind: 'overview', keys: ['o:2026-12-02'], dueAt: at(7), expiresAt: at(12), target: { kind: 'app', appId: appLife } }]);
    expect(await x.tick(morning)).toEqual([{ title: 'Mittwoch, 2. Dezember', body: '2 Termine: Urlaub, 09:00 Zahnarzt\n1 Aufgabe: Paket\n1 überfällig\n2 Kontakte: Ben, Anna\nFokus: Paket\nZiel des Tages: noch offen' }]);
    x.go(at(8));
    expect(await x.tick(morning)).toEqual([]);
    unwrap(await x.user.lifeOsSaveDay(appLife, { goal: 'Angebot abschicken' }));
    expect((await x.user.dueNotifications(on(morning), at(0), () => false)).messages.map((m) => notificationText(m, { lang: 'de', private: false, now: at(8) }).body.split('\n').at(-1))).toEqual(['Ziel des Tages: Angebot abschicken']);

    x.handled.clear();
    x.go(at(11, 59));
    expect(await x.tick(morning, at(8))).toEqual([]); // nach 7 Uhr eingeschaltet: erst morgen
    expect(await x.tick(morning)).toHaveLength(1); // der Server war morgens aus
    x.handled.clear();
    x.go(at(12));
    expect(await x.tick(morning)).toEqual([]);
  });

  it('Tagesübersicht ohne Life OS und ohne Einträge kommt trotzdem und führt zur Planung', async () => {
    const x = await setup(at(7));
    const r = await x.user.dueNotifications(on(), at(0), () => false);
    expect(r).toMatchObject({ problem: null, messages: [{ target: { kind: 'planning' } }] });
    expect(notificationText(r.messages[0]!, { lang: 'de', private: false, now: at(7) }).body).toBe('Keine Termine, nichts fällig');
  });

  it('scheitert ein Teil, kommen die übrigen trotzdem und der Grund wird genannt', async () => {
    const x = await setup();
    const c = await x.calendar();
    await c.reminder('Paket', '2026-12-02', '17:30');
    x.go(at(17, 30));
    x.user.calendarEvents = () => Promise.reject(new Error('Kalender defekt'));
    const r = await x.user.dueNotifications(on({ overview: false }), at(0), () => false);
    expect(r.problem).toBe('Kalender defekt');
    expect(r.messages.map((m) => m.kind)).toEqual(['task']);
  });
});
