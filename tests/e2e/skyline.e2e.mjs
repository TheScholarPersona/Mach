/* global document, window, getComputedStyle, fetch, setTimeout, Event */
// E2E der Skyline (ADR-0116): die Startseite am gebauten Anwendungsserver mit zwei Geräten (Rechner hell, Handy 390 px dunkel).
// Leerer Tag, Häuser aus Kalender und Aufgaben, Einplanen mit einem Tippen, Ziehen, Zeitfelder, Licht aus und Rückgängig,
// Tastatur, Uhr, „Tag abspielen“, reduzierte Bewegung, andere Tage, Suche, Ziel des Tages, Planung und der Abend mit Sternbild.
import './setup/debug-env.mjs';
import './setup/no-midnight.mjs';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { decodeMessage, encodeMessage } from '../../packages/rpc/src/codec.ts';
import { appears, checklist, logIn, noOverflow, openDevice, ready, serverFolder, setUp, shot, shotAll } from './setup/server.mjs';

const CAL = { appId: 'app_termine000001', tableId: 'tbl_termine000001', title: 'fld_titel00000001', start: 'fld_beginn0000001', end: 'fld_ende000000001', calendar: 'fld_kalender00001' };
const field = (id, key, label, type) => ({ id, key, label, type, createdInRevision: 1 });
const calendarApp = {
  format: 'forge.app',
  formatVersion: 1,
  app: { id: CAL.appId, key: 'termine', name: 'Kalender', revision: 1 },
  tables: [{ id: CAL.tableId, key: 'termine', name: 'Termine', primaryFieldId: CAL.title, fields: [field(CAL.title, 'titel', 'Titel', 'text'), field(CAL.start, 'beginn', 'Beginn', 'datetime'), field(CAL.end, 'ende', 'Ende', 'datetime'), field(CAL.calendar, 'kalender', 'Kalender', 'text')] }],
};
const at = (day, hm) => {
  const d = new Date();
  d.setDate(d.getDate() + day);
  d.setHours(Number(hm.slice(0, 2)), Number(hm.slice(3)), 0, 0);
  return d;
};
const date = (day) => { const d = at(day, '12:00'); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };

const { check, failures, finish } = checklist('tests/e2e/skyline.e2e.mjs', 'e2e-skyline-junit.xml');
const folder = serverFolder();
const server = await folder.start();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-proxy-server'] });
const errors = [];

/** Aufruf wie aus der Oberfläche, mit der Anmeldung dieses Geräts. */
let db = '';
async function call(ctx, method, ...args) {
  const cookie = (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');
  const res = await fetch(`${server.url}/_cuong/rpc`, { method: 'POST', headers: { origin: server.url, cookie, 'content-type': 'application/octet-stream', 'x-cuong-database': db }, body: encodeMessage({ method, args }) });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const { ok, value, error } = decodeMessage(new Uint8Array(await res.arrayBuffer()));
  if (!ok || value?.ok === false) throw new Error(`${method}: ${error ?? value.error.message}`);
  return value;
}

const role = (r) => `[data-role="sky-${r}"]`;
const until = async (cond, ms = 5_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (await cond()) return true;
  return false;
};
/** Häuser in Vorlesereihenfolge: „Titel, 09:00 bis 10:00, Gruppe“. */
const houses = (p) => p.locator(role('house')).evaluateAll((l) => l.map((e) => e.getAttribute('aria-label')));
const house = (p, title) => p.locator(`${role('house')}[aria-label^="${title}, "]`);
const stands = (p, label) => until(async () => (await houses(p)).includes(label));
const clockOf = (p) => p.textContent('.sky-clock');
const card = (p) => p.textContent(`${role('card')} h2`);
const line = (p) => p.textContent(role('free'));
const lightsOff = (p) => p.locator('.sky-house.off').count();
const stars = (p) => p.locator('.sky-sign circle:not(.glow)').count();
const setTime = (p, hm) => p.locator(role('time')).evaluate((e, v) => { e.value = v; e.dispatchEvent(new Event('input')); }, String(Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3))));
/** Sichtbare Bedienelemente der Skyline unter 24 Pixel; auch gemeldet, damit man sie findet. */
const tooSmall = async (p) => {
  const list = await p.$$eval('.skyline :is(button, input, select)', (l) => l.filter((e) => e.offsetParent && Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height) < 24).map((e) => e.outerHTML));
  if (list.length) console.error(list.join('\n'));
  return list.length;
};
const openAt = async (p, hm) => {
  await p.clock.setFixedTime(at(0, hm));
  await p.goto(server.url);
  await ready(p);
  await p.waitForSelector('.skyline .sky-art');
};
/** Das Bild der Stadt als Text, zum Vergleichen; Einblenden und Wachsen sind vorher fertig. */
const picture = (p) => p.evaluate(async () => {
  const stage = document.querySelector('.skyline');
  await Promise.all(stage.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {})));
  return stage.outerHTML;
});

try {
  const A = await openDevice(browser, 'Rechner', { viewport: { width: 1440, height: 900 }, colorScheme: 'light' }, errors);
  const a = A.page;

  // Ohne Quellen: nur Himmel, mit den beiden Wegen zu einer Stadt
  await setUp(a, server);
  check((await card(a)) === 'Noch ist hier nur Himmel' && (await a.isVisible(role('calendars'))) && (await a.isVisible(role('tasks'))), 'Skyline: ohne Quellen stehen dort „Kalender wählen“ und „Aufgaben wählen“');
  await a.click(role('calendars'));
  check(await appears(a, 'dialog[open]'), 'Skyline: „Kalender wählen“ öffnet die Auswahl');
  await a.keyboard.press('Escape');

  // Ein Tag mit Terminen und Aufgaben
  db = (await call(A.ctx, 'init')).database.id;
  await call(A.ctx, 'createNewApp', calendarApp);
  const template = JSON.parse(readFileSync(new URL('../../schema/templates/lifeos.forgetemplate.json', import.meta.url), 'utf8'));
  const { appId } = (await call(A.ctx, 'installTemplate', template, { withData: true })).value;
  await call(A.ctx, 'lifeOsSetupDay', appId);
  const tasks = (await call(A.ctx, 'getDefinition', appId)).tables.find((t) => t.key === 'aufgaben');
  const f = (key) => tasks.fields.find((x) => x.key === key).id;
  await call(A.ctx, 'updateNexusSettings', { due: [{ appId, tableId: tasks.id, dateFieldId: f('faellig_am'), doneFieldId: f('erledigt') }], calendar: [{ appId: CAL.appId, tableId: CAL.tableId, startFieldId: CAL.start, endFieldId: CAL.end }] });
  const event = (day, from, to, title, calendar, endDay = day) => call(A.ctx, 'create', CAL.appId, CAL.tableId, { [CAL.title]: title, [CAL.start]: at(day, from).toISOString(), [CAL.end]: at(endDay, to).toISOString(), [CAL.calendar]: calendar }, `op-${title}`);
  await event(0, '06:30', '07:15', 'Laufen', 'Sport');
  await event(0, '09:00', '10:00', 'Wochenplanung', 'Arbeit');
  await event(0, '15:15', '16:00', 'Zahnarzt', 'Gesundheit');
  await event(0, '17:30', '18:30', 'Klavierstunde', 'Freizeit');
  await event(0, '00:00', '00:00', 'Geburtstag Oma', 'Familie', 1);
  await event(1, '13:00', '15:00', 'Vortrag', 'Arbeit');
  const ids = {};
  for (const [title, day] of [['Blumen kaufen', 0], ['Angebot abschicken', 0], ['Reisekosten', -2]]) ids[title] = (await call(A.ctx, 'create', appId, tasks.id, { [f('titel')]: title, [f('faellig_am')]: date(day) }, `op-${title}`)).record.id;
  await call(A.ctx, 'setPlanFocus', date(0), [{ appId, tableId: tasks.id, recordId: ids['Angebot abschicken'] }]);

  await openAt(a, '08:20');
  const morning = ['Laufen, 06:30 bis 07:15, Sport', 'Wochenplanung, 09:00 bis 10:00, Arbeit', 'Zahnarzt, 15:15 bis 16:00, Gesundheit', 'Klavierstunde, 17:30 bis 18:30, Freizeit'];
  check((await houses(a)).join('|') === morning.join('|') && (await a.textContent('.sky-all-day')).includes('Geburtstag Oma'), 'Skyline: Jeder Termin mit Uhrzeit ist ein Haus, Ganztägiges steht als Text daneben');
  check((await lightsOff(a)) === 1 && (await card(a)) === 'Wochenplanung', 'Skyline: Vergangenes ist dunkel, die Karte zeigt, was als Nächstes ansteht');
  check((await line(a)).endsWith('noch 11 Std. 55 Min. freier Himmel'), 'Skyline: die freie Zeit bis zum Abend stimmt');
  check((await a.locator(role('plan')).allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join('|') === 'Angebot abschicken im Fokus|Blumen kaufen heute fällig|Reisekosten seit 2 Tagen fällig', 'Skyline: Aufgaben ohne Uhrzeit warten darunter, der Fokus zuerst');
  const still = await picture(a);
  await a.waitForTimeout(600);
  check(still === (await picture(a)) && !(await a.evaluate(() => document.querySelector('.nexus').getAnimations({ subtree: true }).length)), 'Skyline: auf der Startseite bewegt sich nichts von selbst');
  // Beschriftungen liegen weder übereinander noch auf Titel, Tagen oder Häusern davor
  const overlaps = () => a.evaluate(() => {
    const box = (e) => e.getBoundingClientRect();
    const labels = [...document.querySelectorAll('.sky-label')].map((g) => [...g.querySelectorAll('text')].map(box));
    const hit = (p, q) => p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1;
    const fixed = [...document.querySelectorAll('.sky-title, .sky-days')].map(box);
    return labels.length !== document.querySelectorAll('[data-role="sky-house"]').length || labels.some((l, i) => l.some((t) => fixed.some((x) => hit(t, x)) || t.left < 0 || t.right > window.innerWidth || labels.some((m, j) => j > i && m.some((u) => hit(t, u)))));
  });
  check(!(await overlaps()), 'Skyline: jede Beschriftung ist frei lesbar');
  await shot(a, 'skyline-morgen');

  // Einplanen mit einem Tippen, zurücknehmen, wieder einplanen
  const plan = async () => {
    await a.click(`${role('plan')}:has-text("Blumen kaufen")`);
    return stands(a, 'Blumen kaufen, 10:00 bis 10:30, Aufgaben');
  };
  check((await plan()) && (await a.evaluate(() => document.activeElement?.dataset.role)) === 'sky-house' && (await card(a)) === 'Blumen kaufen', 'Skyline: Antippen baut ein Haus in der nächsten Lücke, der Fokus steht darauf');
  const toastFree = await a.evaluate(() => {
    const t = document.querySelector('.toast').getBoundingClientRect();
    return [...document.querySelectorAll('[data-role="sky-card"] button, [data-role="sky-plan"], [data-role="sky-play"], .nexus-search')].every((e) => { const r = e.getBoundingClientRect(); return !r.height || r.top >= t.bottom || r.bottom <= t.top || r.left >= t.right || r.right <= t.left; });
  });
  check(toastFree, 'Skyline: die Meldung verdeckt keine Bedienung');
  await a.click('.toast button:text-is("Rückgängig")');
  check((await until(async () => (await houses(a)).length === 4)) && (await a.isVisible(`${role('plan')}:has-text("Blumen kaufen")`)), 'Skyline: „Rückgängig“ nach dem Einplanen entfernt das Haus wieder');
  await plan();

  // Ziffer für Ziffer getippt, mit einer Denkpause dazwischen: Das Feld behält seinen Platz
  await a.focus(role('at'));
  await a.keyboard.type('11', { delay: 120 });
  await stands(a, 'Blumen kaufen, 11:00 bis 11:30, Aufgaben');
  await a.keyboard.type('15', { delay: 120 });
  check((await stands(a, 'Blumen kaufen, 11:15 bis 11:45, Aufgaben')) && (await a.evaluate(() => document.activeElement?.dataset.role)) === 'sky-at', 'Skyline: Wer eine Uhrzeit tippt, behält das Feld und bekommt genau diese Uhrzeit');

  // Ziehen und Zeitfelder
  const perMinute = await a.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.sky-rail')).getPropertyValue('--width')) / (1440 - Number(document.querySelector('.sky-range').min)));
  const grip = await house(a, 'Blumen kaufen').boundingBox();
  await a.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await a.mouse.down();
  await a.mouse.move(grip.x + grip.width / 2 + perMinute * 77, grip.y + grip.height / 2, { steps: 6 });
  await a.mouse.up();
  check(await stands(a, 'Blumen kaufen, 12:30 bis 13:00, Aufgaben'), 'Skyline: Ziehen verschiebt das Haus in Viertelstunden');
  await a.fill(role('at'), '12:10');
  await a.press(role('at'), 'Enter');
  await stands(a, 'Blumen kaufen, 12:10 bis 12:40, Aufgaben');
  await a.selectOption(role('minutes'), '60');
  check(await stands(a, 'Blumen kaufen, 12:10 bis 13:10, Aufgaben'), 'Skyline: Beginn und Dauer lassen sich auch ohne Ziehen ändern');
  check((await call(A.ctx, 'getRecord', appId, tasks.id, ids['Blumen kaufen'])).values[f('faellig_am')] === date(0), 'Skyline: Einplanen ändert die Aufgabe selbst nicht');
  check(!(await overlaps()), 'Skyline: auch nach dem Verschieben ist jede Beschriftung frei lesbar');
  check((await noOverflow(a)) && !(await tooSmall(a)), 'Skyline passt auf den Rechner, alle Bedienelemente sind groß genug');

  // Licht aus, Licht an: In Life OS ergänzt eine Automation dabei das Erledigt-Datum
  const before = await lightsOff(a);
  await a.click(role('complete'));
  check((await stands(a, 'Blumen kaufen, 12:10 bis 13:10, Aufgaben, erledigt')) && (await lightsOff(a)) === before + 1, 'Skyline: „Erledigt, Licht aus“ löscht das Licht im Haus');
  await until(async () => (await call(A.ctx, 'getRecord', appId, tasks.id, ids['Blumen kaufen'])).values[f('erledigt_am')] === date(0));
  await a.click('.toast button:text-is("Rückgängig")');
  check((await stands(a, 'Blumen kaufen, 12:10 bis 13:10, Aufgaben')) && (await lightsOff(a)) === before, 'Skyline: „Rückgängig“ macht das Licht wieder an, auch nach einer Automation');

  // Tastatur: ein Halt in der Reihe, Pfeile gehen von Haus zu Haus
  const active = () => a.evaluate(() => ({ label: document.activeElement?.getAttribute('aria-label') ?? '', ring: parseFloat(getComputedStyle(document.activeElement).outlineWidth) }));
  check((await a.locator(`${role('house')}[tabindex="0"]`).count()) === 1, 'Skyline: die Häuser sind ein einziger Halt für die Tabulatortaste');
  await a.focus(role('at'));
  await a.focus(`${role('house')}[tabindex="0"]`);
  await a.keyboard.press('Home');
  const first = await active();
  await a.keyboard.press('ArrowRight');
  const second = await active();
  await a.keyboard.press('End');
  const last = await active();
  check(first.label.startsWith('Laufen') && second.label.startsWith('Wochenplanung') && last.label.startsWith('Klavierstunde') && last.ring >= 2 && (await card(a)) === 'Klavierstunde', 'Skyline: Pfeiltasten, Pos1 und Ende wählen Häuser mit sichtbarem Rahmen');

  // Uhr: folgt der Zeit, bis jemand sie verstellt
  check((await clockOf(a)) === '08:20' && (await a.isHidden(role('now'))), 'Skyline: zeigt zuerst die aktuelle Uhrzeit');
  await setTime(a, '22:30');
  check((await clockOf(a)) === '22:30' && (await lightsOff(a)) === 4 && (await stars(a)) === 4 && (await a.locator('.sky-stage.dark').count()) === 1, 'Skyline: abends ist Vergangenes dunkel und steht als Stern am Himmel');
  await shot(a, 'skyline-abend');
  await a.click(role('now'));
  check((await clockOf(a)) === '08:20' && (await a.isHidden(role('now'))), 'Skyline: „Jetzt“ führt zur aktuellen Uhrzeit zurück');
  const sky = await a.locator('.sky-stage').boundingBox();
  await a.mouse.move(sky.x + 700, sky.y + 200);
  await a.mouse.down();
  await a.mouse.move(sky.x + 700 + perMinute * 120, sky.y + 200, { steps: 4 });
  await a.mouse.up();
  check(Math.abs(Number((await clockOf(a)).slice(0, 2)) * 60 + Number((await clockOf(a)).slice(3)) - 620) <= 2, 'Skyline: am Himmel ziehen stellt die Uhrzeit');
  await a.click(role('play'));
  check((await until(async () => (await clockOf(a)) > '11:30')) && (await a.textContent(role('play'))) === 'Anhalten', 'Skyline: „Tag abspielen“ lässt die Zeit laufen');
  await a.click(role('play'));
  const stopped = await clockOf(a);
  await a.waitForTimeout(300);
  check((await clockOf(a)) === stopped && (await a.textContent(role('play'))) === 'Tag abspielen', 'Skyline: „Anhalten“ hält sofort an');
  await a.emulateMedia({ reducedMotion: 'reduce' });
  await a.click(role('now'));
  check((await a.textContent(role('play'))) === 'Abend zeigen', 'Skyline: bei reduzierter Bewegung gibt es kein Abspielen');
  await a.click(role('play'));
  check((await clockOf(a)) === '21:00', 'Skyline: stattdessen springt das Bild zum Abend');
  await a.emulateMedia({ reducedMotion: 'no-preference' });

  // Andere Tage, Suche, Ziel des Tages, Planung
  await a.click(`.sky-day-button[data-day="${date(1)}"]`);
  check((await houses(a)).join() === 'Vortrag, 13:00 bis 15:00, Arbeit' && (await line(a)).endsWith('14 Std. freier Himmel') && (await a.getAttribute(`.sky-day-button[data-day="${date(1)}"]`, 'aria-pressed')) === 'true', 'Skyline: ein Tipp auf einen Tag zeigt seine Stadt');
  check((await clockOf(a)) === '08:30' && !(await lightsOff(a)), 'Skyline: Ein anderer Tag beginnt am Morgen, alle Lichter sind an');
  await a.click(role('now'));
  check((await houses(a)).length === 5, 'Skyline: „Jetzt“ führt auch zurück zu heute');
  await a.fill('.nexus-search', 'Zahnarzt');
  await a.waitForSelector('.nexus-results .hit');
  const [hits, box] = [await a.locator('.nexus-results').boundingBox(), await a.locator('.nexus-search').boundingBox()];
  check(hits.y >= 0 && hits.y + hits.height <= box.y + 1, 'Skyline: Suchtreffer öffnen über dem Suchfeld und bleiben im Bild');
  await a.keyboard.press('Escape');
  check(await a.isHidden('.nexus-results'), 'Skyline: Escape schließt die Suchtreffer');
  await a.fill('.nexus-search', '');
  await call(A.ctx, 'lifeOsSaveDay', appId, { goal: 'Angebot ist raus' });
  await openAt(a, '08:20');
  check((await a.textContent(role('goal'))) === 'Ziel: Angebot ist raus', 'Skyline: das Ziel aus „Mein Tag“ steht über der Stadt');
  await a.click(role('goal'));
  check(await appears(a, '[data-role="lifeos"]'), 'Skyline: das Ziel führt zum Cockpit');
  await a.click('[data-role="planning-link"]');
  check(await appears(a, '.planning-page :text("12:10 Uhr")'), 'Planung: nennt die Uhrzeit des Zeitblocks');

  // Handy: schmal, dunkel, mit dem Finger
  const B = await openDevice(browser, 'Handy', { viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true }, errors);
  const b = B.page;
  await b.goto(server.url);
  await logIn(b);
  await ready(b);
  await openAt(b, '08:20');
  check((await noOverflow(b)) && !(await tooSmall(b)), 'Skyline passt auf 390 px, alle Bedienelemente sind groß genug');
  const visible = (title) => b.evaluate((t) => { const r = [...document.querySelectorAll('[data-role="sky-house"]')].find((e) => e.getAttribute('aria-label').startsWith(t)).getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth; }, title);
  check((await visible('Wochenplanung')) && !(await visible('Klavierstunde')), 'Handy: die Stadt ist breiter als das Bild und beginnt bei jetzt');
  // Ein Finger auf dem Bild: Am Handy füllen die Häuser die halbe Höhe, deshalb darf er auch auf einem Haus beginnen
  const touch = await B.ctx.newCDPSession(b);
  const finger = (type, ...touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
  const grab = await house(b, 'Wochenplanung').boundingBox();
  const [x, y] = [grab.x + grab.width / 2, grab.y + grab.height / 2];
  await finger('touchStart', { x, y });
  for (let i = 1; i <= 8; i++) await finger('touchMove', { x: x - i * 15, y });
  await finger('touchEnd');
  check((await until(async () => (await clockOf(b)) > '10:00')) && (await card(b)) === 'Wochenplanung', 'Handy: Wischen schiebt die Stadt, auch wenn der Finger auf einem Haus beginnt');
  await b.waitForTimeout(300); // Ein Antippen gleich nach dem Wischen hält im Browser nur dessen Schwung an, es gibt dann kein „click“
  await b.tap(role('now'));
  check((await until(async () => (await clockOf(b)) === '08:20')) && (await b.isHidden(role('now'))), 'Handy: „Jetzt“ führt nach dem Wischen zurück');
  await b.tap(role('next'));
  await b.fill(role('at'), '19:30');
  check((await stands(b, 'Blumen kaufen, 19:30 bis 20:30, Aufgaben')) && (await until(() => visible('Blumen kaufen'))), 'Handy: das Bild folgt dem Haus an seine neue Uhrzeit');
  await b.fill(role('at'), '12:10');
  await stands(b, 'Blumen kaufen, 12:10 bis 13:10, Aufgaben');
  await b.tap(role('next'));
  await b.tap(role('next'));
  check((await card(b)) === 'Klavierstunde' && (await until(() => visible('Klavierstunde'))), 'Handy: das gewählte Haus fährt ins Bild');
  await shot(b, 'skyline-handy');

  // Abend: Ist alles erledigt, steht das Sternbild dieses Tages am Himmel
  for (const id of Object.values(ids)) await call(B.ctx, 'completeDue', appId, tasks.id, id);
  await openAt(b, '22:30');
  check((await line(b)) === 'Alle Lichter sind aus. Oben steht das Sternbild dieses Tages.' && (await lightsOff(b)) === 5 && (await stars(b)) === 6, 'Skyline: Sind alle Lichter aus, steht das Sternbild des Tages am Himmel');
  const inside = await b.$$eval('.sky-sign circle:not(.glow)', (l) => l.every((c) => { const r = c.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth && r.top > document.querySelector('.sky-days').getBoundingClientRect().bottom; }));
  check(inside, 'Handy: das ganze Sternbild ist zu sehen');
  await shot(b, 'skyline-handy-abend');

  // Zurück auf der Seite: Änderungen anderer Geräte sind da
  await a.click('[data-role="nexus-link"]');
  await a.waitForSelector(role('house'));
  await event(0, '20:00', '21:00', 'Telefonat', 'Familie');
  await a.clock.setFixedTime(at(0, '08:21'));
  await a.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  check(await stands(a, 'Telefonat, 20:00 bis 21:00, Familie'), 'Skyline: Zurück auf der Seite sind Änderungen anderer Geräte da');

  check(!errors.length, 'Skyline: keine Konsolen- oder Seitenfehler');
  if (errors.length) console.error(errors.join('\n'));
} catch (e) {
  failures.push(`Abbruch: ${e.message}`);
  await shotAll(browser);
} finally {
  await browser.close();
  await server.stop().catch(() => {});
  folder.remove();
}
finish('Skyline');
