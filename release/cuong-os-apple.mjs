#!/usr/bin/env node
// CUONG-OS-Apple-Brücke (ADR-0106) – kleines Programm für den Mac, ohne Abhängigkeiten.
//
// Ein Browser kommt an Apple Kalender, Erinnerungen und Kontakte nicht heran. Dieses Programm liest und schreibt sie über EventKit
// und Contacts (Programmierschnittstellen von macOS, angesprochen mit dem eingebauten „osascript“) und stellt sie CUONG OS auf dem
// eigenen Rechner bereit. Es speichert selbst keine Einträge und schickt nichts ins Internet. Den Abgleich plant CUONG OS.
//
//   node cuong-os-apple.mjs            [--port 8790] [--host 127.0.0.1] [--data ./cuong-os-apple-daten]
//   node cuong-os-apple.mjs --check    nur lesen: Zugriff, Kalender und Listen anzeigen (zuerst ausführen)
//   node cuong-os-apple.mjs --demo     Beispieldaten im Arbeitsspeicher statt der echten Kalender (läuft auf jedem System)
//
//   Zugangsschlüssel: Umgebungsvariable FORGE_APPLE_TOKEN, sonst aus <data>/zugangsschluessel.txt; fehlt die Datei, wird ein
//   Schlüssel erzeugt, dort gespeichert (nur für den Besitzer lesbar) und beim Start ausgegeben.
//   Beim ersten Start fragt macOS nach dem Zugriff auf Kalender, Erinnerungen und Kontakte (Systemeinstellungen → Datenschutz & Sicherheit).
//
// Mit Schlüssel (Kopfzeile „Authorization: Bearer <Schlüssel>“), kind = "event" | "reminder" | "contact":
//   GET  /apple/v1/lists    → { access: { event, reminder, contact }, event: [{ id, title, writable }], reminder: [...], contact: [...] }
//   POST /apple/v1/items    { kind, listId, from, to, seriesTo? } → { items, truncated }
//   POST /apple/v1/lookup   { kind, ids } → { items }            (fehlende IDs gibt es nicht mehr)
//   POST /apple/v1/apply    { kind, listId, ops: [{ op: "create"|"update"|"delete", id?, item? }] } → { results: [{ ok, item?, error? }] }
// Ohne Schlüssel:
//   GET  /_status           { server, version, mode } – ohne Daten
//
// Nur lesen: Vorkommen von Terminserien und Termine mit Teilnehmern (`locked`) – sonst verschickte macOS Einladungen oder Absagen.
// Kontakte: Name, Firma, erste Telefonnummer, erste E-Mail, Geburtstag; weitere Nummern bleiben unberührt, Notizen gibt macOS nicht frei.
// Zeiten: ganztägig = Kalendertag JJJJ-MM-TT (Ende = letzter Tag), sonst Zeitpunkt in UTC (ISO 8601).
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const APPLE_PROTOCOL = 1;
export const MAX_OPS = 200;
export const MAX_ITEMS = 5000;
const MAX_BODY = 4 * 1024 * 1024;
const KINDS = new Set(['event', 'reminder', 'contact']);
const CONTACT_TEXT = { given: 200, family: 200, company: 300, phone: 60, email: 254 };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const PRIORITIES = new Set([0, 1, 5, 9]);

const isDay = (v) => {
  if (typeof v !== 'string' || !DAY_RE.test(v)) return false;
  const ms = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(v); // „30. Februar“ rechnet JavaScript sonst weiter
};
const isInstant = (v) => typeof v === 'string' && INSTANT_RE.test(v) && Number.isFinite(Date.parse(v));
const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 300;

/** Prüft einen zu schreibenden Eintrag; liefert den bereinigten Eintrag oder einen Fehlertext. */
export function checkItem(kind, input, creating) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'item fehlt' };
  const item = {};
  if (kind === 'contact') {
    for (const [k, max] of Object.entries(CONTACT_TEXT)) {
      if (!(k in input)) continue;
      if (typeof input[k] !== 'string' || input[k].length > max) return { error: `${k} ungültig` };
      item[k] = input[k];
    }
    if ('birthday' in input) {
      if (input.birthday !== null && !isDay(input.birthday)) return { error: 'birthday ungültig' };
      item.birthday = input.birthday;
    }
    if (creating && !item.given?.trim() && !item.family?.trim() && !item.company?.trim()) return { error: 'Name fehlt' };
    return { item };
  }
  if ('title' in input || creating) {
    if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 1000) return { error: 'title fehlt oder ist zu lang' };
    item.title = input.title;
  }
  if ('notes' in input) {
    if (typeof input.notes !== 'string' || input.notes.length > 100_000) return { error: 'notes ungültig' };
    item.notes = input.notes;
  }
  if (kind === 'event' && 'location' in input) {
    if (typeof input.location !== 'string' || input.location.length > 2000) return { error: 'location ungültig' };
    item.location = input.location;
  }
  if ('start' in input || (creating && kind === 'event')) {
    const allDay = input.allDay === true;
    const ok = allDay ? isDay : isInstant;
    if (kind === 'event') {
      if (!ok(input.start) || !ok(input.end) || input.end < input.start) return { error: 'start und end ungültig' };
      item.end = input.end;
    } else if (input.start !== null && !ok(input.start)) return { error: 'start ungültig' };
    item.start = input.start;
    item.allDay = allDay;
  }
  if (kind === 'reminder') {
    if ('done' in input) {
      if (typeof input.done !== 'boolean') return { error: 'done ungültig' };
      item.done = input.done;
    }
    if ('priority' in input) {
      if (!PRIORITIES.has(input.priority)) return { error: 'priority ungültig (0, 1, 5 oder 9)' };
      item.priority = input.priority;
    }
  }
  return { item };
}

// ---------- EventKit über osascript (JavaScript for Automation) ----------
// Daten gehen über die Standardeingabe hinein und als JSON heraus – nie in den Programmtext.
// Werte werden durchgehend über valueForKey/setValueForKey gelesen und geschrieben (gleiches Verhalten für Text, Zahl und Ja/Nein).
export const JXA_SCRIPT = String.raw`
ObjC.import('Foundation');
ObjC.import('EventKit');
ObjC.import('Contacts');
const store = $.EKEventStore.alloc.init;
const book = $.CNContactStore.alloc.init;
const TYPE = { event: 0, reminder: 1 };
const FULL = 3;
const pad = (n) => (n < 10 ? '0' : '') + n;
const dayText = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const at = (day, h, m, s) => { const p = day.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2], h, m, s); };
const nsDate = (d) => $.NSDate.dateWithTimeIntervalSince1970(d.getTime() / 1000);
const isNil = (o) => o === undefined || o === null || (typeof o.isNil === 'function' && o.isNil());
const raw = (o, key) => o.valueForKey($(key));
const get = (o, key) => { const v = raw(o, key); if (isNil(v)) return null; const u = ObjC.unwrap(v); return u === undefined ? null : u; };
const text = (o, key) => { const v = get(o, key); return v === null ? '' : String(v); };
const flag = (o, key) => { const v = get(o, key); return v === true || Number(v) === 1; };
const boxed = (v) => v === null ? $() : typeof v === 'string' ? $(v) : typeof v === 'boolean' ? $.NSNumber.numberWithBool(v) : typeof v === 'number' ? $.NSNumber.numberWithInt(v) : v;
const set = (o, key, value) => o.setValueForKey(boxed(value), $(key));
const wait = (done, ms) => {
  const until = Date.now() + ms;
  while (!done() && Date.now() < until) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.05));
  return done();
};
const each = (arr, fn) => { const n = isNil(arr) ? 0 : Number(arr.count); for (let i = 0; i < n; i++) fn(arr.objectAtIndex(i)); };

function status(kind) { return Number(kind === 'contact' ? $.CNContactStore.authorizationStatusForEntityType(0) : $.EKEventStore.authorizationStatusForEntityType(TYPE[kind])); }
function access(kind) {
  if (status(kind) === 0) {
    let answered = false;
    const cb = () => { answered = true; };
    if (kind === 'contact') book.requestAccessForEntityTypeCompletionHandler(0, cb);
    else if (store.respondsToSelector('requestFullAccessToEventsWithCompletion:')) {
      if (kind === 'event') store.requestFullAccessToEventsWithCompletion(cb);
      else store.requestFullAccessToRemindersWithCompletion(cb);
    } else store.requestAccessToEntityTypeCompletion(TYPE[kind], cb);
    wait(() => answered || status(kind) !== 0, 120000);
  }
  const s = status(kind);
  return s === FULL ? 'full' : s === 0 ? 'open' : s === 4 ? (kind === 'contact' ? 'limited' : 'write-only') : 'denied';
}
function need(kind) { const a = access(kind); if (a !== 'full') throw new Error('access:' + a); }
function calendarOf(kind, id) {
  let found = null;
  each(store.calendarsForEntityType(TYPE[kind]), (c) => { if (text(c, 'calendarIdentifier') === id) found = c; });
  if (!found) throw new Error('list_missing');
  return found;
}
const only = (c) => $.NSArray.arrayWithObject(c);
const modifiedOf = (o) => { const d = get(o, 'lastModifiedDate') || get(o, 'creationDate'); return d ? d.toISOString() : new Date(0).toISOString(); };
const listOf = (o) => text(raw(o, 'calendar'), 'calendarIdentifier');

function eventItem(e) {
  const recurring = flag(e, 'hasRecurrenceRules') || flag(e, 'isDetached');
  const allDay = flag(e, 'allDay');
  const s = get(e, 'startDate');
  let n = get(e, 'endDate') || s;
  if (allDay && n > s) n = new Date(n.getTime() - 1000);
  const id = text(e, 'calendarItemIdentifier');
  const occurrence = get(e, 'occurrenceDate') || s;
  return {
    id: recurring ? id + '#' + dayText(occurrence) : id, listId: listOf(e), title: text(e, 'title'), notes: text(e, 'notes'), location: text(e, 'location'),
    allDay, start: allDay ? dayText(s) : s.toISOString(), end: allDay ? dayText(n < s ? s : n) : n.toISOString(),
    done: false, priority: 0, modified: modifiedOf(e), recurring, locked: recurring || flag(e, 'hasAttendees'),
  };
}
function dueOf(r) {
  const c = raw(r, 'dueDateComponents');
  if (isNil(c)) return { start: null, allDay: true };
  const part = (k) => { const v = Number(get(c, k)); return v >= 0 && v < 100000 ? v : null; };
  const y = part('year'), m = part('month'), d = part('day');
  if (!y || !m || !d) return { start: null, allDay: true };
  if (part('hour') === null) return { start: y + '-' + pad(m) + '-' + pad(d), allDay: true };
  const when = ObjC.unwrap($.NSCalendar.currentCalendar.dateFromComponents(c));
  return { start: when.toISOString(), allDay: false };
}
function reminderItem(r) {
  const due = dueOf(r);
  const p = Number(get(r, 'priority')) || 0;
  return {
    id: text(r, 'calendarItemIdentifier'), listId: listOf(r), title: text(r, 'title'), notes: text(r, 'notes'), location: '',
    allDay: due.allDay, start: due.start, end: null, done: flag(r, 'completed'), priority: p === 0 ? 0 : p < 5 ? 1 : p === 5 ? 5 : 9,
    modified: modifiedOf(r), recurring: flag(r, 'hasRecurrenceRules'), locked: false,
  };
}
function fetchReminders(predicate) {
  let out = null;
  store.fetchRemindersMatchingPredicateCompletion(predicate, (list) => { out = isNil(list) ? $.NSArray.array : list; });
  if (!wait(() => out !== null, 30000)) throw new Error('reminders_timeout');
  return out;
}

function setEvent(e, it) {
  if ('title' in it) set(e, 'title', it.title);
  if ('notes' in it) set(e, 'notes', it.notes || null);
  if ('location' in it) set(e, 'location', it.location || null);
  if ('start' in it) {
    set(e, 'allDay', !!it.allDay);
    set(e, 'startDate', nsDate(it.allDay ? at(it.start, 0, 0, 0) : new Date(it.start)));
    set(e, 'endDate', nsDate(it.allDay ? at(it.end, 23, 59, 59) : new Date(it.end)));
  }
}
/** Wecker zur Fälligkeit mitführen: nur einen Wecker genau zur alten Fälligkeit ersetzen, andere bleiben. */
function moveAlarm(r, before, after) {
  try {
    const old = [];
    each(raw(r, 'alarms'), (a) => { const d = get(a, 'absoluteDate'); if (d && before && Math.abs(d.getTime() - Date.parse(before)) < 1000) old.push(a); });
    for (const a of old) r.removeAlarm(a);
    const n = isNil(raw(r, 'alarms')) ? 0 : Number(raw(r, 'alarms').count);
    if (after && !n) r.addAlarm($.EKAlarm.alarmWithAbsoluteDate(nsDate(new Date(after))));
  } catch (x) { /* ohne Wecker weiter – die Fälligkeit selbst ist gesetzt */ }
}
function setReminder(r, it) {
  if ('title' in it) set(r, 'title', it.title);
  if ('notes' in it) set(r, 'notes', it.notes || null);
  if ('priority' in it) set(r, 'priority', it.priority);
  if ('start' in it) {
    const was = dueOf(r);
    if (it.start === null) set(r, 'dueDateComponents', null);
    else {
      const c = $.NSDateComponents.alloc.init;
      set(c, 'calendar', $.NSCalendar.alloc.initWithCalendarIdentifier($('gregorian')));
      const d = it.allDay ? at(it.start, 0, 0, 0) : new Date(it.start);
      set(c, 'year', d.getFullYear()); set(c, 'month', d.getMonth() + 1); set(c, 'day', d.getDate());
      if (!it.allDay) { set(c, 'hour', d.getHours()); set(c, 'minute', d.getMinutes()); set(c, 'second', 0); }
      set(r, 'dueDateComponents', c);
    }
    moveAlarm(r, was.allDay ? null : was.start, it.start && !it.allDay ? it.start : null);
  }
  if ('done' in it) set(r, 'completed', it.done);
}
// ---------- Kontakte ----------
const CONTACT_KEYS = ['identifier', 'givenName', 'familyName', 'organizationName', 'phoneNumbers', 'emailAddresses', 'birthday'];
const contactKeys = () => { const a = $.NSMutableArray.alloc.init; for (const k of CONTACT_KEYS) a.addObject($(k)); return a; };
const containers = (predicate) => book.containersMatchingPredicateError(predicate, $());
const containerTitle = (c) => { const n = text(c, 'name'), t = Number(get(c, 'type')); return t === 3 && (!n || n === 'Card') ? 'iCloud' : n || (t === 1 ? 'Auf meinem Mac' : t === 2 ? 'Exchange' : 'Kontakte'); };
const firstOf = (c, key) => { const a = raw(c, key); return isNil(a) || !Number(a.count) ? null : a.objectAtIndex(0); };
function contactItem(c, listId) {
  const phone = firstOf(c, 'phoneNumbers'), mail = firstOf(c, 'emailAddresses'), b = raw(c, 'birthday');
  const given = text(c, 'givenName'), family = text(c, 'familyName'), company = text(c, 'organizationName');
  let birthday = null;
  if (!isNil(b)) {
    const y = Number(get(b, 'year')), m = Number(get(b, 'month')), d = Number(get(b, 'day'));
    // Geburtstage ohne Jahr bleiben bei Apple stehen und erscheinen hier leer
    if (y > 1600 && y < 10000 && m >= 1 && m <= 12 && d >= 1 && d <= 31) birthday = y + '-' + pad(m) + '-' + pad(d);
  }
  return {
    id: text(c, 'identifier'), listId, title: [given, family].filter(Boolean).join(' ') || company, given, family, company,
    phone: phone ? text(raw(phone, 'value'), 'stringValue') : '', email: mail ? text(mail, 'value') : '', birthday,
    notes: '', location: '', allDay: true, start: null, end: null, done: false, priority: 0, modified: '', recurring: false, locked: false,
  };
}
/** Nur den ersten Wert ersetzen; weitere Nummern und Adressen bleiben stehen. */
function setFirst(c, key, value, label) {
  const out = $.NSMutableArray.alloc.init, old = raw(c, key), n = isNil(old) ? 0 : Number(old.count);
  if (value) out.addObject($.CNLabeledValue.labeledValueWithLabelValue(n ? raw(old.objectAtIndex(0), 'label') : $(label), value));
  for (let i = 1; i < n; i++) out.addObject(old.objectAtIndex(i));
  set(c, key, out);
}
function setContact(c, it) {
  if ('given' in it) set(c, 'givenName', it.given);
  if ('family' in it) set(c, 'familyName', it.family);
  if ('company' in it) set(c, 'organizationName', it.company);
  if ('phone' in it) setFirst(c, 'phoneNumbers', it.phone ? $.CNPhoneNumber.phoneNumberWithStringValue($(it.phone)) : null, '_$!<Mobile>!$_');
  if ('email' in it) setFirst(c, 'emailAddresses', it.email ? $(it.email) : null, '_$!<Home>!$_');
  if ('birthday' in it) {
    if (it.birthday === null) set(c, 'birthday', null);
    else {
      const p = it.birthday.split('-').map(Number), d = $.NSDateComponents.alloc.init;
      set(d, 'calendar', $.NSCalendar.alloc.initWithCalendarIdentifier($('gregorian')));
      set(d, 'year', p[0]); set(d, 'month', p[1]); set(d, 'day', p[2]);
      set(c, 'birthday', d);
    }
  }
}
function contactById(id) { const c = book.unifiedContactWithIdentifierKeysToFetchError($(id), contactKeys(), $()); return isNil(c) ? null : c; }
const containerOf = (id) => { const l = containers($.CNContainer.predicateForContainerOfContactWithIdentifier($(id))); return isNil(l) || !Number(l.count) ? '' : text(l.objectAtIndex(0), 'identifier'); };
function needContainer(id) { let found = false; each(containers($()), (c) => { if (text(c, 'identifier') === id) found = true; }); if (!found) throw new Error('list_missing'); }
function applyContact(q, op) {
  const error = $(), req = $.CNSaveRequest.alloc.init;
  let c;
  if (op.op === 'create') {
    c = $.CNMutableContact.alloc.init;
    setContact(c, op.item);
    req.addContactToContainerWithIdentifier(c, $(q.listId));
  } else {
    const cur = contactById(op.id);
    if (!cur) return op.op === 'delete' ? { ok: true } : { ok: false, error: 'item_missing' };
    if (containerOf(op.id) !== q.listId) return { ok: false, error: 'item_moved' };
    c = cur.mutableCopy;
    if (op.op === 'delete') req.deleteContact(c);
    else { setContact(c, op.item); req.updateContact(c); }
  }
  commit(book.executeSaveRequestError(req, error), error);
  return op.op === 'delete' ? { ok: true } : { ok: true, item: contactItem(c, q.listId) };
}

function commit(ok, error) { if (!ok) throw new Error(isNil(error) ? 'save_failed' : ObjC.unwrap(error.localizedDescription)); }

function byId(kind, id) {
  if (id.indexOf('#') >= 0) return null;
  const o = store.calendarItemWithIdentifier($(id));
  if (isNil(o)) return null;
  return o.isKindOfClass(kind === 'event' ? $.EKEvent : $.EKReminder) ? o : null;
}
const itemOf = (kind, o) => (kind === 'event' ? eventItem(o) : reminderItem(o));

const actions = {
  lists() {
    const out = { access: { event: access('event'), reminder: access('reminder'), contact: access('contact') }, event: [], reminder: [], contact: [] };
    for (const kind of ['event', 'reminder']) {
      if (out.access[kind] !== 'full') continue;
      each(store.calendarsForEntityType(TYPE[kind]), (c) => out[kind].push({ id: text(c, 'calendarIdentifier'), title: text(c, 'title'), writable: flag(c, 'allowsContentModifications') }));
    }
    if (out.access.contact === 'full') each(containers($()), (c) => out.contact.push({ id: text(c, 'identifier'), title: containerTitle(c), writable: true }));
    return out;
  },
  items(q) {
    need(q.kind);
    if (q.kind === 'contact') {
      needContainer(q.listId);
      const error = $(), found = book.unifiedContactsMatchingPredicateKeysToFetchError($.CNContact.predicateForContactsInContainerWithIdentifier($(q.listId)), contactKeys(), error);
      // Kein Ergebnis ist ein Fehler, keine leere Liste
      if (isNil(found)) throw new Error(isNil(error) ? 'contacts_failed' : ObjC.unwrap(error.localizedDescription));
      const list = [];
      let more = false;
      each(found, (c) => { if (list.length < q.limit) list.push(contactItem(c, q.listId)); else more = true; });
      return { items: list, truncated: more };
    }
    const cal = calendarOf(q.kind, q.listId);
    const from = nsDate(at(q.from, 0, 0, 0)), to = nsDate(at(q.to, 23, 59, 59));
    const items = [];
    let truncated = false;
    const add = (o) => {
      if (items.length >= q.limit) { truncated = true; return; }
      const it = itemOf(q.kind, o);
      if (q.kind === 'event' && it.recurring && q.seriesTo && dayText(new Date(it.allDay ? it.start + 'T12:00:00' : it.start)) > q.seriesTo) return;
      items.push(it);
    };
    if (q.kind === 'event') each(store.eventsMatchingPredicate(store.predicateForEventsWithStartDateEndDateCalendars(from, to, only(cal))), add);
    else {
      each(fetchReminders(store.predicateForIncompleteRemindersWithDueDateStartingEndingCalendars($(), $(), only(cal))), add);
      each(fetchReminders(store.predicateForCompletedRemindersWithCompletionDateStartingEndingCalendars(from, $(), only(cal))), add);
    }
    return { items, truncated };
  },
  lookup(q) {
    need(q.kind);
    const items = [];
    if (q.kind === 'contact') {
      for (const id of q.ids) { const c = contactById(id); if (c) items.push(contactItem(c, containerOf(id))); }
      return { items };
    }
    for (const id of q.ids) { const o = byId(q.kind, id); if (o) items.push(itemOf(q.kind, o)); }
    return { items };
  },
  apply(q) {
    need(q.kind);
    if (q.kind === 'contact') needContainer(q.listId);
    const cal = q.kind === 'contact' ? null : calendarOf(q.kind, q.listId);
    const results = q.ops.map((op) => {
      try {
        if (q.kind === 'contact') return applyContact(q, op);
        const error = $();
        if (op.op === 'create') {
          const o = q.kind === 'event' ? $.EKEvent.eventWithEventStore(store) : $.EKReminder.reminderWithEventStore(store);
          set(o, 'calendar', cal);
          if (q.kind === 'event') {
            if (!op.item.allDay) set(o, 'timeZone', $.NSTimeZone.localTimeZone);
            setEvent(o, op.item);
            commit(store.saveEventSpanCommitError(o, 0, true, error), error);
          } else {
            setReminder(o, op.item);
            commit(store.saveReminderCommitError(o, true, error), error);
          }
          return { ok: true, item: itemOf(q.kind, o) };
        }
        const o = byId(q.kind, op.id);
        if (!o) return op.op === 'delete' ? { ok: true } : { ok: false, error: 'item_missing' };
        if (listOf(o) !== q.listId) return { ok: false, error: 'item_moved' };
        if (q.kind === 'event' && (flag(o, 'hasRecurrenceRules') || flag(o, 'isDetached') || flag(o, 'hasAttendees'))) return { ok: false, error: 'item_locked' };
        if (op.op === 'delete') {
          commit(q.kind === 'event' ? store.removeEventSpanCommitError(o, 0, true, error) : store.removeReminderCommitError(o, true, error), error);
          return { ok: true };
        }
        if (q.kind === 'event') { setEvent(o, op.item); commit(store.saveEventSpanCommitError(o, 0, true, error), error); }
        else { setReminder(o, op.item); commit(store.saveReminderCommitError(o, true, error), error); }
        return { ok: true, item: itemOf(q.kind, o) };
      } catch (x) {
        return { ok: false, error: String((x && x.message) || x) };
      }
    });
    return { results };
  },
};

function run() {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  const req = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding)));
  try {
    return JSON.stringify({ ok: true, value: actions[req.action](req.args || {}) });
  } catch (x) {
    return JSON.stringify({ ok: false, error: String((x && x.message) || x) });
  }
}
`;

const HINT = 'Zugriff erlauben unter „Systemeinstellungen → Datenschutz & Sicherheit → Kalender“, „Erinnerungen“ bzw. „Kontakte“ für das Programm, das die Brücke startet (z. B. Terminal), dann die Brücke neu starten.';

/** Fehler aus dem Skript in verständliche Meldungen übersetzen. */
export function explain(raw) {
  const m = /^access:(.+)$/.exec(raw);
  if (m) return { status: 403, code: 'access', message: m[1] === 'write-only' ? `macOS erlaubt nur das Hinzufügen, nicht das Lesen. ${HINT}` : m[1] === 'limited' ? `macOS gibt nur einen Teil der Kontakte frei – für den Abgleich braucht es alle. ${HINT}` : `macOS hat den Zugriff nicht erlaubt. ${HINT}` };
  if (raw === 'list_missing') return { status: 404, code: 'list_missing', message: 'Kalender, Liste oder Adressbuch gibt es nicht (mehr)' };
  if (raw === 'reminders_timeout') return { status: 504, code: 'timeout', message: 'Erinnerungen haben nicht rechtzeitig geantwortet' };
  return { status: 500, code: 'eventkit', message: `macOS meldet: ${String(raw).slice(0, 300)}` };
}

const failure = (raw) => Object.assign(new Error(String(raw)), { bridge: explain(String(raw)) });

/** Speicher „Apple“: ein osascript-Aufruf je Anfrage, nacheinander. */
export class EventKitStore {
  mode = 'apple';
  #chain = Promise.resolve();
  constructor({ command = '/usr/bin/osascript', args = ['-l', 'JavaScript', '-e', JXA_SCRIPT], timeoutMs = 150_000 } = {}) {
    this.command = command;
    this.args = args;
    this.timeoutMs = timeoutMs;
  }
  #call(action, args) {
    const run = this.#chain.then(
      () =>
        new Promise((resolve, reject) => {
          const p = spawn(this.command, this.args, { stdio: ['pipe', 'pipe', 'pipe'] });
          let out = '';
          let errText = '';
          const timer = setTimeout(() => p.kill(), this.timeoutMs);
          p.stdout.setEncoding('utf8').on('data', (c) => (out += c));
          p.stderr.setEncoding('utf8').on('data', (c) => (errText += c));
          p.stdin.on('error', () => {});
          p.on('error', (e) => {
            clearTimeout(timer);
            reject(failure(e.code === 'ENOENT' ? 'osascript fehlt – die Brücke läuft nur auf einem Mac (zum Ausprobieren: --demo)' : e.message));
          });
          p.on('close', () => {
            clearTimeout(timer);
            let r;
            try {
              r = JSON.parse(out);
            } catch {
              return reject(failure(errText.trim() || 'keine Antwort'));
            }
            if (r.ok) resolve(r.value);
            else reject(failure(r.error));
          });
          p.stdin.end(JSON.stringify({ action, args }));
        }),
    );
    this.#chain = run.catch(() => undefined);
    return run;
  }
  lists() {
    return this.#call('lists', {});
  }
  items(q) {
    return this.#call('items', { ...q, limit: MAX_ITEMS });
  }
  lookup(q) {
    return this.#call('lookup', q);
  }
  apply(q) {
    return this.#call('apply', q);
  }
}

// ---------- Speicher im Arbeitsspeicher: --demo und Tests ----------
export class MemoryStore {
  mode = 'demo';
  access = { event: 'full', reminder: 'full', contact: 'full' };
  entries = new Map();
  #next = 1;
  constructor(lists = { event: [{ id: 'cal-privat', title: 'Privat', writable: true }, { id: 'cal-arbeit', title: 'Arbeit', writable: true }, { id: 'cal-feiertage', title: 'Feiertage', writable: false }], reminder: [{ id: 'rem-allgemein', title: 'Erinnerungen', writable: true }, { id: 'rem-einkauf', title: 'Einkauf', writable: true }], contact: [{ id: 'con-icloud', title: 'iCloud', writable: true }] }, now = () => Date.now()) {
    this.listsOf = lists;
    this.now = now;
  }
  /** Eintrag anlegen oder ändern, als käme die Änderung aus Kalender bzw. Erinnerungen. */
  put(kind, listId, item, id = `demo-${this.#next++}`) {
    const prev = this.entries.get(id)?.item ?? { id, listId, title: '', notes: '', location: '', allDay: true, start: null, end: null, done: false, priority: 0, recurring: false, locked: false };
    const next = { ...prev, ...item, id, listId, modified: new Date(this.now()).toISOString() };
    // Kontakte haben bei Apple keinen Änderungszeitpunkt; der Anzeigename ergibt sich aus Vor- und Nachname oder Firma
    if (kind === 'contact') Object.assign(next, { given: '', family: '', company: '', phone: '', email: '', birthday: null }, this.entries.get(id)?.item, item, { id, listId, modified: '' });
    if (kind === 'contact') next.title = [next.given, next.family].filter(Boolean).join(' ') || next.company;
    this.entries.set(id, { kind, item: next });
    return next;
  }
  remove(id) {
    this.entries.delete(id);
  }
  get(id) {
    return this.entries.get(id)?.item ?? null;
  }
  all(kind, listId) {
    return [...this.entries.values()].filter((e) => e.kind === kind && e.item.listId === listId).map((e) => e.item);
  }
  #need(kind) {
    if (this.access[kind] !== 'full') throw failure(`access:${this.access[kind]}`);
  }
  #list(kind, id) {
    const l = this.listsOf[kind].find((x) => x.id === id);
    if (!l) throw failure('list_missing');
    return l;
  }
  async lists() {
    return { access: { ...this.access }, event: this.access.event === 'full' ? this.listsOf.event : [], reminder: this.access.reminder === 'full' ? this.listsOf.reminder : [], contact: this.access.contact === 'full' ? this.listsOf.contact : [] };
  }
  async items({ kind, listId, from, to }) {
    this.#need(kind);
    this.#list(kind, listId);
    const day = (v) => (v ? v.slice(0, 10) : null);
    const items = this.all(kind, listId).filter((i) => (kind === 'contact' ? true : kind === 'event' ? day(i.end ?? i.start) >= from && day(i.start) <= to : !i.done || day(i.modified) >= from));
    return { items: items.slice(0, MAX_ITEMS), truncated: items.length > MAX_ITEMS };
  }
  async lookup({ kind, ids }) {
    this.#need(kind);
    return { items: ids.map((id) => this.entries.get(id)).filter((e) => e?.kind === kind).map((e) => e.item) };
  }
  async apply({ kind, listId, ops }) {
    this.#need(kind);
    const list = this.#list(kind, listId);
    return {
      results: ops.map((op) => {
        if (!list.writable) return { ok: false, error: 'Kalender ist nur lesbar' };
        if (op.op === 'create') return { ok: true, item: this.put(kind, listId, op.item) };
        const cur = this.entries.get(op.id);
        if (!cur || cur.kind !== kind) return op.op === 'delete' ? { ok: true } : { ok: false, error: 'item_missing' };
        if (cur.item.listId !== listId) return { ok: false, error: 'item_moved' };
        if (cur.item.locked) return { ok: false, error: 'item_locked' };
        if (op.op === 'delete') {
          this.entries.delete(op.id);
          return { ok: true };
        }
        return { ok: true, item: this.put(kind, listId, op.item, op.id) };
      }),
    };
  }
}

/** Beispieldaten für --demo (frei erfunden). */
export function demoStore(now = new Date()) {
  const s = new MemoryStore();
  const day = (n) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const at = (n, h) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, h).toISOString();
  s.put('event', 'cal-privat', { title: 'Zahnarzt', location: 'Praxis am Markt', allDay: false, start: at(2, 9), end: at(2, 10) });
  s.put('event', 'cal-privat', { title: 'Wanderwochenende', allDay: true, start: day(5), end: day(6) });
  s.put('event', 'cal-arbeit', { title: 'Quartalsgespräch', allDay: false, start: at(1, 14), end: at(1, 15), notes: 'Zahlen mitbringen' });
  s.put('event', 'cal-feiertage', { title: 'Neujahr', allDay: true, start: `${now.getFullYear() + 1}-01-01`, end: `${now.getFullYear() + 1}-01-01` });
  s.put('reminder', 'rem-allgemein', { title: 'Reifen wechseln', allDay: true, start: day(3), priority: 5 });
  s.put('reminder', 'rem-allgemein', { title: 'Paket abholen', allDay: false, start: at(0, 17) });
  s.put('reminder', 'rem-einkauf', { title: 'Kaffee' });
  s.put('contact', 'con-icloud', { given: 'Mara', family: 'Beispiel', phone: '+49 30 0000001', email: 'mara@example.org', birthday: '1988-04-12' });
  s.put('contact', 'con-icloud', { company: 'Muster GmbH', phone: '+49 30 0000002' });
  return s;
}

// ---------- HTTP ----------
export function createAppleBridge({ token, store }) {
  if (typeof token !== 'string' || token.length < 16) throw new Error('Zugangsschlüssel muss mindestens 16 Zeichen haben');
  const authorized = (req) => {
    const h = String(req.headers.authorization ?? '');
    const given = Buffer.from(h.startsWith('Bearer ') ? h.slice(7) : '');
    const want = Buffer.from(token);
    return given.length === want.length && timingSafeEqual(given, want);
  };
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-allow-private-network': 'true',
    'access-control-max-age': '600',
  };
  const send = (res, status, body) => {
    res.writeHead(status, { ...cors, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify(body));
  };
  const fault = (res, status, code, message) => send(res, status, { error: { code, message } });
  const readJson = (req) =>
    new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          reject(Object.assign(new Error('zu groß'), { status: 413 }));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
        } catch {
          reject(Object.assign(new Error('kein JSON'), { status: 400 }));
        }
      });
      req.on('error', reject);
    });

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://apple.local');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors);
        return res.end();
      }
      if (url.pathname === '/_status' || url.pathname === '/') return send(res, 200, { server: 'cuong-os-apple', version: APPLE_PROTOCOL, mode: store.mode });
      const m = /^\/apple\/v1\/(lists|items|lookup|apply)$/.exec(url.pathname);
      if (!m) return fault(res, 404, 'not_found', 'Unbekannter Pfad');
      if (!authorized(req)) return fault(res, 401, 'unauthorized', 'Zugangsschlüssel fehlt oder stimmt nicht');
      if (m[1] === 'lists') return req.method === 'GET' ? send(res, 200, await store.lists()) : fault(res, 405, 'method', 'Nur GET');
      if (req.method !== 'POST') return fault(res, 405, 'method', 'Nur POST');
      const b = await readJson(req);
      if (!KINDS.has(b?.kind)) return fault(res, 400, 'kind_invalid', 'kind: "event", "reminder" oder "contact" erwartet');
      if (m[1] === 'lookup') {
        if (!Array.isArray(b.ids) || b.ids.length > MAX_ITEMS || !b.ids.every(isId)) return fault(res, 400, 'ids_invalid', 'ids: Liste von Kennungen erwartet');
        return send(res, 200, await store.lookup({ kind: b.kind, ids: b.ids }));
      }
      if (!isId(b.listId)) return fault(res, 400, 'list_invalid', 'listId fehlt');
      if (m[1] === 'items') {
        if (!isDay(b.from) || !isDay(b.to) || b.to < b.from) return fault(res, 400, 'range_invalid', 'from und to als JJJJ-MM-TT erwartet');
        return send(res, 200, await store.items({ kind: b.kind, listId: b.listId, from: b.from, to: b.to, ...(isDay(b.seriesTo) ? { seriesTo: b.seriesTo } : {}) }));
      }
      if (!Array.isArray(b.ops) || !b.ops.length || b.ops.length > MAX_OPS) return fault(res, 400, 'ops_invalid', `ops: 1 bis ${MAX_OPS} Änderungen erwartet`);
      const ops = [];
      for (const [i, op] of b.ops.entries()) {
        if (!op || !['create', 'update', 'delete'].includes(op.op) || (op.op !== 'create' && !isId(op.id))) return fault(res, 400, 'op_invalid', `Änderung ${i} ist ungültig`);
        if (op.op === 'delete') {
          ops.push({ op: 'delete', id: op.id });
          continue;
        }
        const c = checkItem(b.kind, op.item, op.op === 'create');
        if (c.error) return fault(res, 400, 'op_invalid', `Änderung ${i}: ${c.error}`);
        ops.push({ op: op.op, ...(op.op === 'update' ? { id: op.id } : {}), item: c.item });
      }
      return send(res, 200, await store.apply({ kind: b.kind, listId: b.listId, ops }));
    } catch (e) {
      if (res.headersSent) return;
      if (e.bridge) return fault(res, e.bridge.status, e.bridge.code, e.bridge.message);
      fault(res, e.status ?? 500, e.status ? 'request_invalid' : 'internal', e.status ? e.message : 'Interner Fehler');
    }
  });
}

export const TOKEN_FILE = 'zugangsschluessel.txt';

/** Zugangsschlüssel: Umgebung, sonst Datei im Datenordner, sonst neu erzeugt und gespeichert. */
export async function loadOrCreateToken(dataDir, env = process.env) {
  if (env.FORGE_APPLE_TOKEN) return { token: env.FORGE_APPLE_TOKEN, source: 'env' };
  const file = join(dataDir, TOKEN_FILE);
  try {
    const t = (await readFile(file, 'utf8')).trim();
    if (t.length >= 16) return { token: t, source: 'file' };
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  await mkdir(dataDir, { recursive: true });
  const token = randomBytes(24).toString('base64url');
  await writeFile(file, `${token}\n`, { mode: 0o600 });
  await chmod(file, 0o600);
  return { token, source: 'new' };
}

/** --check: nur lesen und berichten. */
export async function report(store, log, today = new Date()) {
  const l = await store.lists();
  const ACCESS = { full: 'erlaubt', open: 'noch nicht beantwortet', denied: 'nicht erlaubt', 'write-only': 'nur Hinzufügen erlaubt', limited: 'nur für einen Teil erlaubt' };
  const day = (n) => new Date(today.getTime() + n * 86_400_000).toISOString().slice(0, 10);
  let ok = true;
  for (const [kind, name] of [['event', 'Kalender'], ['reminder', 'Erinnerungen'], ['contact', 'Kontakte']]) {
    log(`${name}: Zugriff ${ACCESS[l.access[kind]] ?? l.access[kind]}`);
    if (l.access[kind] !== 'full') {
      ok = false;
      log(`  ${HINT}`);
      continue;
    }
    for (const x of l[kind]) {
      const r = await store.items({ kind, listId: x.id, from: day(-30), to: day(30), seriesTo: day(30) });
      log(`  ${x.title}${x.writable ? '' : ' (nur lesbar)'}: ${r.items.length} ${kind === 'contact' ? 'Kontakte' : kind === 'event' ? 'Termine (30 Tage zurück und voraus)' : 'Erinnerungen (offen oder in den letzten 30 Tagen erledigt)'}`);
    }
  }
  return ok;
}

// Start von der Kommandozeile
if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name, def) => {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : def;
  };
  const store = process.argv.includes('--demo') ? demoStore() : new EventKitStore();
  if (process.argv.includes('--check')) {
    try {
      process.exitCode = (await report(store, (t) => console.log(t))) ? 0 : 1;
    } catch (e) {
      console.error(e.bridge?.message ?? e.message);
      process.exitCode = 1;
    }
  } else {
    const port = Number(arg('port', '8790'));
    const host = arg('host', '127.0.0.1');
    const dataDir = arg('data', './cuong-os-apple-daten');
    const { token, source } = await loadOrCreateToken(dataDir);
    createAppleBridge({ token, store }).listen(port, host, () => {
      console.log(`CUONG-OS-Apple-Brücke läuft auf http://${host === '0.0.0.0' ? 'localhost' : host}:${port}${store.mode === 'demo' ? ' (Beispieldaten)' : ''}`);
      if (source === 'env') console.log('Zugangsschlüssel: aus FORGE_APPLE_TOKEN');
      else console.log(`Zugangsschlüssel${source === 'new' ? ' (neu erzeugt)' : ''}: ${token}  – gespeichert in ${join(dataDir, TOKEN_FILE)}`);
      console.log('In CUONG OS unter „Integrationen → Apple Kalender, Erinnerungen & Kontakte“ Adresse und Schlüssel eintragen.');
    });
  }
}
