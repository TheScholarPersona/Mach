// Automatisierte Prüfung des Spikes in Chromium (Playwright). Ersetzt NICHT den Test auf Apple-Geräten.
// Aufruf: npm test  → gibt eine Zusammenfassung als JSON aus.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require(join(process.env.NODE_PATH ?? '/usr/lib/node_modules', 'playwright'));
}
const dist = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const server = createServer((req, res) => {
  const name = (req.url ?? '/').split('?')[0].replace(/^\//, '');
  try {
    const body = readFileSync(join(dist, name));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://localhost:${server.address().port}`;

const browser = await playwright.chromium.launch();
const results = {};

async function openAndWait(page, url) {
  await page.goto(url);
  await page.waitForSelector('body[data-done="true"]', { timeout: 60_000 });
  return page.evaluate(() => globalThis.__forgeSpikeReport);
}

function watch(page, url) {
  const log = { foreignRequests: [], consoleErrors: [], cspViolations: [] };
  page.on('request', (r) => {
    const u = r.url();
    if (u !== url && !u.startsWith('blob:') && !u.startsWith('data:')) log.foreignRequests.push(u);
  });
  page.on('console', (m) => {
    if (m.type() === 'error') log.consoleErrors.push(m.text());
    if (/Content Security Policy/i.test(m.text())) log.cspViolations.push(m.text());
  });
  page.on('pageerror', (e) => log.consoleErrors.push(String(e)));
  return log;
}

const summarize = (r) => ({
  verdict: r.verdict,
  sqlite: r.sqlite && { version: r.sqlite.sqliteVersion, vfs: r.sqlite.vfs, decompress: r.sqlite.decompress, wasmInitMs: r.sqlite.wasmInitMs },
  sqliteError: r.sqliteError,
  failedFeatures: (r.features ?? []).filter((f) => !f.ok),
  slowFeatures: (r.features ?? []).filter((f) => (f.ms ?? 0) >= 20).map((f) => `${f.name}: ${f.ms} ms`),
  launches: r.launch?.count,
  bench: r.bench,
  interactiveMs: r.timings?.interactiveMs,
  phases: r.timings?.phases,
  tabs: r.tabs,
  htmlSizeKB: r.environment?.htmlSizeKB,
});

// 1) Produktvariante mit CSP über localhost, dann Neuladen (Persistenz) und zweiter Tab (Leader-Wahl)
{
  const ctx = await browser.newContext();
  const url = `${base}/forge-spike.html`;
  const p1 = await ctx.newPage();
  const log = watch(p1, url);
  const first = await openAndWait(p1, url);
  const p2 = await ctx.newPage();
  const second = await openAndWait(p2, url);
  await p2.close();
  await p1.reload();
  await p1.waitForSelector('body[data-done="true"]', { timeout: 60_000 });
  const afterReload = await p1.evaluate(() => globalThis.__forgeSpikeReport);
  results.localhost_csp = { first: summarize(first), secondTab: summarize(second), afterReload: summarize(afterReload), ...log };
  await ctx.close();
}

// 2) Diagnosevariante ohne CSP
{
  const ctx = await browser.newContext();
  const url = `${base}/forge-spike-nocsp.html`;
  const p = await ctx.newPage();
  const log = watch(p, url);
  results.localhost_nocsp = { ...summarize(await openAndWait(p, url)), ...log };
  await ctx.close();
}

// 3) Lokal als Datei (file://)
{
  const ctx = await browser.newContext();
  const url = `file://${join(dist, 'forge-spike.html')}`;
  const p = await ctx.newPage();
  const log = watch(p, url);
  results.file_csp = { ...summarize(await openAndWait(p, url)), ...log };
  await ctx.close();
}

results.browser = `chromium ${browser.version()}`;
await browser.close();
server.close();
console.log(JSON.stringify(results, null, 2));
