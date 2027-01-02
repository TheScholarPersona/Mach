/* global document, window, navigator, location, fetch, setTimeout */
// E2E der Mitteilungen bei geschlossenem CUONG OS (ADR-0115): Der gebaute Anwendungsserver verschickt verschlüsselt an einen
// Push-Dienst auf diesem Rechner, echtes Chromium zeigt an und reagiert aufs Antippen. Zwei Geräte (Rechner hell, Handy 390 px
// dunkel): einschalten, Testmitteilung, abmelden, Ausfall und Neustart des Servers, Termin und Tagesübersicht ohne offene Seite,
// Sprung zum Eintrag, entfernen. Dauert bis zu zwei Minuten, weil der Server nur zu vollen Minuten nachsieht.
import './setup/debug-env.mjs';
import './setup/no-midnight.mjs';
import { chromium } from 'playwright';
import { decodeMessage, encodeMessage } from '../../packages/rpc/src/codec.ts';
import { startPushService } from './setup/push.mjs';
import { appears, checklist, logIn, noOverflow, openDevice, ready, serverFolder, setUp, shot, shotAll, watch } from './setup/server.mjs';

const CAL = { appId: 'app_termine000001', tableId: 'tbl_termine000001', title: 'fld_titel00000001', start: 'fld_beginn0000001' };
const calendar = {
  format: 'forge.app',
  formatVersion: 1,
  app: { id: CAL.appId, key: 'termine', name: 'Termine', revision: 1 },
  tables: [
    {
      id: CAL.tableId,
      key: 'termine',
      name: 'Termine',
      primaryFieldId: CAL.title,
      fields: [
        { id: CAL.title, key: 'titel', label: 'Titel', type: 'text', required: true, createdInRevision: 1 },
        { id: CAL.start, key: 'beginn', label: 'Beginn', type: 'datetime', createdInRevision: 1 },
      ],
    },
  ],
};

const { check, failures, finish } = checklist('tests/e2e/mitteilungen.e2e.mjs', 'e2e-mitteilungen-junit.xml');
const push = await startPushService();
const folder = serverFolder('--push-dienst', push.origin);
let server = await folder.start();
// Die schlanke Chromium-Ausgabe, die Playwright sonst nimmt, lehnt Mitteilungen immer ab
const browser = await chromium.launch({ channel: 'chromium', executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-proxy-server'] });
const errors = [];

const panel = '[data-role="notify-panel"]';
const openPanel = async (p) => {
  await p.click('[data-role="settings-link"]');
  await p.waitForSelector(`${panel} :is([data-role="notify-on"], [data-role="notify-test"], .notice-text)`);
};
const switchOn = async (p) => {
  await openPanel(p);
  await p.click('[data-role="notify-on"]');
  return appears(p, `${panel} [data-role="notify-test"]`);
};
const devices = (p) => p.locator(`${panel} [data-role="notify-device"]`).allInnerTexts();
const until = async (cond, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await cond()) return true;
  return false;
};
const clock = (d) => d.toTimeString().slice(0, 5);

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

try {
  const A = await openDevice(browser, 'Rechner', { viewport: { width: 1440, height: 900 }, colorScheme: 'light' }, errors);
  const B = await openDevice(browser, 'Handy', { viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true }, errors);
  const atA = await push.connect(A.ctx);
  const atB = await push.connect(B.ctx);
  const reopen = async (name, d) => {
    d.page = await d.ctx.newPage();
    watch(name, d.page, errors);
  };

  // Einschalten auf beiden Geräten
  await setUp(A.page, server);
  db = (await call(A.ctx, 'init')).database.id;
  await call(A.ctx, 'createNewApp', calendar);
  await call(A.ctx, 'updateNexusSettings', { calendar: [{ appId: CAL.appId, tableId: CAL.tableId, startFieldId: CAL.start }] });
  await openPanel(A.page);
  check(!(await A.page.$(`${panel} [data-role="notify-settings"]`)) && !(await devices(A.page)).length, 'Mitteilungen: vor dem Einschalten steht dort nur der Schalter');
  check((await switchOn(A.page)) && (await A.page.evaluate(() => document.activeElement?.dataset.role)) === 'notify-test', 'Mitteilungen: am Rechner eingeschaltet, der Fokus steht auf „Testmitteilung senden“');
  await B.page.goto(server.url);
  await logIn(B.page);
  await ready(B.page);
  check((await switchOn(B.page)) && (await devices(B.page)).filter((t) => t.includes('(dieses Gerät)')).length === 1 && (await devices(B.page)).length === 2, 'Mitteilungen: am Handy eingeschaltet, beide Geräte stehen in der Liste');
  const small = await B.page.$$eval(`${panel} :is(button, select, label.check, input:not([type="checkbox"]))`, (l) => l.filter((e) => Math.min(e.getBoundingClientRect().width, e.getBoundingClientRect().height) < 24).map((e) => e.outerHTML));
  check((await noOverflow(B.page)) && !small.length, 'Mitteilungen passen auf 390 px, alle Bedienelemente sind groß genug');
  await B.page.locator(panel).scrollIntoViewIfNeeded();
  await shot(B.page, 'mitteilungen-handy');
  await shot(A.page, 'mitteilungen-rechner');

  // Testmitteilung: kommt nach zehn Sekunden. Bis dahin der Hinweis für das iPhone, wo es ohne Home-Bildschirm keine gibt
  await A.page.click('[data-role="notify-test"]');
  const C = await openDevice(browser, 'iPhone', { viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' }, errors);
  await C.ctx.addInitScript(() => delete window.PushManager);
  await C.page.goto(server.url);
  await logIn(C.page);
  await ready(C.page);
  await openPanel(C.page);
  check((await C.page.textContent(`${panel} .notice-text`)).includes('„Zum Home-Bildschirm“') && !(await C.page.$('[data-role="notify-on"]')), 'iPhone in Safari: Anleitung für den Home-Bildschirm statt eines Schalters');
  await C.ctx.close();
  await until(() => atA.got.length, 15_000);
  const [test] = atA.got;
  const [shown] = test ? await atA.deliver(A.page, test) : [];
  check(shown?.title === 'Mitteilungen funktionieren' && /^Vom Server gesendet um \d\d:\d\d:\d\d Uhr$/.test(shown.body), 'Testmitteilung kommt verschlüsselt an und wird angezeigt');
  check(!atB.got.length, 'Testmitteilung geht nur an das Gerät, das sie angefordert hat');
  await A.page.click('[data-role="tasks-link"]');
  await atA.tap();
  check((await appears(A.page, panel)) && (await A.page.evaluate(() => location.hash)) === '', 'Antippen führt in der offenen Seite zur gemeldeten Stelle');

  // Abmelden lässt dieses Gerät ruhen
  await Promise.all([A.page.waitForEvent('load'), A.page.click('[data-role="server-logout"]')]);
  await openPanel(B.page);
  check((await devices(B.page)).filter((t) => t.includes('Pausiert')).length === 1, 'Abgemeldet: Das Gerät ist in der Liste als pausiert markiert');

  // Tagesübersicht und Termin zur nächsten vollen Minute; vorher startet der Server neu, danach ist keine Seite mehr offen
  const due = new Date(Math.ceil((Date.now() + 15_000) / 60_000) * 60_000);
  const start = new Date(due.getTime() + 10 * 60_000);
  await B.page.fill(`${panel} input[name="overviewAt"]`, clock(due));
  check(await appears(B.page, `${panel} [role="status"]:has-text("Gespeichert")`), 'Uhrzeit der Tagesübersicht wird sofort gespeichert');
  await call(B.ctx, 'create', CAL.appId, CAL.tableId, { [CAL.title]: 'Zahnarzt', [CAL.start]: start.toISOString() }, 'op-termin');
  const { port } = server;
  await server.stop();
  await B.page.reload();
  check((await appears(B.page, 'h1:text-is("Server nicht erreichbar")')) && (await noOverflow(B.page)), 'Server aus: eine Hinweisseite statt einer leeren Seite');
  await shot(B.page, 'server-aus-handy');
  server = await folder.start(port);
  await B.page.click('a:text-is("Erneut versuchen")');
  check(await appears(B.page, 'body[data-ready="true"] [data-role="app-link"]'), 'Hinweisseite: „Erneut versuchen“ führt zurück in CUONG OS');
  await A.page.close();
  await B.page.close();
  await until(() => atB.got.length >= 2, due.getTime() - Date.now() + 10_000);
  const event = atB.got.find((n) => n.title === 'Zahnarzt');
  const overview = atB.got.find((n) => n.title !== 'Zahnarzt');
  check(event?.body === `Termin um ${clock(start)} Uhr · Termine`, 'Ohne offene Seite und nach einem Neustart des Servers kommt der Termin an');
  check(/^\p{L}+, \d+\. \p{L}+$/u.test(overview?.title ?? '') && overview.body.includes(`1 Termin: ${clock(start)} Zahnarzt`), 'Ohne offene Seite kommt die Tagesübersicht zur eingestellten Zeit');
  check(atA.got.length === 1, 'Abgemeldet: Das Gerät bekommt nichts');

  // Antippen bei geschlossener Seite öffnet die Adresse aus der Mitteilung, auch über eine nötige Anmeldung hinweg
  await B.ctx.clearCookies();
  await reopen('Handy', B);
  await B.page.goto(event.navigate);
  await B.page.waitForSelector('[data-role="server-login"]');
  await logIn(B.page);
  const title = 'dialog[open] .field input[type="text"] >> nth=0';
  check((await appears(B.page, title)) && (await B.page.inputValue(title)) === 'Zahnarzt', 'Antippen öffnet nach der Anmeldung den gemeldeten Eintrag');
  await shot(B.page, 'mitteilung-eintrag-handy');

  // Ein angefangenes Formular geht beim Antippen nicht verloren
  await B.page.fill(title, 'Zahnarzt verschoben');
  const ask = 'dialog[open] h2:text-is("Ungespeicherte Änderungen verwerfen?")';
  await atB.deliver(B.page, overview);
  await atB.tap();
  check(await appears(B.page, ask), 'Antippen fragt nach, bevor ein angefangenes Formular schließt');
  await B.page.click('dialog[open] button:text-is("Abbrechen") >> nth=-1');
  check((await B.page.inputValue(title)) === 'Zahnarzt verschoben', 'Nach „Abbrechen“ ist die Eingabe noch da');
  await atB.deliver(B.page, overview);
  await atB.tap();
  await B.page.waitForSelector(ask);
  await B.page.click('dialog[open] button:text-is("Verwerfen")');
  check((await B.page.waitForSelector('[data-role="planning-link"][aria-current="page"]', { state: 'attached' }).then(() => true, () => false)) && !(await B.page.$('dialog[open]')), 'Die Tagesübersicht führt zur Planung');

  // Wieder anmelden, entfernen, ausschalten
  await reopen('Rechner', A);
  await A.page.goto(server.url);
  await logIn(A.page);
  await ready(A.page);
  await openPanel(A.page);
  check((await devices(A.page)).length === 2 && !(await devices(A.page)).some((t) => t.includes('Pausiert')), 'Wieder angemeldet: Mitteilungen laufen auf dem Gerät weiter');
  await openPanel(B.page);
  await B.page.click(`${panel} [data-role="notify-device"] button:text-is("Entfernen")`);
  await B.page.click('dialog[open] button:text-is("Entfernen")');
  check(await until(async () => (await devices(B.page)).length === 1, 5_000), 'Ein anderes Gerät lässt sich entfernen');
  await A.page.reload();
  await ready(A.page);
  check(await until(() => A.page.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => !r.length)), 5_000), 'Das entfernte Gerät meldet seinen Service Worker beim nächsten Start ab');
  await B.page.click('[data-role="notify-off"]');
  check((await appears(B.page, `${panel} [data-role="notify-on"]`)) && !(await B.page.$(`${panel} [data-role="notify-settings"]`)), 'Ausschalten: danach steht dort wieder nur der Schalter');
  check(!errors.length, 'Mitteilungen: keine Konsolen- oder Seitenfehler');
  if (errors.length) console.error(errors.join('\n'));
} catch (e) {
  failures.push(`Abbruch: ${e.message}`);
  await shotAll(browser);
} finally {
  await browser.close();
  await server.stop().catch(() => {});
  await push.stop();
  folder.remove();
}
finish('Mitteilungen');
