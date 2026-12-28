import { afterEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { HttpPort } from '@forge/ports';
// Das echte Hilfsprogramm mit Speicher im Arbeitsspeicher – Ende-zu-Ende über HTTP, nur EventKit ist ersetzt
import { createAppleBridge, MemoryStore } from '../../../tools/forge-apple/apple-bridge.mjs';
import { ForgeService, type AppleReport, type FieldValues } from '../src/index.ts';
import { splitName } from '../src/apple-sync.ts';

const TOKEN = 'apple-test-schluessel-0123456789';
const DAY = 86_400_000;
const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});
const http: HttpPort = {
  async request(req) {
    const res = await fetch(req.url, { method: req.method, headers: req.headers, ...(req.body !== undefined ? { body: req.body } : {}) });
    return { status: res.status, contentType: res.headers.get('content-type') ?? '', text: await res.text() };
  },
};

async function setup() {
  // Mittags am 28.12.2026 (Ortszeit), gemeinsame Uhr für beide Seiten
  let t = new Date(2026, 11, 28, 12).getTime();
  const clock = { nowMs: () => (t += 1) };
  const store = new MemoryStore(undefined, clock.nowMs);
  const server = createAppleBridge({ token: TOKEN, store });
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', http, openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.setAppleSettings({ url, token: TOKEN, enabled: true }));
  const day = (n: number) => {
    const d = new Date(2026, 11, 28 + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const at = (n: number, h: number, m = 0) => new Date(2026, 11, 28 + n, h, m).toISOString();
  const sync = async (opts = {}): Promise<AppleReport> => unwrap(await user.appleSync(opts));
  const link = async (kind: 'event' | 'reminder' | 'contact') => (await user.appleSettings()).links.find((l) => l.kind === kind)!;
  const rows = async (kind: 'event' | 'reminder' | 'contact') => {
    const l = await link(kind);
    const r = await user.query(l.appId, { tableId: l.tableId, limit: 500 });
    return r.records.map((x) => ({ id: x.id, version: x.version, ...Object.fromEntries(Object.entries(l.fields).map(([k, f]) => [k, x.values[f as string] ?? null])) }) as Record<string, unknown> & { id: string; version: number });
  };
  const write = async (kind: 'event' | 'reminder' | 'contact', id: string, patch: Record<string, unknown>) => {
    const l = await link(kind);
    const cur = (await rows(kind)).find((x) => x.id === id)!;
    const values = Object.fromEntries(Object.entries(patch).map(([k, v]) => [(l.fields as Record<string, string>)[k]!, v])) as FieldValues;
    const r = await user.execute({ type: 'record.update', appId: l.appId, tableId: l.tableId, recordId: id, patch: values, expectedVersion: cur.version });
    if (!r.ok) throw new Error(r.error.message);
  };
  const add = async (kind: 'event' | 'reminder' | 'contact', values: Record<string, unknown>) => {
    const l = await link(kind);
    const r = await user.execute({ type: 'record.create', appId: l.appId, tableId: l.tableId, values: Object.fromEntries(Object.entries(values).map(([k, v]) => [(l.fields as Record<string, string>)[k]!, v])) as FieldValues });
    if (!r.ok) throw new Error(r.error.message);
    return r.record!.id;
  };
  const drop = async (kind: 'event' | 'reminder' | 'contact', id: string) => {
    const l = await link(kind);
    const r = await user.execute({ type: 'record.delete', appId: l.appId, tableId: l.tableId, recordId: id });
    if (!r.ok) throw new Error(r.error.message);
  };
  const connect = async (kind: 'event' | 'reminder' | 'contact', listId: string, extra = {}) => unwrap(await designer.connectApple({ kind, listId, ...extra }));
  return { store, server, ws, svc, designer, user, url, day, at, sync, link, rows, write, add, drop, connect, tick: (ms: number) => (t += ms) };
}

const quiet = { createdHere: 0, updatedHere: 0, deletedHere: 0, createdThere: 0, updatedThere: 0, deletedThere: 0, readOnly: 0, problems: [] };

describe('Abgleich mit Apple (ADR-0106)', () => {
  it('erster Abgleich: App entsteht, Termine und Erinnerungen kommen an, ein zweiter Durchgang ändert nichts', async () => {
    const x = await setup();
    x.store.put('event', 'cal-privat', { title: 'Zahnarzt', location: 'Markt 1', notes: 'Karte', allDay: false, start: x.at(2, 9), end: x.at(2, 10) });
    x.store.put('event', 'cal-privat', { title: 'Urlaub', allDay: true, start: x.day(5), end: x.day(9) });
    x.store.put('reminder', 'rem-allgemein', { title: 'Reifen', allDay: true, start: x.day(3), priority: 5 });
    x.store.put('reminder', 'rem-allgemein', { title: 'Paket', allDay: false, start: x.at(0, 17, 30) });
    x.store.put('reminder', 'rem-allgemein', { title: 'Ohne Datum', done: true });
    await x.connect('event', 'cal-privat');
    const s = await x.connect('reminder', 'rem-allgemein');
    expect(s.links).toHaveLength(2);
    expect(s.links[0]!.appId).toBe(s.links[1]!.appId);
    expect(JSON.stringify(s)).not.toContain(TOKEN);

    const preview = await x.sync({ dryRun: true });
    expect(preview.executed).toBe(false);
    expect(preview.links.map((l) => l.createdHere)).toEqual([2, 3]);
    expect(await x.rows('event')).toEqual([]);

    const r = await x.sync();
    expect(r.links.map((l) => [l.createdHere, l.createdThere, l.problems])).toEqual([[2, 0, []], [3, 0, []]]);
    const ev = await x.rows('event');
    expect(ev.find((e) => e.title === 'Zahnarzt')).toMatchObject({ start: x.at(2, 9), end: x.at(2, 10), allDay: false, location: 'Markt 1', notes: 'Karte', list: 'Privat' });
    expect(ev.find((e) => e.title === 'Urlaub')).toMatchObject({ start: x.at(5, 0), end: x.at(9, 0), allDay: true });
    const re = await x.rows('reminder');
    expect(re.find((e) => e.title === 'Paket')).toMatchObject({ start: x.day(0), time: '17:30', done: false });
    expect(re.find((e) => e.title === 'Reifen')).toMatchObject({ start: x.day(3), time: null });
    expect(re.find((e) => e.title === 'Ohne Datum')).toMatchObject({ start: null, done: true });

    for (const l of (await x.sync()).links) expect(l).toMatchObject(quiet);
    // Termine erscheinen im Kalender, Erinnerungen in den Aufgaben
    const n = await x.user.nexusSettings();
    expect(n.due.some((d) => d.appId === s.appId)).toBe(true);
    expect(n.calendar?.filter((c) => c.appId === s.appId)).toHaveLength(2);
  });

  it('Änderungen beider Seiten kommen an: anlegen, ändern, erledigen, löschen', async () => {
    const x = await setup();
    const a = x.store.put('event', 'cal-privat', { title: 'Alt', allDay: false, start: x.at(2, 9), end: x.at(2, 10) });
    const b = x.store.put('event', 'cal-privat', { title: 'Weg dort', allDay: true, start: x.day(4), end: x.day(4) });
    const c = x.store.put('event', 'cal-privat', { title: 'Weg hier', allDay: true, start: x.day(6), end: x.day(6) });
    const todo = x.store.put('reminder', 'rem-allgemein', { title: 'Müll', allDay: true, start: x.day(1) });
    await x.connect('event', 'cal-privat');
    await x.connect('reminder', 'rem-allgemein');
    await x.sync();
    const id = async (title: string) => (await x.rows('event')).find((e) => e.title === title)!.id;

    await x.write('event', await id('Alt'), { title: 'Neu hier', start: x.at(3, 14), end: x.at(3, 15, 30) });
    await x.drop('event', await id('Weg hier'));
    await x.add('event', { title: 'Hier angelegt', start: x.at(7, 8) });
    x.store.remove(b.id);
    x.store.put('event', 'cal-privat', { title: 'Dort angelegt', allDay: true, start: x.day(8), end: x.day(8) });
    await x.write('reminder', (await x.rows('reminder'))[0]!.id, { done: true, priority: null });
    await x.add('reminder', { title: 'Milch', start: x.day(2), time: '18:15' });

    const r = await x.sync();
    expect(r.conflicts).toEqual([]);
    expect(r.links[0]).toMatchObject({ createdHere: 1, deletedHere: 1, createdThere: 1, updatedThere: 1, deletedThere: 1, problems: [] });
    expect(r.links[1]).toMatchObject({ createdThere: 1, updatedThere: 1, problems: [] });
    expect(x.store.get(a.id)).toMatchObject({ title: 'Neu hier', start: x.at(3, 14), end: x.at(3, 15, 30), allDay: false });
    expect(x.store.get(c.id)).toBeNull();
    expect(x.store.get(todo.id)).toMatchObject({ done: true, start: x.day(1), allDay: true });
    expect(x.store.all('event', 'cal-privat').find((e) => e.title === 'Hier angelegt')).toMatchObject({ start: x.at(7, 8), end: x.at(7, 9), allDay: false });
    expect(x.store.all('reminder', 'rem-allgemein').find((e) => e.title === 'Milch')).toMatchObject({ start: x.at(2, 18, 15), allDay: false });
    expect((await x.rows('event')).map((e) => e.title).sort()).toEqual(['Dort angelegt', 'Hier angelegt', 'Neu hier']);
    // Das von Apple ergänzte Ende steht sofort auch hier
    expect((await x.rows('event')).find((e) => e.title === 'Hier angelegt')).toMatchObject({ end: x.at(7, 9) });
    for (const l of (await x.sync()).links) expect(l).toMatchObject(quiet);
  });

  it('verschiedene Felder werden zusammengeführt, beim selben Feld gilt die spätere Änderung', async () => {
    const x = await setup();
    const a = x.store.put('event', 'cal-privat', { title: 'Treffen', location: 'A', allDay: false, start: x.at(2, 9), end: x.at(2, 10) });
    await x.connect('event', 'cal-privat');
    await x.sync();
    const id = (await x.rows('event'))[0]!.id;
    await x.write('event', id, { title: 'Treffen Team' });
    x.store.put('event', 'cal-privat', { location: 'B' }, a.id);
    expect((await x.sync()).conflicts).toEqual([]);
    expect(x.store.get(a.id)).toMatchObject({ title: 'Treffen Team', location: 'B' });
    expect((await x.rows('event'))[0]).toMatchObject({ title: 'Treffen Team', location: 'B' });

    x.store.put('event', 'cal-privat', { title: 'Apple' }, a.id);
    x.tick(1000);
    await x.write('event', id, { title: 'Cuong' });
    const r1 = await x.sync();
    expect(r1.conflicts).toEqual([expect.objectContaining({ field: 'Titel', kept: 'cuong', lost: 'Apple' })]);
    expect(x.store.get(a.id)!.title).toBe('Cuong');
    await x.write('event', id, { title: 'Früher' });
    x.tick(1000);
    x.store.put('event', 'cal-privat', { title: 'Später' }, a.id);
    expect((await x.sync()).conflicts).toEqual([expect.objectContaining({ kept: 'apple', lost: 'Früher' })]);
    expect((await x.rows('event'))[0]!.title).toBe('Später');
    for (const l of (await x.sync()).links) expect(l).toMatchObject(quiet);
  });

  it('eine Änderung schlägt eine Löschung', async () => {
    const x = await setup();
    const a = x.store.put('event', 'cal-privat', { title: 'Eins', allDay: true, start: x.day(2), end: x.day(2) });
    const b = x.store.put('event', 'cal-privat', { title: 'Zwei', allDay: true, start: x.day(3), end: x.day(3) });
    await x.connect('event', 'cal-privat');
    await x.sync();
    const rows = await x.rows('event');
    await x.drop('event', rows.find((r) => r.title === 'Eins')!.id);
    x.store.put('event', 'cal-privat', { title: 'Eins geändert' }, a.id);
    await x.write('event', rows.find((r) => r.title === 'Zwei')!.id, { title: 'Zwei geändert' });
    x.store.remove(b.id);
    await x.sync();
    expect((await x.rows('event')).map((r) => r.title).sort()).toEqual(['Eins geändert', 'Zwei geändert']);
    expect(x.store.all('event', 'cal-privat').map((e) => e.title).sort()).toEqual(['Eins geändert', 'Zwei geändert']);
    for (const l of (await x.sync()).links) expect(l).toMatchObject(quiet);
  });

  it('Serien und Termine mit Teilnehmern: nur lesen, nie zurückschreiben', async () => {
    const x = await setup();
    x.store.put('event', 'cal-privat', { title: 'Wöchentlich', allDay: false, start: x.at(1, 8), end: x.at(1, 9), recurring: true, locked: true }, `serie#${x.day(1)}`);
    x.store.put('event', 'cal-privat', { title: 'Einladung', allDay: false, start: x.at(2, 8), end: x.at(2, 9), locked: true }, 'gaeste');
    await x.connect('event', 'cal-privat');
    await x.sync();
    const rows = await x.rows('event');
    await x.write('event', rows.find((r) => r.title === 'Einladung')!.id, { title: 'Hier umbenannt' });
    await x.drop('event', rows.find((r) => r.title === 'Wöchentlich')!.id);
    const r = await x.sync();
    expect(r.links[0]).toMatchObject({ readOnly: 1, updatedThere: 0, deletedThere: 0, createdHere: 0 });
    expect(x.store.get('gaeste')!.title).toBe('Einladung');
    expect(x.store.get(`serie#${x.day(1)}`)).not.toBeNull();
    // Ausgeblendetes Vorkommen bleibt ausgeblendet; entfällt es bei Apple, verschwindet nur die Zuordnung
    expect(await x.rows('event')).toHaveLength(1);
    x.store.remove(`serie#${x.day(1)}`);
    await x.sync();
    expect(await x.rows('event')).toHaveLength(1);
  });

  it('nichts wird gelöscht, wenn das Hilfsprogramm fehlt, keinen Zugriff hat oder der Kalender weg ist', async () => {
    const x = await setup();
    for (let i = 0; i < 3; i++) x.store.put('event', 'cal-privat', { title: `T${i}`, allDay: true, start: x.day(i), end: x.day(i) });
    await x.connect('event', 'cal-privat');
    await x.sync();
    x.store.access.event = 'denied';
    const r = await x.sync();
    expect(r.links[0]!.problems[0]).toContain('nicht erlaubt');
    x.store.access.event = 'full';
    (x.store as unknown as { listsOf: { event: unknown[] } }).listsOf.event = [];
    expect((await x.sync()).links[0]!.problems[0]).toContain('gibt es nicht');
    x.server.close();
    x.server.closeAllConnections();
    const off = await x.user.appleSync();
    expect(!off.ok && off.error.code).toBe('apple.network');
    expect(await x.rows('event')).toHaveLength(3);
    expect((await x.user.appleSettings()).lastError).toContain('Keine Antwort');
  });

  it('viele Löschungen auf einmal brauchen eine Bestätigung', async () => {
    const x = await setup();
    const ids = Array.from({ length: 12 }, (_, i) => x.store.put('event', 'cal-privat', { title: `T${i}`, allDay: true, start: x.day(i), end: x.day(i) }).id);
    await x.connect('event', 'cal-privat');
    await x.sync();
    for (const id of ids) x.store.remove(id);
    const r = await x.sync();
    expect(r).toMatchObject({ executed: false, confirmDeletes: { here: 12, there: 0 } });
    expect(await x.rows('event')).toHaveLength(12);
    expect((await x.user.appleSettings()).lastReport?.confirmDeletes).toEqual({ here: 12, there: 0 });
    expect(await x.sync({ confirmDeletes: true })).toMatchObject({ executed: true });
    expect(await x.rows('event')).toHaveLength(0);
    expect((await x.user.appleSettings()).lastReport?.confirmDeletes ?? null).toBeNull();
  });

  it('mehrere Kalender in einer Tabelle: das Feld „Kalender“ entscheidet; verschobene Termine behalten ihren Eintrag', async () => {
    const x = await setup();
    const a = x.store.put('event', 'cal-privat', { title: 'Wandert', allDay: true, start: x.day(2), end: x.day(2) });
    await x.connect('event', 'cal-privat');
    await x.connect('event', 'cal-arbeit');
    await x.sync();
    await x.add('event', { title: 'Für Arbeit', start: x.at(1, 9), list: 'Arbeit' });
    await x.add('event', { title: 'Ohne Angabe', start: x.at(1, 11) });
    await x.sync();
    expect(x.store.all('event', 'cal-arbeit').map((e) => e.title)).toEqual(['Für Arbeit']);
    expect(x.store.all('event', 'cal-privat').map((e) => e.title).sort()).toEqual(['Ohne Angabe', 'Wandert']);
    const before = (await x.rows('event')).find((e) => e.title === 'Wandert')!;
    x.store.put('event', 'cal-arbeit', {}, a.id);
    await x.sync();
    const after = await x.rows('event');
    expect(after).toHaveLength(3);
    expect(after.find((e) => e.title === 'Wandert')).toMatchObject({ id: before.id, list: 'Arbeit' });
    for (const l of (await x.sync()).links) expect(l).toMatchObject(quiet);
  });

  it('vorhandene Tabelle: gleiche Einträge werden gepaart, ein Datumsfeld verliert die Uhrzeit bei Apple nicht', async () => {
    const x = await setup();
    const { appId } = unwrap(await x.designer.installTemplate((await import('../../../schema/templates/aufgaben.forgetemplate.json', { with: { type: 'json' } })).default, { withData: false }));
    const def = (await x.designer.getDefinition(appId))!;
    const { suggestAppleFields } = await import('../src/index.ts');
    const table = def.tables.find((t) => suggestAppleFields('reminder', t))!;
    const f = suggestAppleFields('reminder', table)!;
    const mk = await x.user.execute({ type: 'record.create', appId, tableId: table.id, values: { [f.title]: 'Steuer', [f.start!]: x.day(3) } as FieldValues });
    expect(mk.ok).toBe(true);
    const apple = x.store.put('reminder', 'rem-allgemein', { title: 'steuer', allDay: false, start: x.at(3, 10, 45) });
    await x.connect('reminder', 'rem-allgemein', { appId, tableId: table.id });
    await x.sync();
    expect(await x.rows('reminder')).toHaveLength(1);
    expect(x.store.all('reminder', 'rem-allgemein')).toHaveLength(1);
    await x.write('reminder', (await x.rows('reminder'))[0]!.id, { start: x.day(6) });
    await x.sync();
    expect(x.store.get(apple.id)).toMatchObject({ start: x.at(6, 10, 45), allDay: false });
    // Zweite Liste in dieselbe Tabelle: ohne Feld „Liste“ nicht möglich
    const second = await x.designer.connectApple({ kind: 'reminder', listId: 'rem-einkauf', appId, tableId: table.id });
    expect(!second.ok && second.error.code).toBe('apple.target');
  });

  it('Kennung bei Apple neu vergeben: derselbe Eintrag bleibt, nichts entsteht doppelt', async () => {
    const x = await setup();
    const a = x.store.put('event', 'cal-privat', { title: 'Konzert', allDay: false, start: x.at(4, 20), end: x.at(4, 22) });
    await x.connect('event', 'cal-privat');
    await x.sync();
    const before = (await x.rows('event'))[0]!;
    await x.write('event', before.id, { notes: 'Karten mitnehmen' });
    x.store.remove(a.id);
    const b = x.store.put('event', 'cal-privat', { title: 'Konzert', location: 'Halle', allDay: false, start: x.at(4, 20), end: x.at(4, 22) }, 'neue-kennung');
    const r = await x.sync();
    expect(r.links[0]).toMatchObject({ createdHere: 0, deletedHere: 0, createdThere: 0, deletedThere: 0, problems: [] });
    expect(await x.rows('event')).toEqual([expect.objectContaining({ id: before.id, notes: 'Karten mitnehmen', location: 'Halle' })]);
    expect(x.store.get(b.id)).toMatchObject({ notes: 'Karten mitnehmen' });
    for (const l of (await x.sync()).links) expect(l).toMatchObject(quiet);
  });

  it('Antwort geht verloren oder ein Eintrag ist unzulässig: keine Doppelten, die übrigen kommen an', async () => {
    const x = await setup();
    await x.connect('reminder', 'rem-allgemein');
    await x.add('reminder', { title: 'Eins', start: x.day(1) });
    await x.add('reminder', { title: 'Nur Uhrzeit', time: '18:00' });
    // Apple hat geschrieben, aber die Antwort kommt nicht an
    const real = http.request;
    http.request = async (req) => {
      const res = await real(req);
      if (req.url.endsWith('/apply')) throw new Error('Verbindung getrennt');
      return res;
    };
    try {
      expect((await x.sync()).links[0]!.problems[0]).toContain('Keine Antwort');
    } finally {
      http.request = real;
    }
    expect(x.store.all('reminder', 'rem-allgemein')).toHaveLength(2);
    const r = await x.sync();
    expect(r.links[0]).toMatchObject({ createdThere: 0, createdHere: 0, problems: [] });
    expect(x.store.all('reminder', 'rem-allgemein')).toHaveLength(2);
    expect((await x.rows('reminder')).find((e) => e.title === 'Nur Uhrzeit')).toMatchObject({ time: '18:00', start: null });

    await x.add('reminder', { title: 'Zu lang', notes: 'x'.repeat(100_001) });
    await x.add('reminder', { title: 'Passt' });
    const r2 = await x.sync();
    expect(r2.links[0]).toMatchObject({ createdThere: 1 });
    expect(r2.links[0]!.problems).toEqual([expect.stringContaining('Zu lang')]);
    expect(x.store.all('reminder', 'rem-allgemein').map((e) => e.title)).toContain('Passt');
  });

  it('Kontakte: Adressbuch in beide Richtungen, Namen werden aufgeteilt, weitere Angaben bleiben bei Apple stehen', async () => {
    const x = await setup();
    const a = x.store.put('contact', 'con-icloud', { given: 'Mara', family: 'Beispiel', company: 'Muster AG', phone: '+49 30 000 0001', email: 'mara@example.org', birthday: '1988-04-12' });
    const b = x.store.put('contact', 'con-icloud', { company: 'Muster GmbH', phone: '*100#' });
    const c = x.store.put('contact', 'con-icloud', { given: 'Weg', family: 'Hier' });
    const s = await x.connect('contact', 'con-icloud');
    expect((await x.user.getDefinition(s.links[0]!.appId))!.app.name).toBe('Kontakte');
    expect((await x.sync()).links[0]).toMatchObject({ createdHere: 3, createdThere: 0, problems: [] });
    const row = async (title: string) => (await x.rows('contact')).find((e) => e.title === title)!;
    expect(await row('Mara Beispiel')).toMatchObject({ company: 'Muster AG', phone: '+49300000001', email: 'mara@example.org', birthday: '1988-04-12', list: 'iCloud' });
    expect(await row('Muster GmbH')).toMatchObject({ company: 'Muster GmbH', phone: null });
    for (const l of (await x.sync()).links) expect(l).toMatchObject(quiet);

    // Hier: Nachname ändern, Firma umbenennen, löschen, neu anlegen; dort: E-Mail ändern, neu anlegen
    await x.write('contact', (await row('Mara Beispiel')).id, { title: 'Mara von der Heide' });
    await x.write('contact', (await row('Muster GmbH')).id, { title: 'Muster Holding' });
    await x.drop('contact', (await row('Weg Hier')).id);
    await x.add('contact', { title: 'Jan van Test', phone: '+49151000000' });
    x.store.put('contact', 'con-icloud', { email: 'neu@example.org' }, a.id);
    x.store.put('contact', 'con-icloud', { given: 'Vom', family: 'Telefon' });
    const r = await x.sync();
    expect(r.conflicts).toEqual([]);
    expect(r.links[0]).toMatchObject({ createdHere: 1, createdThere: 1, updatedThere: 2, deletedThere: 1, problems: [] });
    expect(x.store.get(a.id)).toMatchObject({ given: 'Mara', family: 'von der Heide', email: 'neu@example.org', phone: '+49 30 000 0001' });
    expect(x.store.get(b.id)).toMatchObject({ company: 'Muster Holding', given: '', phone: '*100#' });
    expect(x.store.get(c.id)).toBeNull();
    expect(x.store.all('contact', 'con-icloud').find((e) => e.given === 'Jan')).toMatchObject({ family: 'van Test', phone: '+49151000000' });
    expect(await row('Mara von der Heide')).toMatchObject({ email: 'neu@example.org' });
    await x.sync();
    for (const l of (await x.sync()).links) expect(l).toMatchObject(quiet);
  });

  it('Kontakte: vorhandene werden gepaart; dasselbe Feld auf beiden Seiten geändert – Apple gilt, der Wert von hier steht im Bericht', async () => {
    const x = await setup();
    await x.connect('contact', 'con-icloud');
    await x.add('contact', { title: 'Mara Beispiel', phone: '+491510000' });
    const a = x.store.put('contact', 'con-icloud', { given: 'Mara', family: 'Beispiel', email: 'mara@example.org' });
    expect((await x.sync()).links[0]).toMatchObject({ createdHere: 0, createdThere: 0 });
    expect(await x.rows('contact')).toEqual([expect.objectContaining({ email: 'mara@example.org' })]);
    await x.sync();
    await x.write('contact', (await x.rows('contact'))[0]!.id, { email: 'hier@example.org' });
    x.store.put('contact', 'con-icloud', { email: 'dort@example.org' }, a.id);
    const r = await x.sync();
    expect(r.conflicts).toEqual([expect.objectContaining({ field: 'E-Mail', kept: 'apple', lost: 'hier@example.org' })]);
    expect((await x.rows('contact'))[0]).toMatchObject({ email: 'dort@example.org' });
    // Ohne Zugriff kein Löschen
    x.store.access.contact = 'denied';
    expect((await x.sync()).links[0]!.problems[0]).toContain('Zugriff');
    expect(await x.rows('contact')).toHaveLength(1);
  });

  it('Namen aufteilen: am unveränderten Teil ausgerichtet, sonst am letzten Wort samt Namenszusatz', () => {
    expect(splitName('Mara Beispiel', null)).toEqual({ given: 'Mara', family: 'Beispiel' });
    expect(splitName('Ursula von der Heide', null)).toEqual({ given: 'Ursula', family: 'von der Heide' });
    expect(splitName('Dr. Anna Maria Test', null)).toEqual({ given: 'Dr. Anna Maria', family: 'Test' });
    expect(splitName('Prinz', null)).toEqual({ given: 'Prinz', family: '' });
    expect(splitName('Mara Beispiel Muster', { given: 'Mara', family: 'Beispiel' })).toEqual({ given: 'Mara', family: 'Beispiel Muster' });
    expect(splitName('Marlene Beispiel Muster', { given: 'Mara', family: 'Beispiel Muster' })).toEqual({ given: 'Marlene', family: 'Beispiel Muster' });
  });

  it('eine Tabelle nicht zugleich für Termine und Erinnerungen; Kopien schalten den Abgleich aus', async () => {
    const x = await setup();
    const s = await x.connect('event', 'cal-privat');
    const l = s.links[0]!;
    const both = await x.designer.connectApple({ kind: 'reminder', listId: 'rem-allgemein', appId: l.appId, tableId: l.tableId });
    expect(!both.ok && both.error.message).toContain('schon mit Terminen verbunden');
    const { detachCopy } = await import('@forge/data-engine');
    await x.ws.storage.transaction((tx) => detachCopy(tx), 'write');
    expect((await x.user.appleSettings()).enabled).toBe(false);
  });

  it('nur importieren: hier geänderte Einträge bleiben hier, Apple bleibt unberührt', async () => {
    const x = await setup();
    const a = x.store.put('event', 'cal-feiertage', { title: 'Neujahr', allDay: true, start: x.day(4), end: x.day(4) });
    const s = await x.connect('event', 'cal-feiertage', { direction: 'both' });
    expect(s.links[0]!.direction).toBe('import'); // Kalender ist nur lesbar
    await x.sync();
    await x.add('event', { title: 'Eigenes', start: x.at(1, 9) });
    await x.drop('event', (await x.rows('event')).find((e) => e.title === 'Neujahr')!.id);
    const r = await x.sync();
    expect(r.links[0]).toMatchObject({ createdThere: 0, deletedThere: 0 });
    expect(x.store.all('event', 'cal-feiertage').map((e) => e.id)).toEqual([a.id]);
  });

  it('weit entfernte Termine werden nachgeschlagen statt gelöscht; alte erledigte Erinnerungen bleiben', async () => {
    const x = await setup();
    const a = x.store.put('event', 'cal-privat', { title: 'Verschoben', allDay: true, start: x.day(2), end: x.day(2) });
    const b = x.store.put('reminder', 'rem-allgemein', { title: 'Erledigt', allDay: true, start: x.day(1) });
    await x.connect('event', 'cal-privat');
    await x.connect('reminder', 'rem-allgemein');
    await x.sync();
    x.store.put('event', 'cal-privat', { start: x.day(700), end: x.day(700) }, a.id);
    x.store.put('reminder', 'rem-allgemein', { done: true }, b.id);
    await x.sync();
    expect((await x.rows('event'))[0]).toMatchObject({ start: x.at(700, 0) });
    x.tick(60 * DAY);
    const r = await x.sync();
    for (const l of r.links) expect(l).toMatchObject({ deletedHere: 0, createdThere: 0 });
    expect((await x.rows('reminder'))[0]).toMatchObject({ title: 'Erledigt', done: true });
  });

  it('Rechte, Trennen und Löschen der App', async () => {
    const x = await setup();
    x.store.put('event', 'cal-privat', { title: 'Bleibt', allDay: true, start: x.day(2), end: x.day(2) });
    expect((await x.user.connectApple({ kind: 'event', listId: 'cal-privat' })).ok).toBe(false);
    expect((await x.user.setAppleSettings({ url: x.url, enabled: false })).ok).toBe(false);
    expect((await x.designer.setAppleSettings({ url: 'http://elsewhere:1', enabled: true })).ok).toBe(false);
    await x.connect('event', 'cal-privat');
    expect((await x.designer.connectApple({ kind: 'event', listId: 'cal-privat' })).ok).toBe(false);
    await x.sync();
    const count = async () => Number((await x.ws.storage.transaction((tx) => tx.all<{ n: number }>('SELECT count(*) AS n FROM _forge_external_link'), 'read'))[0]!.n);
    expect(await count()).toBe(1);
    const l = await x.link('event');
    const s = unwrap(await x.designer.disconnectApple(l.id));
    expect(s.links).toEqual([]);
    expect(await count()).toBe(0);
    expect(x.store.all('event', 'cal-privat')).toHaveLength(1);
    // Erneut verbinden: dieselbe App, keine Doppelten
    const again = await x.connect('event', 'cal-privat');
    expect(again.links[0]!.appId).toBe(l.appId);
    await x.sync();
    expect(await x.rows('event')).toHaveLength(1);
    unwrap(await x.designer.deleteApp(l.appId, { confirmName: 'Kalender & Erinnerungen' }));
    expect((await x.user.appleSettings()).links).toEqual([]);
    expect(await count()).toBe(0);
    expect(x.store.all('event', 'cal-privat')).toHaveLength(1);
    // Ausgeschaltet: kein Durchgang, die Vorschau bleibt möglich
    unwrap(await x.designer.setAppleSettings({ url: x.url, enabled: false }));
    const off = await x.user.appleSync();
    expect(!off.ok && off.error.code).toBe('apple.off');
  });
});
