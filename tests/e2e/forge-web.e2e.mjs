/* global document, window */
// E2E: öffnet dist/forge.html in Chromium (über localhost) und prüft echte Bedienung:
// Selbsttest, dauerhafte Speicherung (OPFS), Anlegen über das Formular, Pflichtfeld, Neuladen, zweiter Tab, Papierkorb,
// keine Netzwerkanfragen, keine Konsolenfehler, kein horizontales Scrollen bei 390 px.
// Hinweis: Playwright-Chromium ≠ Safari auf iOS; Apple-Geräte werden manuell geprüft (docs/architecture/10 §4).
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../apps/forge-web/dist/forge.html', import.meta.url));
const server = createServer((req, res) => {
  if (req.url === '/forge.html') res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
  else res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://localhost:${server.address().port}/forge.html`;
const failures = [];
const appears = (page, sel) => page.waitForSelector(sel, { timeout: 5000 }).then(() => true, () => false);
const check = (cond, msg) => {
  if (!cond) failures.push(msg);
};

const browser = await chromium.launch();
for (const colorScheme of ['light', 'dark']) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
  const page = await ctx.newPage();
  const foreign = [];
  const consoleErrors = [];
  page.on('request', (r) => r.url() !== url && !/^(data|blob):/.test(r.url()) && foreign.push(r.url()));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  const tag = `[${colorScheme}]`;

  await page.goto(url);
  await page.waitForSelector('body[data-ready="true"]', { timeout: 30_000 });
  const checks = await page.evaluate(() => globalThis.__forgeSelfTest);
  for (const c of checks) check(c.status === 'ok', `${tag} Selbsttest ${c.name}: ${c.detail}`);
  const info = await page.evaluate(() => globalThis.__forgeInfo);
  check(info?.persistent === true, `${tag} keine dauerhafte Speicherung: ${JSON.stringify(info)}`);
  check(await appears(page, 'text=Noch keine Fahrzeuge.'), `${tag} leere Liste nicht angezeigt`);

  // Pflichtfeld-Prüfung
  await page.click('button:has-text("+ Neu")');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, 'dialog .field-error:has-text("Pflichtfeld")'), `${tag} Pflichtfeld-Fehler fehlt`);

  // Anlegen mit deutscher Zahleneingabe
  await page.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'M-AB 1234');
  await page.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Volkswagen');
  await page.fill('dialog >> label:has-text("Kaufpreis") >> xpath=following-sibling::input', '24.999,90 €');
  await page.selectOption('dialog select', { label: 'Benzin' });
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('dialog', { state: 'hidden' });
  const row = await page.textContent('.grid tbody tr');
  check(row?.includes('M-AB 1234') && row.includes('24.999,90'), `${tag} Datensatz nicht korrekt in der Liste: ${row}`);
  check(row?.includes('Benzin'), `${tag} Auswahl nicht angezeigt: ${row}`);

  // Eindeutigkeit
  await page.click('button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'M-AB 1234');
  await page.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Dublette');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, 'dialog .field-error:has-text("bereits vergeben")'), `${tag} Eindeutigkeitsfehler fehlt`);
  await page.click('dialog button:has-text("Abbrechen")');

  // Zweiter Tab darf die Datenbank nicht öffnen
  const second = await ctx.newPage();
  await second.goto(url);
  await second.waitForSelector('body[data-ready="true"]');
  check(await appears(second, 'text=FORGE ist bereits geöffnet'), `${tag} zweiter Tab ohne Hinweis`);
  await second.close();

  // Neuladen: Daten bleiben erhalten
  await page.reload();
  await page.waitForSelector('body[data-ready="true"]');
  await page.waitForSelector('.grid tbody tr');
  check((await page.textContent('.grid tbody tr'))?.includes('M-AB 1234'), `${tag} Datensatz nach Neuladen verloren`);

  // Papierkorb und Wiederherstellen
  await page.click('.grid tbody tr');
  await page.click('dialog button:has-text("In den Papierkorb")');
  await page.waitForSelector('text=Noch keine Fahrzeuge.');
  await page.click('button:has-text("Papierkorb")');
  await page.click('button:has-text("Wiederherstellen")');
  await page.waitForSelector('text=Der Papierkorb ist leer.');
  await page.click('button:has-text("Papierkorb")');
  check((await page.textContent('.grid tbody tr'))?.includes('M-AB 1234'), `${tag} Wiederherstellen fehlgeschlagen`);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check(!overflow, `${tag} horizontales Scrollen bei 390 px`);
  check(!foreign.length, `${tag} Netzwerkanfragen: ${foreign.join(', ')}`);
  check(!consoleErrors.length, `${tag} Konsolenfehler: ${consoleErrors.join(' | ')}`);
  console.log(`${tag} durchlaufen`);
  await ctx.close();
}
await browser.close();
server.close();
if (failures.length) {
  console.error('E2E FEHLGESCHLAGEN:\n- ' + failures.join('\n- '));
  process.exit(1);
}
console.log('E2E bestanden.');
