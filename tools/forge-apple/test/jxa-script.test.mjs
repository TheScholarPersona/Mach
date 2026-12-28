// Führt das macOS-Skript (JXA_SCRIPT) gegen eine nachgebaute Objective-C-Brücke aus. Das ersetzt keinen Test auf einem Mac, prüft aber
// jeden Weg des Skripts: Rechte, Listen, Lesen, Anlegen, Ändern, Löschen, Serien, Teilnehmer, Wecker und Fehler.
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { JXA_SCRIPT } from '../apple-bridge.mjs';

const UNDEFINED = 2 ** 63; // NSDateComponentUndefined

/** Kleine Nachbildung: Objekte mit valueForKey/setValueForKey, nil, NSArray, NSDate, EventKit. */
function world({ status = 3, grant = null } = {}) {
  const nil = { isNil: () => true };
  const box = (v) => ({ boxed: v, isNil: () => false });
  const wrap = (v) => (v === undefined || v === null ? nil : typeof v === 'object' && ('isNil' in v || v.kvc) ? v : box(v));
  const array = (list) => ({ isNil: () => false, count: list.length, objectAtIndex: (i) => list[i], list });
  const known = {
    calendar: ['calendarIdentifier', 'title', 'allowsContentModifications'],
    event: ['calendar', 'title', 'notes', 'location', 'allDay', 'startDate', 'endDate', 'occurrenceDate', 'calendarItemIdentifier', 'hasRecurrenceRules', 'isDetached', 'hasAttendees', 'lastModifiedDate', 'creationDate', 'timeZone', 'alarms'],
    reminder: ['calendar', 'title', 'notes', 'completed', 'priority', 'dueDateComponents', 'calendarItemIdentifier', 'hasRecurrenceRules', 'lastModifiedDate', 'creationDate', 'alarms'],
    components: ['calendar', 'year', 'month', 'day', 'hour', 'minute', 'second'],
    alarm: ['absoluteDate'],
    container: ['identifier', 'name', 'type'],
    contact: ['identifier', 'givenName', 'familyName', 'organizationName', 'phoneNumbers', 'emailAddresses', 'birthday'],
    labeled: ['label', 'value'],
    phone: ['stringValue'],
  };
  const make = (type, values = {}) => {
    const v = { ...values };
    const key = (k) => {
      const name = k.boxed;
      if (!known[type].includes(name)) throw new Error(`${type}: Schlüssel ${name} gibt es nicht`);
      return name;
    };
    return {
      kvc: true, type, v, isNil: () => false,
      valueForKey: (k) => { const n = key(k); return type === 'components' && v[n] === undefined ? box(UNDEFINED) : wrap(v[n]); },
      setValueForKey(value, k) { v[key(k)] = value?.isNil?.() ? undefined : value?.kvc || value?.list ? value : value.boxed; },
      isKindOfClass: (c) => c === type,
      addAlarm(a) { v.alarms = array([...(v.alarms?.list ?? []), a]); },
      removeAlarm(a) { v.alarms = array((v.alarms?.list ?? []).filter((x) => x !== a)); },
    };
  };
  const cal = (id, title, writable = true) => make('calendar', { calendarIdentifier: id, title, allowsContentModifications: writable });
  const list = (init = []) => ({ ...array(init), addObject(o) { this.list.push(o); this.count++; } });
  const people = new Map();
  const books = [make('container', { identifier: 'k1', name: 'Card', type: 3 }), make('container', { identifier: 'k2', name: '', type: 1 })];
  const calendars = { 0: [cal('c1', 'Privat'), cal('c2', 'Abo', false)], 1: [cal('r1', 'Liste')] };
  const items = new Map();
  let next = 1;
  const state = { people, contactStatus: status, status: { 0: status, 1: status }, items, calendars, make, failSave: null, saved: 0 };
  const add = (type, listId, values) => {
    const id = values.calendarItemIdentifier ?? `x${next++}`;
    const o = make(type, { ...values, calendarItemIdentifier: id, calendar: [...calendars[0], ...calendars[1]].find((c) => c.v.calendarIdentifier === listId), lastModifiedDate: values.lastModifiedDate ?? new Date('2026-12-01T00:00:00Z') });
    items.set(id, o);
    return o;
  };
  const save = (o, error) => {
    if (state.failSave) {
      error.isNil = () => false;
      error.localizedDescription = box(state.failSave);
      return false;
    }
    o.v.calendarItemIdentifier ??= `x${next++}`;
    o.v.lastModifiedDate = new Date('2026-12-02T00:00:00Z');
    items.set(o.v.calendarItemIdentifier, o);
    state.saved++;
    return true;
  };
  const inList = (type, cals) => [...items.values()].filter((o) => o.type === type && cals.list.includes(o.v.calendar));
  const store = {
    respondsToSelector: (s) => s === 'requestFullAccessToEventsWithCompletion:',
    requestFullAccessToEventsWithCompletion(cb) { state.status[0] = grant ?? 0; cb(); },
    requestFullAccessToRemindersWithCompletion(cb) { state.status[1] = grant ?? 0; cb(); },
    calendarsForEntityType: (t) => array(calendars[t]),
    predicateForEventsWithStartDateEndDateCalendars: (from, to, cals) => ({ from: from.boxed, to: to.boxed, cals }),
    eventsMatchingPredicate: (p) => array(inList('event', p.cals).filter((e) => e.v.endDate >= p.from && e.v.startDate <= p.to)),
    predicateForIncompleteRemindersWithDueDateStartingEndingCalendars: (a, b, cals) => ({ open: true, cals }),
    predicateForCompletedRemindersWithCompletionDateStartingEndingCalendars: (a, b, cals) => ({ open: false, cals }),
    fetchRemindersMatchingPredicateCompletion: (p, cb) => cb(array(inList('reminder', p.cals).filter((r) => !!r.v.completed !== p.open))),
    calendarItemWithIdentifier: (id) => items.get(id.boxed) ?? nil,
    saveEventSpanCommitError: (o, span, c, e) => save(o, e),
    saveReminderCommitError: (o, c, e) => save(o, e),
    removeEventSpanCommitError: (o) => items.delete(o.v.calendarItemIdentifier),
    removeReminderCommitError: (o) => items.delete(o.v.calendarItemIdentifier),
  };
  const copyContact = (c) => Object.assign(make('contact', c.v), { where: c.where });
  const bookStore = {
    requestAccessForEntityTypeCompletionHandler(t, cb) { state.contactStatus = grant ?? 0; cb(); },
    containersMatchingPredicateError: (p) => array(p?.contact ? books.filter((b) => b.v.identifier === people.get(p.contact)?.where) : books),
    unifiedContactsMatchingPredicateKeysToFetchError: (p, keys, error) => {
      if (state.failSave) { error.isNil = () => false; error.localizedDescription = box(state.failSave); return nil; }
      expect(keys.list.map((k) => k.boxed)).toContain('birthday');
      return array([...people.values()].filter((c) => c.where === p.container));
    },
    unifiedContactWithIdentifierKeysToFetchError: (id) => people.get(id.boxed) ?? nil,
    executeSaveRequestError(req, error) {
      if (state.failSave) { error.isNil = () => false; error.localizedDescription = box(state.failSave); return false; }
      for (const [op, c, where] of req.ops) {
        if (op === 'delete') people.delete(c.v.identifier);
        else {
          c.v.identifier ??= `k${next++}:ABPerson`;
          c.where = where ?? c.where;
          people.set(c.v.identifier, c);
        }
      }
      return true;
    },
  };
  const $ = Object.assign((v) => (v === undefined ? { isNil: () => true } : box(v)), {
    EKEventStore: { alloc: { init: store }, authorizationStatusForEntityType: (t) => state.status[t] },
    EKEvent: 'event', EKReminder: 'reminder',
    EKAlarm: { alarmWithAbsoluteDate: (d) => make('alarm', { absoluteDate: d.boxed }) },
    NSDate: { dateWithTimeIntervalSince1970: (s) => box(new Date(s * 1000)), dateWithTimeIntervalSinceNow: () => box(new Date()) },
    NSRunLoop: { currentRunLoop: { runUntilDate() {} } },
    CNContactStore: { alloc: { init: bookStore }, authorizationStatusForEntityType: () => state.contactStatus },
    CNContact: { predicateForContactsInContainerWithIdentifier: (id) => ({ container: id.boxed }) },
    CNContainer: { predicateForContainerOfContactWithIdentifier: (id) => ({ contact: id.boxed }) },
    CNMutableContact: { alloc: { get init() { return make('contact'); } } },
    CNSaveRequest: { alloc: { get init() { return { ops: [], addContactToContainerWithIdentifier(c, w) { this.ops.push(['add', c, w.boxed]); }, updateContact(c) { this.ops.push(['update', c]); }, deleteContact(c) { this.ops.push(['delete', c]); } }; } } },
    CNLabeledValue: { labeledValueWithLabelValue: (label, value) => make('labeled', { label: label.boxed, value: value.kvc ? value : value.boxed }) },
    CNPhoneNumber: { phoneNumberWithStringValue: (s) => make('phone', { stringValue: s.boxed }) },
    NSMutableArray: { alloc: { get init() { return list(); } } },
    NSArray: { arrayWithObject: (o) => array([o]), array: array([]) },
    NSNumber: { numberWithBool: (b) => box(b), numberWithInt: (n) => box(n) },
    NSTimeZone: { localTimeZone: box('Europe/Berlin') },
    NSCalendar: { alloc: { initWithCalendarIdentifier: () => box('gregorian') }, currentCalendar: { dateFromComponents: (c) => box(new Date(c.v.year, c.v.month - 1, c.v.day, c.v.hour ?? 0, c.v.minute ?? 0)) } },
    NSDateComponents: { alloc: { get init() { return make('components'); } } },
    NSUTF8StringEncoding: 4,
    NSString: { alloc: { initWithDataEncoding: (d) => box(d) } },
    NSFileHandle: { fileHandleWithStandardInput: { readDataToEndOfFile: '' } },
  });
  // Klassen mit Methoden, die zugleich als Vergleichswert für isKindOfClass dienen
  $.EKEvent = Object.assign(Object.create(null), { eventWithEventStore: () => make('event') });
  $.EKReminder = Object.assign(Object.create(null), { reminderWithEventStore: () => make('reminder') });
  const classOf = new Map([[$.EKEvent, 'event'], [$.EKReminder, 'reminder']]);
  const patchKind = (o) => ((o.isKindOfClass = (c) => classOf.get(c) === o.type), o);
  const addPatched = (...a) => patchKind(add(...a));
  const addContact = (where, values) => {
    const c = make('contact', values);
    c.where = where;
    Object.defineProperty(c, 'mutableCopy', { get: () => copyContact(c) });
    people.set(values.identifier, c);
    return c;
  };
  const labeled = (label, value) => make('labeled', { label, value });
  const call = (action, args) => {
    $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile = JSON.stringify({ action, args });
    for (const o of items.values()) patchKind(o);
    for (const c of people.values()) if (!('mutableCopy' in c)) Object.defineProperty(c, 'mutableCopy', { get: () => copyContact(c) });
    const ctx = createContext({ $, ObjC: { import() {}, unwrap: (x) => (x && typeof x === 'object' && 'boxed' in x ? x.boxed : x) }, Date, Number, JSON, Math, String, Error });
    return JSON.parse(runInContext(`${JXA_SCRIPT}\nrun()`, ctx));
  };
  return { state, add: addPatched, addContact, labeled, call, make, array };
}

const at = (d, h = 0, m = 0, s = 0) => new Date(2026, 11, d, h, m, s);
const range = { from: '2026-12-01', to: '2027-12-01', seriesTo: '2027-03-01', limit: 5000 };

describe('macOS-Skript der Apple-Brücke (nachgebaute EventKit-Schnittstelle)', () => {
  it('meldet Rechte und Listen; ohne Erlaubnis kommt ein Fehler statt einer leeren Liste', () => {
    const w = world();
    expect(w.call('lists').value).toMatchObject({ access: { event: 'full', reminder: 'full', contact: 'full' }, contact: [{ id: 'k1', title: 'iCloud' }, { id: 'k2', title: 'Auf meinem Mac' }], event: [{ id: 'c1', title: 'Privat', writable: true }, { id: 'c2', writable: false }], reminder: [{ id: 'r1' }] });
    const denied = world({ status: 2 });
    expect(denied.call('lists').value).toMatchObject({ access: { event: 'denied' }, event: [] });
    expect(denied.call('items', { kind: 'event', listId: 'c1', ...range })).toEqual({ ok: false, error: 'access:denied' });
    // Noch nicht gefragt: Anfrage stellen, Antwort abwarten
    const asked = world({ status: 0, grant: 3 });
    expect(asked.call('items', { kind: 'event', listId: 'c1', ...range }).ok).toBe(true);
    expect(world({ status: 4 }).call('items', { kind: 'reminder', listId: 'r1', ...range })).toEqual({ ok: false, error: 'access:write-only' });
    expect(world({ status: 4 }).call('items', { kind: 'contact', listId: 'k1', ...range })).toEqual({ ok: false, error: 'access:limited' });
    expect(world({ status: 0, grant: 3 }).call('items', { kind: 'contact', listId: 'k1', ...range }).ok).toBe(true);
    expect(w.call('items', { kind: 'contact', listId: 'weg', ...range })).toEqual({ ok: false, error: 'list_missing' });
    expect(w.call('items', { kind: 'event', listId: 'weg', ...range })).toEqual({ ok: false, error: 'list_missing' });
  });

  it('liest Termine: Zeitpunkte, ganztägig, Serien und Teilnehmer', () => {
    const w = world();
    w.add('event', 'c1', { title: 'Zeit', startDate: at(30, 9), endDate: at(30, 10), notes: 'N', location: 'L' });
    w.add('event', 'c1', { title: 'Ganz', allDay: true, startDate: at(28), endDate: at(29, 23, 59, 59) });
    w.add('event', 'c1', { title: 'Serie', calendarItemIdentifier: 's', hasRecurrenceRules: true, startDate: at(31, 8), endDate: at(31, 9), occurrenceDate: at(31, 8) });
    w.add('event', 'c1', { title: 'Gäste', calendarItemIdentifier: 'g', hasAttendees: true, startDate: at(31, 8), endDate: at(31, 9) });
    const { items, truncated } = w.call('items', { kind: 'event', listId: 'c1', ...range }).value;
    const by = Object.fromEntries(items.map((i) => [i.title, i]));
    expect(truncated).toBe(false);
    expect(by.Zeit).toMatchObject({ allDay: false, start: at(30, 9).toISOString(), end: at(30, 10).toISOString(), notes: 'N', location: 'L', listId: 'c1', locked: false });
    expect(by.Ganz).toMatchObject({ allDay: true, start: '2026-12-28', end: '2026-12-29' });
    expect(by.Serie).toMatchObject({ id: 's#2026-12-31', recurring: true, locked: true });
    expect(by['Gäste']).toMatchObject({ id: 'g', recurring: false, locked: true });
    expect(w.call('items', { kind: 'event', listId: 'c1', ...range, seriesTo: '2026-12-01' }).value.items.some((i) => i.title === 'Serie')).toBe(false);
    expect(w.call('items', { kind: 'event', listId: 'c1', ...range, limit: 2 }).value).toMatchObject({ truncated: true });
  });

  it('schreibt Termine und lässt Serien und Termine mit Teilnehmern in Ruhe', () => {
    const w = world();
    w.add('event', 'c1', { calendarItemIdentifier: 's', hasRecurrenceRules: true, title: 'S', startDate: at(31, 8), endDate: at(31, 9) });
    w.add('event', 'c1', { calendarItemIdentifier: 'g', hasAttendees: true, title: 'G', startDate: at(31, 8), endDate: at(31, 9) });
    const start = at(30, 9).toISOString(), end = at(30, 10).toISOString();
    const r = w.call('apply', { kind: 'event', listId: 'c1', ops: [{ op: 'create', item: { title: 'Neu', allDay: false, start, end, notes: 'x' } }, { op: 'create', item: { title: 'Tag', allDay: true, start: '2026-12-30', end: '2026-12-31' } }, { op: 'delete', id: 's' }, { op: 'update', id: 'g', item: { title: 'y' } }, { op: 'delete', id: 's#2026-12-31' }, { op: 'update', id: 'fehlt', item: { title: 'y' } }] }).value.results;
    expect(r[0]).toMatchObject({ ok: true, item: { title: 'Neu', start, end, allDay: false, notes: 'x' } });
    expect(r[1]).toMatchObject({ ok: true, item: { start: '2026-12-30', end: '2026-12-31', allDay: true } });
    expect(r.slice(2)).toEqual([{ ok: false, error: 'item_locked' }, { ok: false, error: 'item_locked' }, { ok: true }, { ok: false, error: 'item_missing' }]);
    expect(w.state.items.get('s').v.title).toBe('S');
    const id = r[0].item.id;
    expect(w.state.items.get(id).v.timeZone).toBe('Europe/Berlin');
    const u = w.call('apply', { kind: 'event', listId: 'c1', ops: [{ op: 'update', id, item: { notes: '', start: '2026-12-29', end: '2026-12-29', allDay: true } }] }).value.results[0];
    expect(u).toMatchObject({ ok: true, item: { title: 'Neu', notes: '', start: '2026-12-29', end: '2026-12-29', allDay: true } });
    expect(w.call('apply', { kind: 'event', listId: 'c2', ops: [{ op: 'delete', id }] }).value.results[0]).toEqual({ ok: false, error: 'item_moved' });
    expect(w.call('apply', { kind: 'event', listId: 'c1', ops: [{ op: 'delete', id }] }).value.results[0]).toEqual({ ok: true });
    expect(w.call('lookup', { kind: 'event', ids: [id, 'g', 's#2026-12-31'] }).value.items.map((i) => i.id)).toEqual(['g']);
    w.state.failSave = 'Kalender ist schreibgeschützt';
    expect(w.call('apply', { kind: 'event', listId: 'c1', ops: [{ op: 'create', item: { title: 'Neu', allDay: false, start, end } }] }).value.results[0]).toEqual({ ok: false, error: 'Kalender ist schreibgeschützt' });
  });

  it('Erinnerungen: Tag, Uhrzeit mit Wecker, Priorität, erledigt, ohne Datum', () => {
    const w = world();
    const start = at(30, 18, 15).toISOString();
    const r = w.call('apply', { kind: 'reminder', listId: 'r1', ops: [{ op: 'create', item: { title: 'Milch', allDay: false, start, priority: 1 } }, { op: 'create', item: { title: 'Tag', allDay: true, start: '2026-12-31' } }, { op: 'create', item: { title: 'Irgendwann' } }] }).value.results;
    expect(r.map((x) => x.item)).toMatchObject([{ start, allDay: false, priority: 1, done: false }, { start: '2026-12-31', allDay: true }, { start: null, allDay: true }]);
    const milch = w.state.items.get(r[0].item.id);
    expect(milch.v.alarms.list.map((a) => a.v.absoluteDate.toISOString())).toEqual([start]);
    expect(w.state.items.get(r[1].item.id).v.alarms).toBeUndefined();
    // Verschieben nimmt den Wecker mit, ein eigener Wecker bliebe stehen
    const later = at(31, 7, 30).toISOString();
    w.call('apply', { kind: 'reminder', listId: 'r1', ops: [{ op: 'update', id: r[0].item.id, item: { start: later, allDay: false } }] });
    expect(milch.v.alarms.list.map((a) => a.v.absoluteDate.toISOString())).toEqual([later]);
    const done = w.call('apply', { kind: 'reminder', listId: 'r1', ops: [{ op: 'update', id: r[1].item.id, item: { done: true, start: null, allDay: true } }] }).value.results[0];
    expect(done.item).toMatchObject({ done: true, start: null });
    expect(w.call('items', { kind: 'reminder', listId: 'r1', ...range }).value.items.map((i) => i.title).sort()).toEqual(['Irgendwann', 'Milch', 'Tag']);
  });

  it('Kontakte: lesen, anlegen, ändern, löschen; weitere Nummern und Geburtstage ohne Jahr bleiben stehen', () => {
    const w = world();
    const phone = (n) => w.make('phone', { stringValue: n });
    w.addContact('k1', { identifier: 'a', givenName: 'Mara', familyName: 'Beispiel', organizationName: '', phoneNumbers: w.array([w.labeled('work', phone('1')), w.labeled('home', phone('2'))]), emailAddresses: w.array([w.labeled(undefined, 'mara@example.org')]), birthday: w.make('components', { year: 1988, month: 4, day: 12 }) });
    w.addContact('k1', { identifier: 'b', organizationName: 'Muster GmbH', birthday: w.make('components', { month: 5, day: 1 }) });
    w.addContact('k2', { identifier: 'c', givenName: 'Lokal' });
    const { items } = w.call('items', { kind: 'contact', listId: 'k1', ...range }).value;
    expect(items).toMatchObject([{ id: 'a', listId: 'k1', title: 'Mara Beispiel', phone: '1', email: 'mara@example.org', birthday: '1988-04-12', modified: '', locked: false }, { id: 'b', title: 'Muster GmbH', company: 'Muster GmbH', phone: '', birthday: null }]);
    const r = w.call('apply', { kind: 'contact', listId: 'k1', ops: [{ op: 'create', item: { given: 'Jan', family: 'Test', company: '', phone: '3', email: 'jan@example.org', birthday: '2000-02-29' } }, { op: 'update', id: 'a', item: { family: 'Neu', phone: '9', birthday: null } }, { op: 'update', id: 'b', item: { email: 'info@example.org' } }, { op: 'update', id: 'c', item: { given: 'x' } }, { op: 'update', id: 'weg', item: { given: 'x' } }, { op: 'delete', id: 'weg' }] }).value.results;
    expect(r[0]).toMatchObject({ ok: true, item: { title: 'Jan Test', phone: '3', email: 'jan@example.org', birthday: '2000-02-29' } });
    expect(r[1]).toMatchObject({ ok: true, item: { id: 'a', title: 'Mara Neu', phone: '9', birthday: null } });
    const numbers = w.state.people.get('a').v.phoneNumbers.list;
    expect(numbers.map((n) => [n.v.label, n.v.value.v.stringValue])).toEqual([['work', '9'], ['home', '2']]);
    expect(w.state.people.get('b').v.birthday.v).toEqual({ month: 5, day: 1 });
    expect(r.slice(3)).toEqual([{ ok: false, error: 'item_moved' }, { ok: false, error: 'item_missing' }, { ok: true }]);
    // Erste Nummer entfernen: die zweite rückt nach
    expect(w.call('apply', { kind: 'contact', listId: 'k1', ops: [{ op: 'update', id: 'a', item: { phone: '' } }] }).value.results[0]).toMatchObject({ item: { phone: '2' } });
    expect(w.call('apply', { kind: 'contact', listId: 'k1', ops: [{ op: 'delete', id: 'a' }] }).value.results).toEqual([{ ok: true }]);
    expect(w.call('lookup', { kind: 'contact', ids: ['a', 'c'] }).value.items).toMatchObject([{ id: 'c', listId: 'k2', title: 'Lokal' }]);
    w.state.failSave = 'Kontakte sind gesperrt';
    expect(w.call('items', { kind: 'contact', listId: 'k1', ...range })).toEqual({ ok: false, error: 'Kontakte sind gesperrt' });
    expect(w.call('apply', { kind: 'contact', listId: 'k1', ops: [{ op: 'create', item: { given: 'x' } }] }).value.results).toEqual([{ ok: false, error: 'Kontakte sind gesperrt' }]);
  });
});
