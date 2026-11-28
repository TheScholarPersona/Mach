/* global document, window */
// E2E: öffnet dist/forge.html in Chromium (über localhost), prüft den Selbsttest des Kerns,
// das Fehlen jeglicher Netzwerkanfragen, CSP-Verstöße und Konsolenfehler.
// Hinweis: Playwright-WebKit ≠ Safari auf iOS; Apple-Geräte werden manuell geprüft (docs/architecture/10 §4).
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const file = new URL('../../apps/forge-web/dist/forge.html', import.meta.url);
const html = readFileSync(file);
const server = createServer((req, res) => {
  if (req.url === '/forge.html') res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
  else res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://localhost:${server.address().port}/forge.html`;

const browser = await chromium.launch();
const failures = [];
for (const colorScheme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme });
  const foreign = [];
  const consoleErrors = [];
  page.on('request', (r) => r.url() !== url && !/^(data|blob):/.test(r.url()) && foreign.push(r.url()));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  await page.goto(url);
  await page.waitForSelector('body[data-ready="true"]', { timeout: 30_000 });
  const checks = await page.evaluate(() => globalThis.__forgeSelfTest);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  for (const c of checks) if (c.status !== 'ok') failures.push(`[${colorScheme}] ${c.name}: ${c.status} – ${c.detail}`);
  if (foreign.length) failures.push(`[${colorScheme}] Netzwerkanfragen: ${foreign.join(', ')}`);
  if (consoleErrors.length) failures.push(`[${colorScheme}] Konsolenfehler: ${consoleErrors.join(' | ')}`);
  if (overflow) failures.push(`[${colorScheme}] horizontales Scrollen bei 390 px Breite`);
  console.log(`[${colorScheme}] ${checks.length} Selbsttests, ${checks.filter((c) => c.status === 'ok').length} ok`);
  await page.close();
}
await browser.close();
server.close();
if (failures.length) {
  console.error('E2E FEHLGESCHLAGEN:\n- ' + failures.join('\n- '));
  process.exit(1);
}
console.log('E2E bestanden.');
