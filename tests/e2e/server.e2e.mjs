/* global document, window, navigator */
// E2E des Anwendungsservers (ADR-0113): startet die gebaute Datei dist/cuong-os-server.mjs als eigenen Prozess und bedient sie
// mit zwei Geräten (Rechner hell, Handy 390 px dunkel): Einrichtung, Anmeldung, gemeinsame Daten, Konflikt, HTML-App,
// Ausfall und Neustart des Servers, abgelaufene Anmeldung, Datenbankwechsel. Mitteilungen: mitteilungen.e2e.mjs.
import './setup/debug-env.mjs';
import { chromium } from 'playwright';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Buffer } from 'node:buffer';
import { appears, checklist, HTML, noOverflow, openDevice, PASSWORD, ready, serverFolder, shot, shotAll } from './setup/server.mjs';

const template = readFileSync(new URL('../../schema/templates/lifeos.forgetemplate.json', import.meta.url));
const folder = serverFolder();
const { dir, data } = folder;
const { check, failures, finish } = checklist('tests/e2e/server.e2e.mjs', 'e2e-server-junit.xml');

let server = await folder.start();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--host-resolver-rules=MAP cuong.test 127.0.0.1', '--no-proxy-server'] });
const errors = [];
const device = (name, opts) => openDevice(browser, name, opts, errors);

try {
  const A = await device('Rechner', { viewport: { width: 1600, height: 900 }, colorScheme: 'light' });
  const B = await device('Handy', { viewport: { width: 390, height: 844 }, colorScheme: 'dark', hasTouch: true });
  const a = A.page;
  const b = B.page;

  // Einrichtung: falscher Code, dann richtig
  check((statSync(data).mode & 0o077) === 0, 'Datenordner ist nur für den eigenen Benutzer lesbar');
  await a.goto(server.url);
  await a.waitForSelector('[data-role="server-setup"]');
  await shot(a, 'einrichten');
  await a.fill('input[name="code"]', 'FALSCH');
  await a.fill('input[name="password"]', PASSWORD);
  await a.fill('input[name="repeat"]', PASSWORD);
  await a.click('.server-form button[type="submit"]');
  check(await appears(a, '.form-error:has-text("Einrichtungscode stimmt nicht")'), 'Einrichtung: falscher Code wird abgelehnt');
  await a.fill('input[name="code"]', server.code.toLowerCase());
  await a.click('.server-form button[type="submit"]');
  await ready(a);
  check(await appears(a, '.storage-state.ok:has-text("Server · zentral")'), 'Einrichtung: danach angemeldet, Speicherort „Server · zentral“');
  check(!(await a.evaluate(async () => (await navigator.storage.getDirectory().then(async (d) => { const n = []; for await (const k of d.keys()) n.push(k); return n; })).length)), 'Im Browser liegen keine Daten');
  check(await a.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length === 0)), 'Im Server-Betrieb meldet sich kein Service Worker an');

  // Backup aus der lokalen Datei übernehmen: App lokal (file://) anlegen, sichern, auf dem Server öffnen
  const L = await device('Lokal', { viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  await L.page.goto(`file://${HTML}`);
  await ready(L.page);
  await L.page.click('[data-role="new-app"]');
  const [tpl] = await Promise.all([L.page.waitForEvent('filechooser'), L.page.click('[data-role="template-file"]')]);
  await tpl.setFiles({ name: 'lifeos.forgetemplate.json', mimeType: 'application/json', buffer: template });
  await L.page.waitForSelector('[data-role="app-link"]');
  const [dl] = await Promise.all([L.page.waitForEvent('download'), L.page.click('.top-action:has-text("Backup")')]);
  const backup = join(dir, 'lokal.forgebackup');
  await dl.saveAs(backup);
  await L.ctx.close();
  await a.click('[data-role="settings-link"]');
  check(await appears(a, '[data-role="server-panel"]:has-text("Tägliches Backup auf dem Server")'), 'Bereich „Server“ nennt das tägliche Backup');
  const [pick] = await Promise.all([a.waitForEvent('filechooser'), a.click('[data-role="db-from-file"]')]);
  await pick.setFiles(backup);
  await a.fill('dialog input[type="text"]', 'Familie');
  await Promise.all([a.waitForEvent('load'), a.click('dialog button:has-text("Anlegen und öffnen")')]);
  await ready(a);
  check((await appears(a, '[data-role="db-switch"]:has-text("Familie")')) && (await appears(a, '[data-role="app-link"]')), 'Lokales Backup wird auf dem Server als Datenbank übernommen');

  // Zweites Gerät: falsches Passwort, dann dieselben Daten
  await b.goto(server.url);
  await b.waitForSelector('[data-role="server-login"]');
  check(await noOverflow(b), 'Anmeldung passt auf 390 px');
  await shot(b, 'anmelden-handy');
  await b.fill('input[name="password"]', 'falsches-passwort');
  await b.click('.server-form button[type="submit"]');
  check(await appears(b, '.form-error:has-text("Passwort stimmt nicht")'), 'Anmeldung: falsches Passwort wird abgelehnt');
  await b.fill('input[name="password"]', PASSWORD);
  await b.click('.server-form button[type="submit"]');
  await ready(b);
  check(await appears(b, '[data-role="app-link"]'), 'Zweites Gerät sieht dieselbe App');

  // Gemeinsame Daten: auf A anlegen, auf B sehen; beide öffnen denselben Eintrag, B speichert zuerst, A bekommt den Konflikt
  const openTasks = async (p) => {
    await p.click('[data-role="app-link"]');
    await p.click('.tabs button:has-text("Aufgaben")');
    await p.click('.view-tab:has-text("Offen")');
  };
  await openTasks(a);
  await a.click('button:has-text("Neu"):not([data-role="new-app"]) >> visible=true');
  await a.fill('dialog[open] [data-field-key="titel"] input, dialog[open] input[name="titel"], dialog[open] .field input[type="text"] >> nth=0', 'Gemeinsame Aufgabe');
  await a.click('dialog[open] button:has-text("Speichern")');
  check(await appears(a, '.content :text("Gemeinsame Aufgabe")'), 'Rechner: Eintrag angelegt');
  await openTasks(b);
  check(await appears(b, '.content :text("Gemeinsame Aufgabe")'), 'Handy: Eintrag vom Rechner ist da');
  await shot(b, 'aufgaben-handy');
  await a.click('.content :text("Gemeinsame Aufgabe") >> visible=true');
  await b.click('.content :text("Gemeinsame Aufgabe") >> visible=true');
  const titleInput = 'dialog[open] input[type="text"] >> nth=0';
  await a.waitForSelector(titleInput);
  await b.waitForSelector(titleInput);
  await b.fill(titleInput, 'Vom Handy geändert');
  await b.click('dialog[open] button:has-text("Speichern")');
  check(await appears(b, '.content :text("Vom Handy geändert")'), 'Handy: Änderung gespeichert');
  await a.fill(titleInput, 'Vom Rechner geändert');
  await a.click('dialog[open] button:has-text("Speichern")');
  check(await appears(a, 'dialog[open] :text("inzwischen geändert")'), 'Rechner: veraltete Änderung wird abgelehnt, Eingabe bleibt offen');
  check((await a.inputValue(titleInput).catch(() => '')) === 'Vom Rechner geändert', 'Rechner: eigene Eingabe ist nach dem Konflikt noch da');

  // Ausfall: Hinweis, Eingabe bleibt; nach dem Neustart gilt die Anmeldung weiter und die Daten sind da
  const port = server.port;
  check((await server.stop()) === 0, 'Server beendet sich sauber');
  await a.click('dialog[open] button:has-text("Speichern")');
  check((await appears(a, '[data-role="server-offline"]')) && (await a.evaluate(() => document.querySelector('[data-role="server-offline"]').matches(':popover-open'))), 'Ausfall: Hinweis „Server nicht erreichbar“');
  await shot(a, 'ausfall');
  server = await folder.start(port);
  check(server.code === null, 'Neustart: keine erneute Einrichtung');
  check(await a.waitForSelector('[data-role="server-offline"]', { state: 'detached', timeout: 15000 }).then(() => true, () => false), 'Neustart: Hinweis verschwindet von selbst');
  await a.click('dialog[open] button:has-text("Speichern")');
  check(await appears(a, 'dialog[open] .form-error:has-text("inzwischen geändert")'), 'Neustart: offenes Formular lässt sich wieder speichern');
  await a.reload();
  await ready(a);
  await openTasks(a);
  check(await appears(a, '.content :text("Vom Handy geändert")'), 'Neustart: Anmeldung und Daten bleiben erhalten');

  // Abgelaufene Anmeldung: Dialog über der Seite, danach läuft der Aufruf weiter
  await A.ctx.clearCookies();
  await a.click('.tabs button:has-text("Ziele")');
  check(await appears(a, 'dialog[open] [data-role="server-login"]'), 'Abgelaufene Anmeldung: Anmeldedialog statt Datenverlust');
  await a.fill('dialog[open] input[name="password"]', PASSWORD);
  await a.click('dialog[open] button[type="submit"]');
  check(await a.waitForSelector('dialog[open]', { state: 'detached', timeout: 8000 }).then(() => true, () => false), 'Abgelaufene Anmeldung: nach dem Anmelden geht es weiter');

  // HTML-App: läuft abgeschottet wie im Browser-Betrieb, Zustand liegt auf dem Server
  const [hpick] = await Promise.all([a.waitForEvent('filechooser'), a.click('[data-role="html-import"]')]);
  await hpick.setFiles({ name: 'zaehler.html', mimeType: 'text/html', buffer: Buffer.from('<!doctype html><title>Zähler</title><button id="z">0</button><script>const b=document.getElementById("z");b.textContent=localStorage.getItem("n")||"0";b.onclick=()=>{b.textContent=+b.textContent+1;localStorage.setItem("n",b.textContent)};fetch("/_cuong/status").then(()=>{document.title="NETZ"},()=>{b.dataset.netz="nein"})</script>') });
  await a.waitForSelector('iframe');
  const counter = a.frameLocator('iframe').locator('#z');
  await counter.click();
  await counter.click();
  check((await counter.getAttribute('data-netz')) === 'nein', 'HTML-App erreicht den Server nicht direkt');
  await a.waitForTimeout(1500);
  await a.reload();
  await ready(a);
  await a.click('.nav-item:has-text("Zähler"), .nav-item:has-text("zaehler")');
  check(await a.frameLocator('iframe').locator('#z:text-is("2")').waitFor({ timeout: 8000 }).then(() => true, () => false), 'HTML-App: Zustand liegt auf dem Server');

  // Systemzustand und Datenbankwechsel
  await a.click('[data-role="health-link"]');
  check((await appears(a, '[data-health-id="server_backup"]')) && (await a.textContent('[data-health-id="storage"]')).includes('Anwendungsserver'), 'Systemzustand beschreibt den Server-Betrieb');
  await a.click('[data-role="settings-link"]');
  await a.waitForSelector('[data-role="server-panel"]');
  if (process.env.E2E_SHOTS) await a.waitForTimeout(700);
  await shot(a, 'bereich-server');
  await Promise.all([a.waitForEvent('load'), a.click('.db-item:not(.active) [data-role="db-open"]')]);
  await ready(a);
  for (const d of await b.$$('dialog[open] button:has-text("Abbrechen")')) await d.click();
  await b.click('[data-role="tasks-link"]');
  check(await appears(b, '[data-role="database-switched"]'), 'Datenbank gewechselt: anderes Gerät wird zum Neuladen aufgefordert');
  await shot(b, 'gewechselt-handy');
  await b.click('[data-role="database-switched"] button');
  await ready(b);
  check(await noOverflow(b), 'Startseite passt auf 390 px');

  // Heimnetz ohne https (--host): kein sicherer Kontext, mehrere Browserfunktionen fehlen – Hinweis und Arbeiten müssen trotzdem gehen
  const C = await device('Heimnetz', { viewport: { width: 390, height: 844 }, colorScheme: 'light' });
  const c = C.page;
  await c.goto(server.url.replace('localhost', 'cuong.test'));
  await c.waitForSelector('[data-role="server-login"]');
  check(!(await c.evaluate(() => window.isSecureContext)) && (await appears(c, '.server-form :text("nicht verschlüsselt")')), 'Ohne https: Anmeldung warnt vor unverschlüsselter Verbindung');
  await shot(c, 'heimnetz');
  await c.fill('input[name="password"]', PASSWORD);
  await c.click('.server-form button[type="submit"]');
  await ready(c);
  await c.click('[data-role="new-app"]');
  const [ctpl] = await Promise.all([c.waitForEvent('filechooser'), c.click('[data-role="template-file"]')]);
  await ctpl.setFiles({ name: 'lifeos.forgetemplate.json', mimeType: 'application/json', buffer: template });
  await openTasks(c);
  await c.click('button:has-text("Neu"):not([data-role="new-app"]) >> visible=true');
  await c.fill('dialog[open] .field input[type="text"] >> nth=0', 'Ohne https angelegt');
  await c.click('dialog[open] button:has-text("Speichern")');
  check(await appears(c, '.content :text("Ohne https angelegt")'), 'Ohne https: Einträge lassen sich anlegen');
  const [cdl] = await Promise.all([c.waitForEvent('download'), c.click('.top-action:has-text("Backup"), [data-role="backup"]')]);
  check((await cdl.failure()) === null, 'Ohne https: Backup lässt sich erstellen');
  await c.click('[data-role="settings-link"]');
  check((await appears(c, '[data-role="notify-panel"] .notice-text:has-text("über https öffnen")')) && !(await c.$('[data-role="notify-on"]')), 'Ohne https: Mitteilungen nennen den nötigen Schritt statt eines Schalters');

  // Abmelden
  await a.click('[data-role="settings-link"]');
  await Promise.all([a.waitForEvent('load'), a.click('[data-role="server-logout"]')]);
  check(await appears(a, '[data-role="server-login"]'), 'Abmelden führt zur Anmeldung');
  check(readdirSync(data).includes('konto.json') && !readFileSync(join(data, 'konto.json'), 'utf8').includes(PASSWORD), 'Passwort steht nicht im Klartext im Datenordner');
  check(!errors.length, 'Keine Konsolen- oder Seitenfehler');
  if (errors.length) console.error(errors.join('\n'));
} catch (e) {
  failures.push(`Abbruch: ${e.message}`);
  await shotAll(browser);
} finally {
  await browser.close();
  await server.stop().catch(() => {});
  folder.remove();
}
finish('Anwendungsserver');
