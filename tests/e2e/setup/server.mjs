/* global document, window, setTimeout */
// Gemeinsames der Server-Tests (ADR-0113, ADR-0115): Prüfliste mit Bericht für den Feature-Katalog und der gebaute
// Anwendungsserver dist/cuong-os-server.mjs als eigener Prozess.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SERVER = fileURLToPath(new URL('../../../apps/forge-server/dist/cuong-os-server.mjs', import.meta.url));
export const HTML = fileURLToPath(new URL('../../../apps/forge-web/dist/cuong-os.html', import.meta.url));
export const PASSWORD = 'e2e-langes-passwort';

const xmlEsc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Prüfliste eines Durchlaufs; beim Beenden entsteht reports/<report>. */
export function checklist(file, report) {
  const failures = [];
  const results = new Map();
  process.on('exit', () => {
    const out = new URL('../../../reports/', import.meta.url);
    mkdirSync(out, { recursive: true });
    const cases = [...results].map(([name, ok]) => `  <testcase classname="${file}" name="${xmlEsc(name)}">${ok ? '' : '<failure message="Prüfung fehlgeschlagen"/>'}</testcase>`);
    writeFileSync(new URL(report, out), `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="e2e"><testsuite name="${file}" tests="${results.size}" failures="${failures.length}">\n${cases.join('\n')}\n</testsuite></testsuites>\n`);
  });
  return {
    failures,
    check(cond, msg) {
      if (!cond) failures.push(msg);
      results.set(msg, (results.get(msg) ?? true) && !!cond);
    },
    finish(title) {
      if (failures.length) {
        console.error(`E2E (${title}) FEHLGESCHLAGEN:\n- ${failures.join('\n- ')}`);
        process.exit(1);
      }
      console.log(`E2E (${title}) bestanden: ${results.size} Prüfungen.`);
    },
  };
}

/** Eigener Datenordner; `start` startet den Server darin, auch nach einem Ende noch einmal. */
export function serverFolder(...args) {
  const dir = mkdtempSync(join(tmpdir(), 'cuong-e2e-server-'));
  const data = join(dir, 'daten');
  return {
    dir,
    data,
    remove: () => rmSync(dir, { recursive: true, force: true }),
    async start(port = 0) {
      const child = spawn(process.execPath, [SERVER, '--port', String(port), '--data', data, '--html', HTML, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
      let log = '';
      child.stdout.on('data', (c) => (log += c));
      child.stderr.on('data', (c) => (log += c));
      for (let i = 0; i < 100 && !/läuft auf http/.test(log) && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 100));
      const url = /läuft auf (http:\S+)/.exec(log)?.[1];
      if (!url) throw new Error(`Server startet nicht: ${log}`);
      await new Promise((r) => setTimeout(r, 100));
      return { url, port: Number(new URL(url).port), code: /Einrichtungscode: (\S+)/.exec(log)?.[1] ?? null, log: () => log, stop: async () => { const gone = once(child, 'exit'); child.kill('SIGTERM'); return (await gone)[0]; } };
    },
  };
}

export const appears = (page, sel, timeout = 8000) => page.waitForSelector(sel, { timeout }).then(() => true, () => false);
export const ready = (page) => page.waitForSelector('body[data-ready="true"]');
export const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
/** Bildschirmfotos nur mit E2E_SHOTS=<Ordner>. */
export const shot = (page, name) => (process.env.E2E_SHOTS ? page.screenshot({ path: join(process.env.E2E_SHOTS, `${name}.png`) }) : null);
/** Bei einem Abbruch: jede offene Seite fotografieren. */
export async function shotAll(browser) {
  for (const [i, c] of browser.contexts().entries()) await shot(c.pages()[0], `abbruch-${i}`)?.catch(() => {});
}

/** Ein Gerät mit eigener Anmeldung. Skriptfehler und Meldungen der Konsole landen in `errors`. */
export async function openDevice(browser, name, opts, errors) {
  const ctx = await browser.newContext({ locale: 'de-DE', ...opts });
  const page = await ctx.newPage();
  watch(name, page, errors);
  return { ctx, page };
}
export function watch(name, page, errors) {
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => !/Der Server ist nicht erreichbar|Datenbank wurde gewechselt/.test(e.message) && errors.push(`${name}: ${e}`));
  // 401, 403, 409 und der absichtliche Serverausfall melden sich als „Failed to load resource“
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|\/_cuong\/status.*Content Security Policy/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
}
export async function setUp(page, server) {
  await page.goto(server.url);
  await page.fill('input[name="code"]', server.code);
  await page.fill('input[name="password"]', PASSWORD);
  await page.fill('input[name="repeat"]', PASSWORD);
  await page.click('.server-form button[type="submit"]');
  await ready(page);
}
/** Anmelden auf der Startseite oder im Dialog darüber. */
export async function logIn(page) {
  await page.fill('.server-form input[name="password"]', PASSWORD);
  await page.click('.server-form button[type="submit"]');
}
