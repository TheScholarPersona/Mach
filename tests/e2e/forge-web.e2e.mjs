/* global document, window, navigator, caches, location, setTimeout, getComputedStyle, fetch, SVGElement, HTMLElement, File, TextEncoder, TextDecoder, DOMException */
// E2E: öffnet dist/cuong-os.html in Chromium (über localhost) und prüft echte Bedienung:
// Selbsttest, dauerhafte Speicherung (OPFS), Anlegen über das Formular, Pflichtfeld, Neuladen, zweiter Tab, Papierkorb,
// keine Netzwerkanfragen, keine Konsolenfehler, kein horizontales Scrollen bei 390 px.
// Hinweis: Playwright-Chromium ≠ Safari auf iOS; Apple-Geräte werden manuell geprüft (docs/architecture/10 §4).
import './setup/debug-env.mjs';
import './setup/no-midnight.mjs';
import { studioDataFixture } from './setup/studio-data.mjs';
import { fahrzeugverwaltungTemplate } from './setup/fahrzeugverwaltung.ts';
import { chromium } from 'playwright';
import { createRelay } from '../../tools/forge-relay/relay.mjs';
import { createSyncServer } from '../../tools/forge-sync/sync-server.mjs';
import { createAppleBridge, MemoryStore } from '../../tools/forge-apple/apple-bridge.mjs';
import { createServer } from 'node:http';
import { readdirSync, readFileSync, rmSync, writeFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Buffer } from 'node:buffer';

const html = readFileSync(new URL('../../apps/forge-web/dist/cuong-os.html', import.meta.url));
// Stufe R1: kleiner REST-Dienst auf 127.0.0.1 (CORS erlaubt) – vom Standard der Netz-Freigaben (localhost) gedeckt
const api = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify({ items: [{ plate: 'HH-RE 1', make: 'Tesla', price: '39990.00' }, { plate: 'HH-RE 2', make: 'BYD', price: '1.234,50' }] }));
}).listen(0, '127.0.0.1');
await new Promise((r) => api.once('listening', r));
const API_URL = `http://127.0.0.1:${api.address().port}/flotte`;
// Stufe R2: echtes CUONG-OS-REST-Relay (ohne Abhängigkeiten) auf 127.0.0.1
const RELAY_TOKEN = 'e2e-relay-token-0123456789';
const relay = createRelay({ token: RELAY_TOKEN, forgeGoneMs: 1500 }).listen(0, '127.0.0.1');
await new Promise((r) => relay.once('listening', r));
const RELAY_URL = `http://127.0.0.1:${relay.address().port}`;
const relayCall = (path, init = {}) => fetch(`${RELAY_URL}${path}`, { ...init, headers: { authorization: `Bearer ${RELAY_TOKEN}`, 'content-type': 'application/json', ...(init.headers ?? {}) } });

// ADR-0076: nachgebauter LM-Studio-Server (OpenAI-kompatibel, CORS wie „Enable CORS“) auf 127.0.0.1
const aiCalls = [];
const lmStudio = createServer((req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
  if (req.method === 'OPTIONS') return void res.writeHead(204, cors).end();
  if (req.url === '/v1/models') return void res.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'qwen2.5-7b-instruct' }, { id: 'text-embedding-nomic-embed-text-v1.5' }] }));
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const j = JSON.parse(body || '{}');
    aiCalls.push(j);
    const ask = j.messages?.[1]?.content ?? '';
    // ADR-0091: Assistent – Antwort mit einem gültigen und einem unbekannten Quellenverweis
    if (ask.startsWith('# Frage an CUONG OS')) {
      const content = '<think>Ich lese die Quellen.</think>Das Fahrzeug M-AB 1234 ist erfasst [1]. Weiteres steht in [9].';
      return void res.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ model: j.model, choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 700, completion_tokens: 30 } }));
    }
    // ADR-0078: KI-Entwurf – erste Runde mit unbekanntem Feldtyp, nach dem Korrekturauftrag richtig
    if (ask.startsWith('Du entwirfst eine Anwendung für CUONG OS')) {
      const fixed = ask.includes('## Probleme in deinem Entwurf');
      const draft = {
        name: 'Vertragsablage',
        description: 'Verträge mit Kunden',
        tables: [
          { name: 'Kunden', fields: [{ label: 'Firma', type: 'text', required: true }, { label: 'E-Mail', type: 'email' }] },
          {
            name: 'Verträge',
            fields: [
              { label: 'Titel', type: 'text', required: true },
              { label: 'Kunde', type: 'reference', target: 'Kunden', inverse: 'Verträge' },
              { label: 'Status', type: fixed ? 'single_select' : 'ampel', choices: ['Entwurf', 'Aktiv', 'Gekündigt'] },
              { label: 'Betrag', type: 'currency' },
              { label: 'Ende', type: 'date' },
            ],
            views: [{ name: 'Nach Status', type: 'kanban', field: 'Status' }],
          },
        ],
        automations: [
          { name: 'Ende melden', table: 'Verträge', trigger: 'date_reached', dateField: 'Ende', offsetDays: -30, action: 'notify', message: 'Vertrag endet in 30 Tagen' },
          { name: 'An Buchhaltung', table: 'Verträge', trigger: 'record_created', action: 'webhook', url: 'https://buchhaltung.example.org/hook' },
        ],
        dashboards: [{ name: 'Übersicht', widgets: [{ title: 'Summe', type: 'kpi', table: 'Verträge', measure: 'sum', field: 'Betrag' }] }],
      };
      const content = '<think>Ich plane die Tabellen.</think>\n```json\n' + JSON.stringify(draft) + '\n```';
      return void res.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ model: j.model, choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 3000, completion_tokens: 400 } }));
    }
    const id = /\| ([0-9a-f-]{36}) \| M-AB 1234 \|/.exec(j.messages?.[1]?.content ?? '')?.[1] ?? 'unbekannt';
    const content = '<think>Ich prüfe die Fahrzeuge.</think>\nVorschlag:\n```json\n' + JSON.stringify({ cuong: 'aenderungen', aenderungen: [{ aktion: 'aendern', tabelle: 'Fahrzeuge', id, werte: { Modell: 'Golf 8 GTI' }, begruendung: 'laut Datenblatt' }] }) + '\n```';
    res.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ model: j.model, choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 80 } }));
  });
}).listen(0, '127.0.0.1');
await new Promise((r) => lmStudio.once('listening', r));
const LMSTUDIO_URL = `http://127.0.0.1:${lmStudio.address().port}`;

// ADR-0098: Begleitdatei für den Offline-Start wie im Release – der ganze Durchlauf läuft mit aktivem Service Worker
const swFile = readFileSync(new URL('../../release/cuong-os-sw.js', import.meta.url));
const server = createServer((req, res) => {
  if (req.url === '/cuong-os.html') res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html);
  else if (req.url === '/cuong-os-sw.js') res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }).end(swFile);
  else res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://localhost:${server.address().port}/cuong-os.html`;
const failures = [];
const appears = (page, sel) => page.waitForSelector(sel, { timeout: 5000 }).then(() => true, () => false);
// Jede Prüfung wird mit Ergebnis protokolliert (JUnit-Bericht für den Feature-Katalog, docs/feature-katalog.md):
// Testname = Meldung ohne „[light]/[dark]“; eine Prüfung gilt nur als bestanden, wenn sie in allen Durchläufen bestand.
const results = new Map();
const check = (cond, msg) => {
  if (!cond) failures.push(msg);
  const name = String(msg).replace(/^\[[a-z]+\]\s*/, '');
  const prev = results.get(name);
  results.set(name, { ok: (prev?.ok ?? true) && !!cond, runs: (prev?.runs ?? 0) + 1 });
};
// Ganzer Lauf ohne Angabe. E2E_PART=light|dark|rest führt nur diesen Teil aus: drei Prozesse nebeneinander prüfen dasselbe in der halben Zeit.
const PART = process.env.E2E_PART ?? '';
if (!['', 'light', 'dark', 'rest'].includes(PART)) throw new Error(`E2E_PART unbekannt: ${PART}`);
const runs = (part) => !PART || PART === part;
const xmlEsc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
process.on('exit', () => {
  const dir = new URL('../../reports/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  const cases = [...results].map(([name, r]) => `  <testcase classname="tests/e2e/forge-web.e2e.mjs" name="${xmlEsc(name)}">${r.ok ? '' : '<failure message="Prüfung fehlgeschlagen"/>'}</testcase>`);
  const failed = [...results.values()].filter((r) => !r.ok).length;
  // Berichte der jeweils anderen Aufteilung entfernen, damit der Katalog keine alten Ergebnisse liest
  for (const f of readdirSync(dir)) if (PART ? f === 'e2e-junit.xml' : /^e2e-junit-\w+\.xml$/.test(f)) rmSync(new URL(f, dir));
  writeFileSync(new URL(PART ? `e2e-junit-${PART}.xml` : 'e2e-junit.xml', dir), `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="e2e"><testsuite name="tests/e2e/forge-web.e2e.mjs" tests="${results.size}" failures="${failed}">\n${cases.join('\n')}\n</testsuite></testsuites>\n`);
});


// Stufe S1b: Barrierefreiheit – nach jedem Klick werden die sichtbaren Bedienelemente geprüft (ohne Zusatzbibliothek):
// zugänglicher Name (aria-labelledby, aria-label, <label>, Text, alt, title), Dialoge mit Namen, Bilder mit alt,
// eindeutige IDs, Sprache des Dokuments, Mindestgröße für Fingerbedienung (24 × 24 px, WCAG 2.2 AA 2.5.8).
const a11yAudit = () => {
  const vis = (el) => {
    const st = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return st.visibility !== 'hidden' && st.display !== 'none' && r.width > 0 && r.height > 0;
  };
  const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const name = (el) => {
    const lb = el.getAttribute('aria-labelledby');
    if (lb) return lb.split(/\s+/).map((id) => text(document.getElementById(id))).join(' ').trim();
    const al = el.getAttribute('aria-label')?.trim();
    if (al) return al;
    if (el.labels?.length) {
      const t = [...el.labels].map(text).join(' ').trim();
      if (t) return t;
    }
    if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type)) return el.value.trim();
    if (!['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) {
      const t = text(el) || [...el.querySelectorAll('img[alt]')].map((i) => i.alt).join(' ').trim();
      if (t) return t;
    }
    return (el.getAttribute('title') ?? el.getAttribute('placeholder') ?? '').trim();
  };
  const snip = (el) => el.outerHTML.replace(/\s+/g, ' ').slice(0, 160);
  const out = { name: [], dialog: [], img: [], ids: [], lang: [], target: [] };
  const sel = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=checkbox], [role=switch], [role=menuitem], [tabindex]:not([tabindex="-1"])';
  for (const el of document.querySelectorAll(sel)) {
    if (!vis(el) || el.closest('[inert], [aria-hidden="true"]')) continue;
    if (!name(el)) out.name.push(snip(el));
    const r = el.getBoundingClientRect();
    // Ausgenommen (WCAG 2.5.8): Links im Fließtext, Kästchen mit Beschriftung (die Beschriftung ist Zielfläche), deaktivierte und
    // unsichtbare Dateifelder, reine Fokusziele ohne Rolle (z. B. Balken mit Wert-Hinweis) und Diagramme in SVG (zoombar, Eintrag auch über die Liste erreichbar)
    const exempt = (el.tagName === 'A' && getComputedStyle(el).display === 'inline') || (['checkbox', 'radio'].includes(el.type) && el.labels?.length) || el.disabled || el.classList.contains('visually-hidden')
      || el instanceof SVGElement || (el.hasAttribute('tabindex') && !el.hasAttribute('role') && !el.matches('button, a, input, select, textarea, summary'));
    // 0,01 px Spielraum: Während einer Einblendung (transform) liefert der Browser für 24 px auch 23,99997
    if (!exempt && (r.width < 23.99 || r.height < 23.99)) out.target.push(`${+r.width.toFixed(2)}×${+r.height.toFixed(2)} ${snip(el)}`);
  }
  for (const d of document.querySelectorAll('dialog[open]')) if (!name(d) && !d.querySelector('h1, h2, h3')) out.dialog.push(snip(d));
  for (const img of document.querySelectorAll('img:not([alt])')) if (vis(img)) out.img.push(snip(img));
  const ids = new Map();
  for (const e of document.querySelectorAll('[id]')) ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
  for (const [id, n] of ids) if (n > 1) out.ids.push(`id="${id}" ${n}×`);
  // Dokumentsprache muss der gewählten Sprache entsprechen (ADR-0068; Vorgabe Deutsch)
  let want = 'de';
  try { want = globalThis.localStorage.getItem('cuong.lang') === 'en' ? 'en' : 'de'; } catch { /* ohne Speicher gilt Deutsch */ }
  if (!new RegExp(`^${want}\\b`).test(document.documentElement.lang)) out.lang.push(`lang="${document.documentElement.lang}" (gewählt: ${want})`);
  return out;
};
const A11Y = { name: 'Bedienelement ohne zugänglichen Namen', dialog: 'Dialog ohne Namen', img: 'Bild ohne Alternativtext', ids: 'doppelte IDs', lang: 'Dokumentsprache passt nicht zur gewählten Sprache', target: 'Bedienelement kleiner als 24 × 24 px' };

const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || undefined});
browser.on('disconnected', () => console.error('Browser getrennt (Prozess beendet)'));
for (const colorScheme of ['light', 'dark'].filter(runs)) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
  // ADR-0072: Der Ordner-Dialog des Browsers lässt sich nicht fernsteuern – ein Ordner im Browserspeicher (OPFS) hat dieselbe Schnittstelle
  // Ordner verbinden (ADR-0072): Ordner im Speicher der Seite statt echter Dateien. Die File System Access API ließ den
  // Browser-Prozess der Headless-Shell in der CI ohne Meldung enden; getestet wird so der Abgleich über die Oberfläche.
  await ctx.addInitScript(() => {
    const files = new Map();
    window.__e2eVault = files;
    const fileHandle = (path, name) => ({
      kind: 'file',
      name,
      getFile: async () => new File([files.get(path) ?? new Uint8Array()], name),
      createWritable: async () => {
        let data = new Uint8Array();
        return { write: async (b) => { data = typeof b === 'string' ? new TextEncoder().encode(b) : new Uint8Array(b); }, close: async () => { files.set(path, data); } };
      },
    });
    const dirHandle = (prefix, name) => ({
      kind: 'directory',
      name,
      async *values() {
        const seen = new Set();
        for (const p of [...files.keys()].filter((k) => k.startsWith(prefix))) {
          const rest = p.slice(prefix.length);
          const first = rest.split('/')[0];
          if (seen.has(first)) continue;
          seen.add(first);
          yield rest.includes('/') ? dirHandle(`${prefix}${first}/`, first) : fileHandle(p, first);
        }
      },
      getDirectoryHandle: async (n) => dirHandle(`${prefix}${n}/`, n),
      getFileHandle: async (n, o) => {
        if (!files.has(prefix + n) && !o?.create) throw new DOMException('fehlt', 'NotFoundError');
        return fileHandle(prefix + n, n);
      },
      removeEntry: async (n) => void files.delete(prefix + n),
      queryPermission: async () => 'granted',
      requestPermission: async () => 'granted',
    });
    window.showDirectoryPicker = async () => dirHandle('', 'e2e-vault');
  });
  const page = await ctx.newPage();
  const foreign = [];
  let appleUrl = 'http://127.0.0.1:9';
  const consoleErrors = [];
  // Absichtliche Proben der Test-HTML-App (Stufe K1) gehen an *.example.org und MÜSSEN von der Runner-CSP blockiert werden:
  // sie zählen nur dann nicht, wenn sie tatsächlich scheitern (requestfailed) – sonst bleibt der Fehler stehen.
  const PROBE = /^https:\/\/(cdn\.)?example\.org\//;
  // Abrufe des Test-REST-Dienstes (Stufe R1) sind gewollt und freigegeben
  page.on('request', (r) => r.url() !== url && !/^(data|blob):/.test(r.url()) && !r.url().startsWith(API_URL) && !r.url().startsWith(RELAY_URL) && !r.url().startsWith(LMSTUDIO_URL) && !r.url().startsWith('http://127.0.0.1:9/') && !r.url().startsWith(`${appleUrl}/apple/v1/`) && foreign.push(r.url()));
  page.on('requestfailed', (r) => {
    if (!PROBE.test(r.url())) return;
    const i = foreign.indexOf(r.url());
    if (i >= 0) foreign.splice(i, 1);
  });
  page.on('console', (m) => m.type() === 'error' && !(/Content Security Policy|Refused to connect/.test(m.text()) && /example\.org/.test(m.text())) && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push(String(e)));
  const tag = `[${colorScheme}]`;
  page.on('crash', () => console.error(`${tag} Seite abgestürzt (renderer crash)`));
  // Barrierefreiheit (Stufe S1b): Prüfung nach jedem Klick, Funde gesammelt und am Ende je Regel gemeldet
  const a11y = Object.fromEntries(Object.keys(A11Y).map((k) => [k, new Map()]));
  const audit = async (after) => {
    const found = await page.evaluate(a11yAudit).catch(() => null); // Seite lädt gerade neu
    for (const [k, list] of Object.entries(found ?? {})) for (const f of list) if (!a11y[k].has(f)) a11y[k].set(f, after);
  };
  const click = page.click.bind(page);
  page.click = async (selector, opts) => {
    const r = await click(selector, opts);
    await audit(selector);
    return r;
  };

  const studioContext = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
  const lab = await studioContext.newPage();
  const labButton = (label) => lab.getByRole('button', { name: label, exact: true });
  await lab.goto(url);
  await lab.click('[data-role="new-app"]');
  const [fixtureFile] = await Promise.all([lab.waitForEvent('filechooser'), lab.click('[data-role="template-file"]')]);
  await fixtureFile.setFiles({
    name: 'Beziehungsprobe.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(studioDataFixture())),
  });
  await lab.locator('.grid tbody tr').filter({ hasText: 'Alter Wert' }).waitFor();
  async function checkWebLink(page, link, key) {
    await page.context().route('https://linktest.invalid/**', route => route.fulfill({ contentType: 'text/plain', body: 'Lokales Testziel' }));
    const popup = page.context().waitForEvent('page');
    if (key) await link.press('Enter');
    else await link.click();
    const target = await popup;
    await target.getByText('Lokales Testziel').waitFor();
    check(target.url() === 'https://linktest.invalid/probe' && !(await page.locator('dialog[open]').count()), `${tag} Webadresse öffnet per ${key ? 'Tastatur' : 'Klick'} das Ziel`);
    await target.close();
  }
  await checkWebLink(lab, lab.locator('.grid a[href="https://linktest.invalid/probe"]'), true);
  await labButton('Verknüpfte Spalten').click();
  await lab.getByLabel('Ziel → Kundennummer').check();
  await lab.getByLabel('Ziel → E-Mail').check();
  await labButton('Übernehmen').click();
  await lab.getByRole('cell', {name:'eins@example.org', exact:true}).click();
  const findTarget = lab.getByLabel('Ziel durchsuchen');
  await findTarget.fill('Alter Wert');
  await lab.waitForFunction(() => document.querySelectorAll('dialog select option').length >= 3 && document.querySelector('dialog select').textContent.includes('K002'));
  const selectTarget = lab.getByLabel('Ziel', {exact:true});
  check((await selectTarget.innerText()).includes('eins@example.org') && (await selectTarget.innerText()).includes('zwei@example.org'), `${tag} Gleichnamige Verknüpfungsziele sind anhand ihrer Zusatzfelder unterscheidbar`);
  await findTarget.fill('K001');
  await lab.waitForFunction(() => !document.querySelector('dialog select').textContent.includes('K002') && document.querySelector('dialog select').textContent.includes('K001'));
  await findTarget.fill('fehlender-treffer');
  await lab.getByText('Keine Treffer', {exact:true}).waitFor();
  await findTarget.fill('zwei@example.org');
  await selectTarget.selectOption({label:'Alter Wert · E-Mail: zwei@example.org · Kundennummer: K002'});
  await lab.locator('dialog button[type=submit]').click();
  await lab.getByRole('cell', {name:'K002', exact:true}).waitFor();
  await labButton('Alte Ziele').click();
  await lab.getByRole('cell', {name:'zwei@example.org', exact:true}).click();
  await lab.getByLabel('E-Mail', {exact:true}).fill('aktuell@example.org');
  await lab.locator('dialog button[type=submit]').click();
  await lab.getByRole('cell', {name:'aktuell@example.org', exact:true}).waitFor();
  await labButton('Quellen').click();
  await lab.getByRole('cell', {name:'aktuell@example.org', exact:true}).waitFor();
  check(await lab.getByRole('cell', {name:'K002', exact:true}).isVisible(), `${tag} Verknüpfte Spalten zeigen aktuelle Werte desselben Ziels`);
  await lab.click('[data-role="mode-studio"]');
  const csvFile = async (text) => {
    const [chooser] = await Promise.all([lab.waitForEvent('filechooser'), labButton('Tabelle aus CSV importieren').click()]);
    await chooser.setFiles({ name: 'Lieferliste.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
  };
  const publishLab = async () => {
    await labButton('Veröffentlichen …').click();
    const d = lab.locator('dialog[open]');
    await d.getByRole('button', { name: 'Jetzt veröffentlichen' }).waitFor();
    for (const c of await d.getByRole('checkbox').all()) await c.check();
    await d.getByRole('button', { name: 'Jetzt veröffentlichen' }).click();
    await d.waitFor({ state: 'hidden' });
    await lab.locator('[data-role="draft-status"]').filter({ hasText: 'Veröffentlicht' }).waitFor();
  };
  await csvFile('Name;Name\nA;B');
  await lab.getByText('Doppelte Überschrift in der Kopfzeile.').waitFor();
  check(
    (await lab.getByText('Doppelte Überschrift in der Kopfzeile.').isVisible()) && (await labButton('Lieferliste').count()) === 0,
    `${tag} CSV-Tabellenfehler erzeugt eine Tabelle`,
  );
  await labButton('Abbrechen').click();
  const sampleCsv = '\uFEFFID;Ort\r\n001;"Hamburg; Mitte"\r\n001;Köln';
  await csvFile(sampleCsv);
  await labButton('Abbrechen').click();
  check(
    (await labButton('Lieferliste').count()) === 0 && (await labButton('Veröffentlichen …').count()) === 0,
    `${tag} CSV-Abbruch verändert den Entwurf`,
  );
  await csvFile(sampleCsv);
  await lab.getByLabel('CSV-Spalte ID als normale Textspalte übernehmen').check();
  await labButton('Tabelle in Entwurf übernehmen').click();
  await lab.locator('dialog[open]').waitFor({ state: 'hidden' });
  await csvFile('Ort,PLZ\nBerlin,01234');
  await lab.getByLabel('Neue Tabelle').fill('Ortsliste');
  await labButton('Tabelle in Entwurf übernehmen').click();
  await publishLab();
  await lab.click('[data-role="mode-data"]');
  await labButton('Ortsliste').click();
  await lab.locator('.grid tbody tr').filter({hasText:'Berlin'}).waitFor();
  check((await lab.locator('.grid').innerText()).includes('01234'), `${tag} CSV-Tabelle ohne ID-Spalte verliert Textwerte`);
  await labButton('Lieferliste').click();
  const csvGrid = lab.locator('.grid tbody tr');
  await csvGrid.filter({ hasText: 'Hamburg; Mitte' }).waitFor();
  check(
    (await csvGrid.count()) === 2 &&
      (await lab.locator('.grid td').filter({ hasText: /^001$/ }).count()) === 2 &&
      (await lab.locator('.grid').innerText()).includes('Hamburg; Mitte'),
    `${tag} Neue CSV-Tabelle verliert Zeilen oder führende Nullen`,
  );
  await lab.click('[data-role="export"]');
  const [csvProof] = await Promise.all([lab.waitForEvent('download'), labButton('Exportieren').click()]);
  const importedRecords = JSON.parse(readFileSync(await csvProof.path(), 'utf8')).tables[0].records;
  check(
    importedRecords.length === 2 &&
      new Set(importedRecords.map((r) => r.id)).size === 2 &&
      importedRecords.every((r) => r.id && r.id !== '001' && Object.values(r.values).includes('001')),
    `${tag} CSV-Spalte überschreibt interne Datensatz-ID`,
  );
  await lab.click('[data-role="mode-studio"]');
  await lab.click('[data-role="relations"]');
  // Auswahl im Augenblick ihres Erscheinens: Sie muss schon dann reagieren
  await lab.evaluate(() => {
    const seen = new globalThis.MutationObserver(() => {
      const t = [...document.querySelectorAll('dialog[open] select')].find((x) => [...x.options].some((o) => o.text === 'Neue Ziele'));
      if (!t) return;
      seen.disconnect();
      t.value = [...t.options].find((o) => o.text === 'Neue Ziele').value;
      t.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
    });
    seen.observe(document.body, { childList: true, subtree: true });
  });
  await labButton('Zieltabelle ändern').click();
  const mapping = lab.getByLabel(/^Alter Wert/);
  await mapping.waitFor();
  check(
    (await labButton('Änderung in Entwurf übernehmen').isDisabled()) &&
      (await lab.getByText('1 betroffene Zuordnung, einschließlich Papierkorb.').isVisible()),
    `${tag} Zielwechsel ohne ausdrückliche Zuordnung freigegeben`,
  );
  await mapping.selectOption({ index: 1 });
  await labButton('Änderung in Entwurf übernehmen').click();
  await publishLab();
  await lab.click('[data-role="mode-data"]');
  await lab.locator('.grid tbody tr').filter({ hasText: 'Neuer Wert' }).waitFor();
  check((await lab.locator('.grid').innerText()).includes('Brief'), `${tag} Zielwechsel verliert die Quelle`);
  await lab.click('[data-role="mode-studio"]');
  await labButton('Neue Ziele').click();
  await labButton('Archivieren').click();
  check(
    await lab.getByText('Quellen · Ziel → Neue Ziele', { exact: true }).isVisible(),
    `${tag} Archivierungsblocker verschweigt Beziehungsenden`,
  );
  await labButton('Beziehung lösen').click();
  await labButton('Abbrechen').click();
  check((await labButton('Veröffentlichen …').count()) === 0, `${tag} Abgebrochenes Lösen hinterlässt einen Entwurf`);
  await lab.click('[data-role="relations"]');
  await labButton('Beziehung lösen').click();
  await labButton('Änderung in Entwurf übernehmen').click();
  await publishLab();
  await labButton('Neue Ziele').click();
  await labButton('Archivieren').click();
  await publishLab();
  await labButton('Endgültig löschen').click();
  await labButton('Bestätigen').click();
  await publishLab();
  check((await labButton('Neue Ziele (archiviert)').count()) === 0, `${tag} Gelöste Zieltabelle nicht separat löschbar`);
  await lab.click('[data-role="settings-link"]');
  await lab.locator('[data-role="snapshot"]').filter({ hasText: 'Revision 4 ' }).getByRole('button', { name: 'Wiederherstellen' }).click();
  await lab.locator('dialog[open]').getByRole('button', { name: 'Wiederherstellen' }).click();
  await lab.locator('.grid tbody tr').filter({ hasText: 'Neuer Wert' }).waitFor();
  check(
    (await lab.locator('.grid').innerText()).includes('Brief') && (await labButton('Neue Ziele').isVisible()),
    `${tag} Schnappschuss stellt Ziel und alte Zuordnung nicht wieder her`,
  );
  await studioContext.close();

  const crmContext = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme });
  const crm = await crmContext.newPage();
  await crm.clock.setFixedTime(new Date('2026-04-05T12:00:00Z'));
  const crmRequests = [];
  crm.on('request', request => { if (request.url() !== url && !/^(data|blob):/.test(request.url())) crmRequests.push(request.url()); });
  await crm.goto(url);
  await crm.click('[data-role="new-app"]');
  await crm.click('[data-template="Persönliches CRM"] button');
  await crm.locator('.crm').waitFor();
  const crmOverflow = () => crm.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check(!(await crmOverflow()), `${tag} CRM Heute mit horizontalem Überlauf`);
  const btn = (name) => crm.getByRole('button', { name, exact: true });
  const clickCrm = (name) => btn(name).click();
  const fillCrm = (name, value) => crm.getByLabel(name, { exact: true }).fill(value);
  const saveCrm = async () => {
    await clickCrm('Speichern');
    await crm.locator('dialog[open]').waitFor({ state: 'detached' });
  };
  await clickCrm('Kontakt hinzufügen');
  await clickCrm('Speichern');
  check(
    (await crm.getByLabel('Anzeigename').evaluate((e) => e.validity.valueMissing)) && !(await crmOverflow()),
    `${tag} CRM Kontaktformular ohne Pflichtprüfung oder mit Überlauf`,
  );
  await fillCrm('Anzeigename', 'Lea');
  await saveCrm();
  await clickCrm('Einstellungen');
  await clickCrm('Gruppe hinzufügen');
  await fillCrm('Gruppenname', 'Freunde');
  await saveCrm();
  await clickCrm('Kontakte');
  await clickCrm('Lea');
  await clickCrm('Kontakt bearbeiten');
  await crm.getByLabel('Gruppe · Freunde').check();
  await fillCrm('Links (eine Angabe je Zeile)', 'linktest.invalid/probe\nhttps://example.org\njavascript:void(0)');
  await fillCrm('Geburtstag (TT.MM.)', '07.04.');
  await fillCrm('Kontaktrhythmus in Tagen', '30');
  await fillCrm('Rhythmus ab', '2026-01-01');
  await saveCrm();
  await crm.getByText('Kontaktdaten öffnen', { exact: true }).click();
  check(await crm.locator('details a').count() === 2, `${tag} CRM rendert nur gültige Webadressen als Links`);
  await checkWebLink(crm, crm.getByRole('link', { name: 'linktest.invalid/probe' }), false);
  await clickCrm('Zur Kontaktliste');
  await fillCrm('Suche', 'Lea');
  check(await btn('Lea').isVisible(), `${tag} CRM Anzeigename nicht auffindbar`);
  await fillCrm('Suche', 'Freunde');
  check(await btn('Lea').isVisible(), `${tag} CRM ergänzte Gruppe nicht auffindbar`);
  await clickCrm('Lea');
  await clickCrm('Kontakt festhalten');
  await fillCrm('Datum', '2026-02-12');
  await fillCrm('Notiz', 'Lea zieht im März um');
  await fillCrm('Folgeerinnerung am', '2026-04-05');
  await fillCrm('Anlass der Folgeerinnerung', 'Lea fragen, wie der Umzug gelaufen ist');
  await saveCrm();
  const promise = 'Lea · Lea fragen, wie der Umzug gelaufen ist';
  const rhythm = crm.locator('article').filter({ has: btn('Lea · Kontaktrhythmus') });
  check(
    (await rhythm.textContent()).includes('14.03.2026') && (await btn(promise).isVisible()),
    `${tag} CRM Rhythmus oder separate Zusage falsch`,
  );
  await clickCrm('Kontakt festhalten');
  await fillCrm('Datum', '2026-01-11');
  await fillCrm('Notiz', 'Früher');
  await saveCrm();
  const history = crm.locator('article[id^="talk-"]');
  check(
    (await history.first().textContent()).includes('12.02.2026') && (await history.last().textContent()).includes('11.01.2026'),
    `${tag} CRM Rückdatierung falsch sortiert`,
  );
  await history.first().getByText('Gespräch bearbeiten').click();
  await fillCrm('Datum', '2026-01-02');
  await saveCrm();
  check(
    (await history.first().textContent()).includes('11.01.2026') && (await rhythm.textContent()).includes('10.02.2026'),
    `${tag} CRM jüngstes Gespräch nach Änderung falsch`,
  );
  await history.first().getByText('Gespräch löschen').click();
  await clickCrm('Löschen');
  await crm.waitForFunction(() => document.querySelectorAll('article[id^="talk-"]').length === 1);
  check((await rhythm.textContent()).includes('01.02.2026'), `${tag} CRM jüngstes Gespräch nach Löschung falsch`);
  await clickCrm('Zur Kontaktliste');
  check((await crm.locator('.crm article').innerText()).includes('Letzter Kontakt 02.01.2026'), `${tag} CRM letzter Kontakt in Liste falsch`);
  await clickCrm('Lea');
  await clickCrm('Kontakt bearbeiten');
  await fillCrm('Persönliche Notizen', 'Mag Kaffee');
  await saveCrm();
  await clickCrm('Zur Kontaktliste');
  await fillCrm('Suche', 'Kaffee');
  check(
    (await crm.locator('.crm article').innerText()).includes('Letzter Kontakt 02.01.2026') &&
      (await crm.getByText('Mag Kaffee', { exact: true }).isVisible()),
    `${tag} CRM Profilnotiz verändert letzten Kontakt oder Suchauszug fehlt`,
  );
  await clickCrm('Lea');
  await history.first().getByText('Gespräch bearbeiten').click();
  await fillCrm('Datum', '2026-02-12');
  await saveCrm();
  await clickCrm('Archivieren');
  await crm.getByLabel('Suche', { exact: true }).waitFor();
  await clickCrm('Heute');
  check((await btn(promise).count()) === 0, `${tag} CRM archivierte Zusage auf Heute sichtbar`);
  await clickCrm('Einstellungen');
  await clickCrm('Wiederherstellen');
  await crm.getByText('Das Archiv ist leer.').waitFor();
  await clickCrm('Heute');
  const coffee = crm.locator('article').filter({ has: btn(promise) });
  await coffee.waitFor();
  check((await coffee.textContent()).includes('Heute · 05.04.2026'), `${tag} CRM Lea am Stichtag nicht fällig`);
  check(
    (await btn('Lea · Geburtstag am 07.04.2026').count()) > 0 && !/Jahre alt/.test(await crm.locator('.crm').innerText()),
    `${tag} CRM Geburtstag ohne Jahr falsch`,
  );
  await clickCrm(promise);
  await clickCrm('Ausgangsgespräch');
  check(
    (await crm.locator(':focus').textContent()).includes('Lea zieht im März um'),
    `${tag} CRM Ausgangsgespräch nach Wiederherstellung fehlt`,
  );
  await coffee.getByText('Bearbeiten / Verschieben').click();
  await fillCrm('Datum', '2026-04-09');
  await saveCrm();
  await clickCrm('Heute');
  check((await coffee.textContent()).includes('Geplant · 09.04.2026'), `${tag} CRM Verschieben verliert Anlass oder bleibt fällig`);
  await clickCrm(promise);
  await coffee.getByText('Erledigen', { exact: true }).click();
  await coffee.waitFor({ state: 'detached' });
  await clickCrm('Erinnerungen');
  check((await coffee.textContent()).includes('Erledigt'), `${tag} CRM Zusage nicht erledigt`);
  await clickCrm('Kontakte');
  await clickCrm('Lea');
  await clickCrm('Kontakt festhalten');
  await fillCrm('Folgeerinnerung am', '2026-04-15');
  await clickCrm('Speichern');
  check(
    (await crm.getByRole('alert').getByText('Für eine Folgeerinnerung bitte Datum und Anlass angeben.').isVisible()) &&
      (await history.count()) === 1,
    `${tag} CRM unvollständige Folgeerinnerung gespeichert`,
  );
  await clickCrm('Abbrechen');
  await clickCrm('Kontakt bearbeiten');
  await fillCrm('Geburtstag (TT.MM.)', '31.02.');
  await clickCrm('Speichern');
  check(await crm.getByText('Bitte einen gültigen Geburtstag eingeben.').isVisible(), `${tag} CRM unmöglicher Geburtstag akzeptiert`);
  await clickCrm('Abbrechen');
  await clickCrm('Einstellungen');
  await clickCrm('Gruppe entfernen');
  await clickCrm('Entfernen');
  await crm.getByText('Noch keine Gruppen.').waitFor();
  const [exportedCrm] = await Promise.all([crm.waitForEvent('download'), clickCrm('CRM-Daten exportieren')]);
  const exportedPeople = JSON.parse(readFileSync(await exportedCrm.path(), 'utf8'));
  const lea = exportedPeople.kontakte[0];
  check(
    exportedPeople.gruppen.length === 0 &&
      lea.gruppen.length === 0 &&
      lea.name === 'Lea' &&
      lea.notizen === 'Mag Kaffee' &&
      lea.verlauf.some((t) => t.note === 'Lea zieht im März um') &&
      lea.erinnerungen.some((r) => r.reason === 'Lea fragen, wie der Umzug gelaufen ist' && r.done),
    `${tag} CRM Datenexport oder Entfernen der Gruppe fehlerhaft`,
  );
  const installRefApp = async (name) => {
    await crm.click('[data-role="new-app"]');
    await crm.locator(`.template-card[data-template="${name}"] button`).click();
    await crm.locator('.app-name').filter({hasText:name}).waitFor();
  };
  const decision = 'Mietvertrag Altstandort verlängern';
  const decisionApp = 'Project Leadership OS';
  const panel = crm.locator('dialog[open] .app-references');
  const showRefs = () => panel.locator('summary').click();
  const refButton = name => panel.getByRole('button', {name,exact:true});
  const showDecision = async () => {
    await crm.click('[data-role="nexus-link"]');
    await crm.locator('.app-card').getByRole('button', {name:decisionApp,exact:true}).click();
    await crm.locator('.tabs').getByRole('button', {name:'Entscheidungen',exact:true}).click();
    await crm.getByRole('cell',{name:decision,exact:true}).click();
    await showRefs();
  };
  const addRef = async (app, table, name, part) => {
    for (const step of ['Verweis hinzufügen',app,table,name]) await refButton(step).click();
    if (part) {
      const parts = panel.getByRole('combobox');
      await parts.selectOption(await parts.locator('option').filter({hasText:part}).getAttribute('value'));
    }
    await refButton('Verweis speichern').click();
    await refButton('Verweis hinzufügen').waitFor();
  };
  const backToDecision = async container => {
    await container.locator('summary').click();
    await container.getByRole('button', {name:decisionApp+' · Entscheidungen · '+decision,exact:true}).click();
    await showRefs();
  };
  await installRefApp('Wiki');
  await installRefApp('Dokumententresor');
  await crm.locator('.toolbar').getByRole('button', {name:'+ Neu',exact:true}).click();
  await crm.locator('dialog label:has-text("Titel") + input').fill('Mietangebot');
  await crm.locator('dialog input[type="file"]').setInputFiles({ name:'angebot.txt', mimeType:'text/plain', buffer:Buffer.from('Mietangebot für Testprojekt') });
  await crm.locator('dialog .file-item').filter({hasText:'angebot.txt'}).waitFor();
  await crm.locator('dialog button[type="submit"]').click();
  await crm.getByRole('cell',{name:'Mietangebot',exact:true}).waitFor();
  await installRefApp(decisionApp);
  // Eine Kopie mit identischen Datensatz-IDs, aber ohne Verweise, macht eine Verwechslung sichtbar.
  await crm.click('[data-role="settings-link"]');
  const [beforeRefs] = await Promise.all([crm.waitForEvent('download'),crm.getByRole('button',{name:/Backup erstellen/}).click()]);
  await showDecision();
  await addRef('Wiki','Seiten','Startseite');
  await addRef('Dokumententresor','Dokumente','Mietangebot');
  await addRef('Persönliches CRM','Kontakte','Lea','Lea zieht im März um');
  await refButton('Wiki · Seiten · Startseite').click();
  const wikiText = await crm.locator('dialog[open] [data-role="document-text"]').inputValue();
  check(wikiText.startsWith('---') && wikiText.split('\n').includes('# Startseite') && await appears(crm, 'dialog .md-view .md'), `${tag} Projektentscheidung öffnet Wiki-Artikel im Markdown-Editor`);
  await backToDecision(panel);
  await refButton('Dokumententresor · Dokumente · Mietangebot').click();
  await crm.locator('dialog .file-item button:has-text("Ansehen")').click();
  await crm.locator('dialog.viewer .viewer-text').waitFor();
  check(await crm.locator('dialog.viewer .viewer-text').innerText() === 'Mietangebot für Testprojekt', `${tag} Projektentscheidung öffnet das zugehörige Dokument`);
  await crm.locator('dialog.viewer').getByRole('button',{name:'Schließen'}).click();
  await backToDecision(panel);
  await panel.getByRole('button', {name:/Gespräch.*Lea zieht im März um/}).click();
  await crm.locator('article[id^="talk-"]:focus').waitFor();
  check((await crm.locator(':focus').textContent()).includes('Lea zieht im März um'), `${tag} App-Verweis öffnet das ausgewählte CRM-Gespräch`);
  await backToDecision(crm.locator('.crm > .app-references'));
  const cancelForm = () => crm.locator('dialog[open]').getByRole('button',{name:'Abbrechen',exact:true}).click();
  await cancelForm();
  await crm.click('[data-role="settings-link"]');
  const [copyFile] = await Promise.all([crm.waitForEvent('filechooser'),crm.click('[data-role="db-from-file"]')]);
  await copyFile.setFiles(await beforeRefs.path());
  await crm.getByLabel('Name der Datenbank',{exact:true}).fill('Verweisprobe Kopie');
  const reloadCrm = async (button) => {
    await Promise.all([crm.waitForEvent('load'),button.click()]);
    await crm.waitForSelector('body[data-ready="true"]');
  };
  await reloadCrm(crm.getByRole('button',{name:'Anlegen und öffnen'}));
  await crm.locator('[data-role="db-switch"]').filter({hasText:'Verweisprobe Kopie'}).waitFor();
  await showDecision();
  await panel.getByText('Noch keine Verweise.',{exact:true}).waitFor();
  await cancelForm();
  await crm.click('[data-role="settings-link"]');
  await reloadCrm(crm.locator('li.db-item:has-text("Meine Daten") [data-role="db-open"]'));
  await crm.locator('[data-role="db-switch"]').filter({hasText:'Meine Daten'}).waitFor();
  await showDecision();
  await refButton('Wiki · Seiten · Startseite').waitFor();
  check(await refButton('Verweis lösen').count() === 3, `${tag} Datenbankwechsel trennt Verweise bei identischen Datensatz-IDs`);
  await cancelForm();
  await crm.click('[data-role="settings-link"]');
  const [exportedSqlite] = await Promise.all([
    crm.waitForEvent('download'),
    crm.click('[data-role="db-save-sqlite"]'),
  ]);
  const sqliteFile = await exportedSqlite.path();
  if (readFileSync(sqliteFile).subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw Error('SQLite-Export erwartet');
  const [sqliteChooser] = await Promise.all([crm.waitForEvent('filechooser'), crm.click('[data-role="db-from-file"]')]);
  await sqliteChooser.setFiles(sqliteFile);
  await crm.getByLabel('Name der Datenbank', {exact:true}).fill('Verweisprobe SQLite');
  await reloadCrm(crm.getByRole('button', {name:'Anlegen und öffnen'}));
  await crm.locator('[data-role="db-switch"]').filter({hasText:'Verweisprobe SQLite'}).waitFor();
  await showDecision();
  await refButton('Dokumententresor · Dokumente · Mietangebot').click();
  await crm.locator('dialog .file-item').filter({hasText:'angebot.txt'}).getByRole('button', {name:/ansehen/i}).click();
  const attachment = await crm.locator('dialog.viewer .viewer-text').innerText();
  await crm.locator('dialog.viewer').getByRole('button', {name:'Schließen'}).click();
  await backToDecision(panel);
  await refButton('Wiki · Seiten · Startseite').waitFor();
  check(attachment === 'Mietangebot für Testprojekt' && await refButton('Verweis lösen').count() === 3, `${tag} SQLite-Kopie öffnet Testanhang und Rückverweis`);
  await panel.locator('.diag-actions').filter({hasText:'Lea zieht im März um'}).getByRole('button',{name:'Verweis lösen'}).click();
  await panel.getByRole('button', {name:/Gespräch.*Lea zieht im März um/}).waitFor({state:'detached'});
  check(await refButton('Verweis lösen').count() === 2 && await crm.locator('dialog .form-body input').first().inputValue() === decision, `${tag} Rückverweis öffnet Quelle und Lösen erhält den Datensatz`);
  await cancelForm();
  await crm.click('[data-role="settings-link"]');
  await reloadCrm(crm.locator('li.db-item:has-text("Meine Daten") [data-role="db-open"]'));
  await crm.locator('[data-role="db-switch"]').filter({hasText:'Meine Daten'}).waitFor();
  await showDecision();
  await panel.getByRole('button', {name:/Gespräch.*Lea zieht im März um/}).waitFor();
  check(await refButton('Verweis lösen').count() === 3, `${tag} Lösen in SQLite-Kopie lässt alle Verweise im Original bestehen`);
  await cancelForm();
  await crm.click('[data-role="nexus-link"]');
  await crm.locator('.app-card').getByRole('button', {name:'Persönliches CRM', exact:true}).click();
  await clickCrm('Kontakte');
  await clickCrm('Lea');
  check(await crm.getByText('Lea zieht im März um',{exact:true}).isVisible(), `${tag} Verweis lösen erhält das Gespräch`);
  await clickCrm('Archivieren');
  await crm.getByLabel('Suche', { exact: true }).waitFor();
  await clickCrm('Einstellungen');
  await clickCrm('Endgültig löschen');
  await clickCrm('Abbrechen');
  check(await btn('Wiederherstellen').isVisible(), `${tag} CRM Löschabbruch verliert Kontakt`);
  await clickCrm('Endgültig löschen');
  await crm.locator('dialog').getByRole('button', { name: 'Endgültig löschen' }).click();
  await crm.getByText('Das Archiv ist leer.').waitFor();
  const [emptyExport] = await Promise.all([crm.waitForEvent('download'), clickCrm('CRM-Daten exportieren')]);
  check(
    JSON.parse(readFileSync(await emptyExport.path(), 'utf8')).kontakte.length === 0,
    `${tag} CRM endgültig gelöschter Kontakt im Export`,
  );
  const groups = ['Familie', 'Sport'];
  await clickCrm('Einstellungen');
  for (const group of groups) {
    await clickCrm('Gruppe hinzufügen');
    await fillCrm('Gruppenname', group);
    await saveCrm();
  }
  await clickCrm('Heute');
  await clickCrm('Kontakt hinzufügen');
  await fillCrm('Anzeigename', 'Zoë');
  await fillCrm('Spitzname', 'Zuzu');
  await fillCrm('Telefonnummern (eine Angabe je Zeile)', '030 123\n040 456');
  await fillCrm('E-Mail-Adressen (eine Angabe je Zeile)', 'z@example.test\nz2@example.test');
  await fillCrm('Links (eine Angabe je Zeile)', 'https://example.test/a\nhttps://example.test/b');
  await crm.getByLabel('Gruppe · Familie').check();
  await crm.getByLabel('Gruppe · Sport').check();
  await fillCrm('Geburtstag (TT.MM.)', '01.01.');
  await fillCrm('Geburtstagsvorlauf in Tagen', '4');
  await saveCrm();
  check(!(await crm.getByText('030 123', { exact: false }).isVisible()), `${tag} CRM Kontaktdaten zunächst sichtbar`);
  await crm.getByText('Kontaktdaten öffnen').click();
  check(await crm.getByText('040 456', { exact: false }).isVisible(), `${tag} CRM Kontaktdaten nicht aufklappbar`);
  await clickCrm('Zur Kontaktliste');
  const found = [];
  for (const q of ['Zuzu', '040 456', 'z2@example.test', 'example.test/b', 'Familie', 'Sport']) {
    await fillCrm('Suche', q);
    found.push(await btn('Zoë').isVisible());
  }
  check(found.every(Boolean), `${tag} CRM Mehrfachangaben nicht auffindbar`);
  await fillCrm('Suche', '');
  await clickCrm('Kontakt hinzufügen');
  await fillCrm('Anzeigename', 'Anton');
  await saveCrm();
  await clickCrm('Zur Kontaktliste');
  check((await crm.locator('.crm article button').allTextContents()).join(',') === 'Anton,Zoë', `${tag} CRM Namenssortierung`);
  await crm.getByLabel('Mit offener Erinnerung').check();
  check((await btn('Anton').count()) === 0 && (await btn('Zoë').isVisible()), `${tag} CRM Filter offen`);
  await crm.getByLabel('Mit offener Erinnerung').uncheck();
  await crm.getByLabel('Gruppe', { exact: true }).selectOption({ label: 'Sport' });
  check((await btn('Anton').count()) === 0 && (await btn('Zoë').isVisible()), `${tag} CRM Gruppenfilter`);
  await clickCrm('Zoë');
  await clickCrm('Erinnerung erstellen');
  await fillCrm('Anlass', 'Gartentreffen');
  await fillCrm('Datum', '2026-04-07');
  await saveCrm();
  const garden = crm.locator('article').filter({ has: btn('Zoë · Gartentreffen') });
  await garden.getByText('Erledigen mit Gespräch').click();
  await fillCrm('Notiz', 'Termin vereinbart');
  await saveCrm();
  check(
    (await crm.getByText('Termin vereinbart', { exact: true }).isVisible()) && (await garden.count()) === 0,
    `${tag} CRM Erledigen mit Gespräch`,
  );
  await clickCrm('Kontakte');
  await crm.getByLabel('Gruppe', { exact: true }).selectOption('');
  await crm.getByLabel('Sortierung').selectOption('Letzter Kontakt');
  check((await crm.locator('.crm article button').allTextContents()).join(',') === 'Zoë,Anton', `${tag} CRM Sortierung letzter Kontakt`);
  await crm.getByLabel('Sortierung').selectOption('Nächste Erinnerung');
  check((await crm.locator('.crm article button').allTextContents()).join(',') === 'Zoë,Anton', `${tag} CRM Sortierung nächste Erinnerung`);
  await crm.clock.setFixedTime(new Date('2026-12-28T12:00:00Z'));
  await clickCrm('Heute');
  const bd = crm.locator('article').filter({ has: btn('Zoë · Geburtstag am 01.01.2027') });
  check((await bd.innerText()).includes('Heute · 28.12.2026'), `${tag} CRM Jahreswechsel Geburtstag mit Vorlauf`);
  await crm.clock.setFixedTime(new Date('2027-12-28T12:00:00Z'));
  await clickCrm('Heute');
  check(
    (
      await crm
        .locator('article')
        .filter({ has: btn('Zoë · Geburtstag am 01.01.2028') })
        .innerText()
    ).includes('Heute · 28.12.2027'),
    `${tag} CRM Jährlicher Geburtstag`,
  );
  check(crmRequests.length === 0, `${tag} CRM unerwarteter Netzabruf`);
  await crmContext.close();
  await page.goto(url);
  await page.waitForSelector('body[data-ready="true"]', { timeout: 30_000 });
  const checks = await page.evaluate(() => globalThis.__forgeSelfTest);
  for (const c of checks) check(c.status === 'ok', `${tag} Selbsttest ${c.name}: ${c.detail}`);
  // Feste Meldung als Nachweis im Feature-Katalog (Details stehen in den Einzelprüfungen davor)
  check(checks.length >= 7 && checks.every((c) => c.status === 'ok'), `${tag} Selbsttest beim Start nicht bestanden`);
  const info = await page.evaluate(() => globalThis.__forgeInfo);
  if (info?.persistent !== true) console.error(`${tag} Speicher-Info: ${JSON.stringify(info)}`);
  check(info?.persistent === true, `${tag} keine dauerhafte Speicherung`);
  // Startseite ist Nexus (Stufe E2)
  await page.waitForSelector('.nexus');
  check(await page.locator('.nexus .app-card').count() === 0, `${tag} Neuer Arbeitsbereich enthält vorinstallierte Apps`);
  // ADR-0116: Die Startseite beginnt mit der Skyline. Von selbst bewegt sich nichts, die Uhr läuft nur auf Wunsch
  const skyClock = () => page.textContent('.sky-clock');
  const skyRuns = async () => {
    const before = await skyClock();
    await page.waitForTimeout(400);
    return before !== await skyClock();
  };
  check(await page.locator('.nexus [data-role="skyline"] .sky-art').count() === 1 && await appears(page, '[data-role="sky-card"]:has-text("Noch ist hier nur Himmel")'), `${tag} Skyline: fehlt auf der Startseite`);
  // Zweimal, weil dazwischen eine neue Minute beginnen kann
  check(!(await skyRuns()) || !(await skyRuns()), `${tag} Skyline: bewegt sich von selbst`);
  await page.click('[data-role="sky-play"]');
  check(await skyRuns(), `${tag} Skyline: „Tag abspielen“ lässt die Uhr nicht laufen`);
  await page.click('[data-role="sky-play"]');
  check(!(await skyRuns()), `${tag} Skyline: „Anhalten“ hält nicht an`);
  await page.click('[data-role="sky-now"]');
  await page.click('[data-role="new-app"]');
  check(await page.locator('[data-template="Fahrzeugverwaltung"]').count() === 0, `${tag} Fahrzeugverwaltung in der Vorlagengalerie`);
  const [fixturePicker] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="template-file"]')]);
  await fixturePicker.setFiles({name:'fahrzeuge.forgetemplate.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
    format:'forge.template',formatVersion:1,template:{name:'Fahrzeugverwaltung',createdAt:'2026-12-06T00:00:00.000Z'},definition:fahrzeugverwaltungTemplate(),
  }))});
  await page.waitForSelector('.tabs button:has-text("Fahrzeuge")');
  await page.click('[data-role="nexus-link"]');
  check(await appears(page, '.nexus .app-card:has-text("Fahrzeugverwaltung")'), `${tag} Nexus-Startseite fehlt`);
  check(await appears(page, '[data-role="onboarding"] [data-step="record"]:not(.done)'), `${tag} Einrichtungshilfe beim ersten Start fehlt`);
  check(await appears(page, '[data-role="health-summary"]'), `${tag} Systemzustand auf Nexus fehlt`);
  // Barrierefreiheit (Stufe S1b): mit der Tabulatortaste erreichbare Elemente zeigen einen sichtbaren Fokusrahmen
  const noFocusRing = [];
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    const f = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const st = getComputedStyle(el);
      const ring = (st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0) || st.boxShadow !== 'none';
      return ring ? null : el.outerHTML.replace(/\s+/g, ' ').slice(0, 120);
    });
    if (f) noFocusRing.push(f);
  }
  if (noFocusRing.length) console.error(`${tag} ohne Fokusrahmen: ${noFocusRing.join(' | ')}`);
  check(!noFocusRing.length, `${tag} Barrierefreiheit: Fokus mit der Tastatur nicht sichtbar`);
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  const openApp = () => page.click('[data-role="app-link"]:has-text("Fahrzeugverwaltung")');
  await openApp();
  check(await appears(page, 'text=Noch keine Fahrzeuge.'), `${tag} leere Liste nicht angezeigt`);

  // Pflichtfeld-Prüfung
  await page.click('.toolbar button:has-text("+ Neu")');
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
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'M-AB 1234');
  await page.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Dublette');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, 'dialog .field-error:has-text("bereits vergeben")'), `${tag} Eindeutigkeitsfehler fehlt`);
  await page.click('dialog button:has-text("Abbrechen")');

  // Zweiter Tab darf die Datenbank nicht öffnen
  const second = await ctx.newPage();
  await second.goto(url);
  await second.waitForSelector('body[data-ready="true"]');
  check(await appears(second, 'text=CUONG OS ist bereits geöffnet'), `${tag} zweiter Tab ohne Hinweis`);
  await second.close();

  // Neuladen: Daten bleiben erhalten
  await page.reload();
  await page.waitForSelector('body[data-ready="true"]');
  await openApp();
  await page.waitForSelector('.grid tbody tr');
  check((await page.textContent('.grid tbody tr'))?.includes('M-AB 1234'), `${tag} Datensatz nach Neuladen verloren`);

  // Löschen und über die Meldung rückgängig machen (Journal, app-service)
  await page.click('.grid tbody tr');
  await page.click('dialog button:has-text("In den Papierkorb")');
  await page.waitForSelector('text=Noch keine Fahrzeuge.');
  await page.click('.toast .toast-action:has-text("Rückgängig")');
  check(await appears(page, '.grid tbody tr:has-text("M-AB 1234")'), `${tag} Rückgängig nach Löschen wirkungslos`);

  // Papierkorb und Wiederherstellen
  await page.click('.grid tbody tr');
  await page.click('dialog button:has-text("In den Papierkorb")');
  await page.waitForSelector('text=Noch keine Fahrzeuge.');
  await page.click('.toolbar button:has-text("Papierkorb")');
  await page.click('.grid button:has-text("Wiederherstellen")');
  await page.waitForSelector('text=Der Papierkorb ist leer.');
  await page.click('.toolbar button:has-text("Papierkorb")');
  check((await page.textContent('.grid tbody tr'))?.includes('M-AB 1234'), `${tag} Wiederherstellen fehlgeschlagen`);

  // Backup erstellen (Download), Status „Backup: heute“ – im Bereich „Daten & Sicherung“
  const toSettings = () => page.click('[data-role="settings-link"]');
  const toData = async () => {
    await page.click('[data-role="app-link"]:has-text("Fahrzeugverwaltung")');
    await page.click('[data-role="mode-data"]');
  };
  await toSettings();
  const [backupDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Backup erstellen")')]);
  check(backupDl.suggestedFilename().endsWith('.forgebackup'), `${tag} Backup-Dateiname: ${backupDl.suggestedFilename()}`);
  const backupPath = await backupDl.path();
  check(await appears(page, '[data-role="backup-status"]:has-text("Backup: heute")'), `${tag} Backup-Status nicht aktualisiert`);

  // CSV-Export
  await toData();
  const [csvDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("CSV")')]);
  const csv = readFileSync(await csvDl.path(), 'utf8');
  check(csv.includes('M-AB 1234') && csv.includes('24.999,90'), `${tag} CSV-Inhalt: ${csv.slice(0, 120)}`);

  // Stufe E5/E6: JSON-Export, Markdown der markierten Einträge, Import mit Vorschau und Rückgängig
  await page.click('[data-role="export"]');
  const [jsonDl] = await Promise.all([page.waitForEvent('download'), page.click('dialog[data-role="export-dialog"] button[type="submit"]')]);
  const exported = JSON.parse(readFileSync(await jsonDl.path(), 'utf8'));
  const exRec = exported.tables?.[0]?.records?.find((r) => r.values?.kennzeichen === 'M-AB 1234');
  check(exported.format === 'forge.data' && exRec?.values?.kaufpreis === '24999.90', `${tag} JSON-Export ohne Eintrag oder Betrag nicht exakt`);
  await page.click('.grid tbody tr:has-text("M-AB 1234") [data-role="select-record"]');
  check(await appears(page, '.toolbar .count:has-text("1 markiert")'), `${tag} Markieren eines Eintrags wirkt nicht`);
  await page.click('[data-role="export"]');
  await page.check('dialog[data-role="export-dialog"] input[name="fmt"][value="markdown"]');
  await page.check('dialog[data-role="export-dialog"] input[name="layout"][value="sections"]');
  const [mdDl] = await Promise.all([page.waitForEvent('download'), page.click('dialog[data-role="export-dialog"] button[type="submit"]')]);
  const md = readFileSync(await mdDl.path(), 'utf8');
  check(mdDl.suggestedFilename() === 'm-ab-1234.md' && md.startsWith('# M-AB 1234') && md.includes('- **Hersteller:** Volkswagen'), `${tag} Markdown der markierten Einträge falsch`);
  await page.click('.grid tbody tr:has-text("M-AB 1234") [data-role="select-record"]');
  const IMPORT = JSON.stringify([{ kennzeichen: 'M-AB 1234', modell: 'Golf 8' }, { kennzeichen: 'HH-IM 1', hersteller: 'Ford', kraftstoff: 'elektro' }]);
  const [chooserImp] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="import"]')]);
  await chooserImp.setFiles({ name: 'flotte.json', mimeType: 'application/json', buffer: Buffer.from(IMPORT) });
  check(await appears(page, '[data-role="import-preview"] tr:has(td:text-is("Fahrzeuge")) td:nth-child(2):text-is("1")') && await appears(page, '[data-role="import-preview"] tr:has(td:text-is("Fahrzeuge")) td:nth-child(3):text-is("1")'), `${tag} Import-Vorschau zählt nicht 1 neu und 1 geändert`);
  await page.click('dialog[data-role="import-dialog"] button[type="submit"]');
  check(await appears(page, '.toast:has-text("Importiert: 1 neu, 1 geändert")'), `${tag} Import nicht ausgeführt`);
  check(await appears(page, '.grid tbody tr:has-text("HH-IM 1")'), `${tag} importierter Eintrag fehlt`);
  await page.click('.toast button:has-text("Rückgängig")');
  check(await page.locator('.grid tbody tr:has-text("HH-IM 1")').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), `${tag} Import nicht als Ganzes rückgängig`);

  // AI Handover (ADR-0062): Vorschau der Tabelle, Auftrag anpassen, als Vorlage speichern, wieder wählen, als .md speichern
  await page.click('[data-role="handover"]');
  const hd = 'dialog[data-role="handover-dialog"]';
  check(await appears(page, `${hd} [data-role="handover-stats"]:has-text("Token")`), `${tag} AI Handover zeigt keine Vorschau`);
  const hPreview = await page.inputValue(`${hd} [data-role="handover-preview"]`);
  check(hPreview.startsWith('# AI Handover:') && hPreview.includes('## Auftrag') && hPreview.includes('## Datenmodell') && hPreview.includes('M-AB 1234'), `${tag} AI Handover ohne Auftrag, Datenmodell oder Daten`);
  await page.fill(`${hd} [data-role="handover-name"]`, 'Flottencheck');
  await page.fill(`${hd} [data-role="handover-task"]`, 'Prüfe {{anzahl}} Einträge aus {{tabelle}}.');
  await page.fill(`${hd} [data-role="handover-answer"]`, 'Liste mit Kennzeichen und Hinweis.');
  check(await appears(page, `${hd} [data-role="handover-preview"]`) && await page.waitForFunction((s) => document.querySelector(s)?.value.includes('## Antwortformat'), `${hd} [data-role="handover-preview"]`, { timeout: 5000 }).then(() => true, () => false), `${tag} AI Handover übernimmt das Antwortformat nicht`);
  await page.click(`${hd} [data-role="handover-save"]`);
  check(await appears(page, '.toast:has-text("Vorlage „Flottencheck“ angelegt")'), `${tag} AI-Handover-Vorlage nicht gespeichert`);
  await page.click(`${hd} button:has-text("Schließen")`);
  await page.click('[data-role="handover"]');
  await page.selectOption(`${hd} [data-role="handover-template"]`, { label: 'Flottencheck' });
  check((await page.inputValue(`${hd} [data-role="handover-task"]`)) === 'Prüfe {{anzahl}} Einträge aus {{tabelle}}.', `${tag} gespeicherte AI-Handover-Vorlage lädt den Auftrag nicht`);
  check(await page.waitForFunction((s) => /Prüfe \d+ Einträge aus „Fahrzeuge“/.test(document.querySelector(s)?.value ?? ''), `${hd} [data-role="handover-preview"]`, { timeout: 5000 }).then(() => true, () => false), `${tag} AI Handover ersetzt die Platzhalter nicht`);
  const [hDl] = await Promise.all([page.waitForEvent('download'), page.click(`${hd} [data-role="handover-download"]`)]);
  check(/^handover-flottencheck-\d{4}-\d{2}-\d{2}\.md$/.test(hDl.suggestedFilename()) && readFileSync(await hDl.path(), 'utf8').includes('## Antwortformat'), `${tag} AI Handover nicht als .md gespeichert`);
  await page.click(`${hd} [data-role="handover-delete"]`);
  await page.click('dialog.sheet button.solid:has-text("Löschen")');
  check(await appears(page, '.toast:has-text("Vorlage „Flottencheck“ gelöscht")'), `${tag} AI-Handover-Vorlage nicht gelöscht`);
  // ADR-0069: Rückweg – Abschnitt „Änderungen zurückgeben“ (IDs in den Daten), Antwort prüfen, Auswahl übernehmen, rückgängig
  await page.click(`${hd} .handover-more summary`);
  await page.check(`${hd} input[data-section="changes"]`);
  const withIds = await page.waitForFunction((s) => { const v = document.querySelector(s)?.value ?? ''; return v.includes('## Änderungen zurückgeben') ? v : null; }, `${hd} [data-role="handover-preview"]`, { timeout: 5000 }).then((h) => h.jsonValue(), () => '');
  const golfId = /\| ([0-9a-f-]{36}) \| M-AB 1234 \|/.exec(withIds)?.[1];
  check(!!golfId, `${tag} AI Handover: Rückweg ohne IDs in den Daten`);
  await page.click(`${hd} [data-role="handover-reply"]`);
  const rd = 'dialog[data-role="handover-reply-dialog"]';
  const replyText = 'Vorschläge:\n```json\n' + JSON.stringify({ cuong: 'aenderungen', aenderungen: [{ aktion: 'aendern', tabelle: 'Fahrzeuge', id: golfId, werte: { Modell: 'Golf 9' }, begruendung: 'Modellwechsel' }, { aktion: 'anlegen', tabelle: 'Autos', werte: { Kennzeichen: 'X' } }] }) + '\n```';
  await page.fill(`${rd} [data-role="handover-reply-text"]`, replyText);
  await page.click(`${rd} [data-role="handover-reply-check"]`);
  check(await appears(page, `${rd} [data-role="handover-reply-result"]:has-text("1 von 2 Änderungen passen zur App.")`) && await appears(page, `${rd} .proposal.s-failed:has-text("Tabelle „Autos“ gibt es in dieser App nicht")`), `${tag} AI Handover: Antwort nicht geprüft`);
  await page.click(`${rd} [data-role="handover-reply-apply"]`);
  check(await appears(page, '.toast:has-text("1 Änderung übernommen")'), `${tag} AI Handover: Antwort nicht übernommen`);
  await page.click(`${hd} button:has-text("Schließen")`);
  check(await appears(page, '.grid tbody tr:has-text("M-AB 1234"):has-text("Golf 9")'), `${tag} AI Handover: Änderung nicht in der Tabelle`);
  await page.click('.toast:has-text("1 Änderung übernommen") button:has-text("Rückgängig")');
  check(await page.locator('.grid tbody tr:has-text("M-AB 1234"):has-text("Golf 9")').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), `${tag} AI Handover: Übernahme nicht rückgängig`);

  // Stufe E7: CSV-Export mit ID-Spalte über den Dialog, CSV-Import (Werte wie angezeigt) mit Vorschau und Rückgängig
  await page.click('[data-role="export"]');
  await page.check('dialog[data-role="export-dialog"] input[name="fmt"][value="csv"]');
  await page.check('dialog[data-role="export-dialog"] input[name="scope"][value="table"]');
  const [csvDl2] = await Promise.all([page.waitForEvent('download'), page.click('dialog[data-role="export-dialog"] button[type="submit"]')]);
  const csv2 = readFileSync(await csvDl2.path(), 'utf8').replace(/^\uFEFF/, '');
  check(csv2.startsWith('ID;Kennzeichen;') && csv2.includes('M-AB 1234'), `${tag} CSV-Export mit ID-Spalte fehlt`);
  // ADR-0095: SharePoint-Paket – Listen und Unterschiede vorab, ZIP mit Schema, CSV und Skript
  await page.click('[data-role="export"]');
  await page.check('dialog[data-role="export-dialog"] input[name="fmt"][value="sharepoint"]');
  check(await appears(page, 'dialog[data-role="export-dialog"] [data-role="sharepoint-export"] .sharepoint-plan:has-text("Fahrzeuge")'), `${tag} SharePoint: Listen in der Vorschau fehlen`);
  check(await appears(page, 'dialog[data-role="export-dialog"] .sharepoint-losses li:has-text("Kaufpreis")'), `${tag} SharePoint: Unterschied beim Betrag nicht genannt`);
  check(await page.locator('dialog[data-role="export-dialog"] input[name="scope"]').first().isHidden(), `${tag} SharePoint: Umfang nicht ausgeblendet`);
  const [spDl] = await Promise.all([page.waitForEvent('download'), page.click('dialog[data-role="export-dialog"] button[type="submit"]')]);
  const spZip = readFileSync(await spDl.path());
  check(/-sharepoint-\d{4}-\d{2}-\d{2}\.zip$/.test(spDl.suggestedFilename()) && spZip.subarray(0, 2).toString() === 'PK' && ['schema.json', 'Import-CuongOs.ps1', 'README.md', 'data/T_'].every((n) => spZip.includes(Buffer.from(n))), `${tag} SharePoint-Paket unvollständig`);
  check(await appears(page, '.toast:has-text("Listen")'), `${tag} SharePoint: Meldung nach dem Export fehlt`);
  const CSVIN = 'Kennzeichen;Hersteller;Kaufpreis;Unbekannt\r\nHH-CS 1;Ford;1.234,56 €;x\r\n';
  const [chooserCsv] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="import"]')]);
  await chooserCsv.setFiles({ name: 'flotte.csv', mimeType: 'text/csv', buffer: Buffer.from(CSVIN) });
  check(await appears(page, '[data-role="import-preview"] tr:has(td:text-is("Fahrzeuge")) td:nth-child(2):text-is("1")'), `${tag} CSV-Vorschau zählt den neuen Eintrag nicht`);
  check(await appears(page, '[data-role="import-preview"] :text("„Unbekannt“")'), `${tag} ignorierte CSV-Spalte nicht gemeldet`);
  await page.click('dialog[data-role="import-dialog"] button[type="submit"]');
  check(await appears(page, '.grid tbody tr:has-text("HH-CS 1"):has-text("1.234,56")'), `${tag} CSV-Import fehlt oder Betrag falsch`);
  await page.click('.toast button:has-text("Rückgängig")');
  check(await page.locator('.grid tbody tr:has-text("HH-CS 1")').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), `${tag} CSV-Import nicht rückgängig`);

  // Stufe S1: Listen über 500 Einträge – erste Seite, „Weitere laden“, danach alles sichtbar; Import rückgängig
  const MANY = JSON.stringify(Array.from({ length: 520 }, (_, i) => ({ kennzeichen: `HH-LM ${i + 1}`, hersteller: 'Ford' })));
  const [chooserMany] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="import"]')]);
  await chooserMany.setFiles({ name: 'viele.json', mimeType: 'application/json', buffer: Buffer.from(MANY) });
  await page.click('dialog[data-role="import-dialog"] button[type="submit"]');
  check(await appears(page, '.toolbar .count:has-text("500 von")'), `${tag} erste Seite zeigt nicht „500 von …“`);
  await page.locator('[data-role="load-more"]').scrollIntoViewIfNeeded(); // sichtbar werden genügt – lädt von selbst nach
  check(await page.locator('[data-role="load-more"]').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), `${tag} Weitere laden lädt beim Scrollen nicht nach`);
  check(!(await page.textContent('.toolbar .count'))?.includes(' von ') && await page.locator('.grid tbody tr').count() > 520, `${tag} nach dem Nachladen fehlen Einträge`);
  await page.click('.toast button:has-text("Rückgängig")');
  check(await page.locator('.grid tbody tr:has-text("HH-LM 1")').first().waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false), `${tag} Massenimport nicht rückgängig`);

  // Stufe M1: Mehrfachbearbeitung – Feld setzen mit Vorschau und Rückgängig, Papierkorb, im Papierkorb gemeinsam wiederherstellen
  const row1 = '.grid tbody tr:has-text("M-AB 1234")';
  check(await page.locator('[data-role="bulk-edit"]').isHidden(), `${tag} Mehrfachbearbeitung ohne Markierung sichtbar`);
  await page.click(`${row1} [data-role="select-record"]`);
  await page.click('[data-role="bulk-edit"]');
  await page.selectOption('[data-role="bulk-field"]', { label: 'Modell' });
  await page.fill('dialog[data-role="bulk-dialog"] .bulk-value input', 'Sammelwert');
  check(await appears(page, '[data-role="bulk-preview"]:has-text("1 Eintrag wird geändert")'), `${tag} Vorschau der Mehrfachbearbeitung fehlt`);
  await page.click('dialog[data-role="bulk-dialog"] button[type="submit"]');
  check(await appears(page, `${row1}:has-text("Sammelwert")`), `${tag} Mehrfachbearbeitung setzt das Feld nicht`);
  await page.click('.toast button:has-text("Rückgängig")');
  check(await page.locator(`${row1}:has-text("Sammelwert")`).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), `${tag} Mehrfachbearbeitung nicht rückgängig`);
  await page.click(`${row1} [data-role="select-record"]`);
  await page.click('[data-role="bulk-edit"]');
  await page.check('dialog[data-role="bulk-dialog"] input[name="bulk-op"][value="trash"]');
  check(await appears(page, '[data-role="bulk-preview"]:has-text("1 Eintrag wird in den Papierkorb")'), `${tag} Vorschau Papierkorb fehlt`);
  await page.click('dialog[data-role="bulk-dialog"] button[type="submit"]');
  check(await page.locator(row1).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), `${tag} Mehrfachbearbeitung legt nicht in den Papierkorb`);
  await page.click('.toolbar button:has-text("Papierkorb")');
  await page.fill('.toolbar input.search', 'M-AB'); // der Papierkorb enthält u. a. die 520 Einträge des zurückgenommenen Massenimports
  await page.waitForSelector('.grid tbody tr:has-text("M-AB 1234")');
  await page.click(`${row1} [data-role="select-record"]`);
  check(await appears(page, '[data-role="bulk-edit"]:has-text("Wiederherstellen (1)")'), `${tag} Wiederherstellen im Papierkorb nicht angeboten`);
  await page.click('[data-role="bulk-edit"]');
  check(await appears(page, '[data-role="bulk-preview"]:has-text("1 Eintrag wird wiederhergestellt")'), `${tag} Vorschau Wiederherstellen fehlt`);
  await page.click('dialog[data-role="bulk-dialog"] button[type="submit"]');
  check(await appears(page, '.toast:has-text("1 Eintrag wiederhergestellt")'), `${tag} gemeinsames Wiederherstellen fehlgeschlagen`);
  await page.fill('.toolbar input.search', '');
  await page.click('.toolbar button:has-text("Papierkorb")');
  check(await appears(page, row1), `${tag} wiederhergestellter Eintrag fehlt in der Liste`);

  // Stufe R1: REST-Verbindung – Freigaben (Standard localhost), nicht freigegebene Adresse abgelehnt, Testen, Vorschau, Übernahme, Rückgängig
  await page.click('[data-role="integrations-link"]');
  check(await appears(page, '[data-role="network-allow"] li[data-origin="http://127.0.0.1:*"] .tag:has-text("aktiv")'), `${tag} Standard-Freigabe localhost nicht aktiv`);
  await page.click('[data-role="connection-add"]');
  const cd = 'dialog[data-role="connection-dialog"]';
  await page.fill(`${cd} input[aria-label="Name"]`, 'Flotte (REST)');
  await page.fill(`${cd} input[aria-label="Adresse"]`, 'https://example.org/flotte');
  await page.selectOption(`${cd} select[aria-label="Zieltabelle"]`, { label: 'Fahrzeugverwaltung · Fahrzeuge' });
  await page.click(`${cd} button[type="submit"]`);
  check(await appears(page, '.toast:has-text("nicht freigegeben")'), `${tag} nicht freigegebene Adresse nicht abgelehnt`);
  await page.fill(`${cd} input[aria-label="Adresse"]`, API_URL);
  await page.fill(`${cd} input[aria-label="Pfad zur Liste"]`, 'items');
  await page.fill(`${cd} textarea[aria-label="Feldzuordnung"]`, 'Kennzeichen = plate\nHersteller = make\nKaufpreis = price');
  await page.click(`${cd} [data-role="connection-probe"]`);
  check(await appears(page, `${cd} [data-role="probe-result"]:has-text("2 Elemente")`), `${tag} Testen der Verbindung zeigt die Antwort nicht`);
  await page.click(`${cd} button[type="submit"]`);
  await page.click('[data-role="connection-run"]');
  check(await appears(page, '[data-role="connection-preview"] tr:has(td:text-is("Fahrzeuge")) td:nth-child(2):text-is("2")'), `${tag} Vorschau der Verbindung zählt nicht 2 neu`);
  await page.click('dialog[data-role="connection-run-dialog"] button[type="submit"]');
  check(await appears(page, '.toast:has-text("Übernommen: 2 neu")'), `${tag} Übernahme aus der Verbindung fehlgeschlagen`);
  await page.click('.toast button:has-text("Rückgängig")');
  check(await appears(page, '.toast:has-text("Rückgängig gemacht")'), `${tag} Übernahme aus der Verbindung nicht rückgängig`);

  // Stufe R2: eigene REST-API über das Relay – ohne Verbindung 503; nach Einschalten und Freigabe lesen, anlegen, löschen
  check((await relayCall('/api')).status === 503, `${tag} Relay meldet geschlossenes CUONG OS nicht`);
  const rp = '[data-role="rest-api"]';
  await page.fill(`${rp} input[aria-label="Adresse des Relays"]`, RELAY_URL);
  await page.fill(`${rp} input[aria-label="Zugangsschlüssel"]`, RELAY_TOKEN);
  await page.check(`${rp} input[aria-label="REST-API eingeschaltet"]`);
  await page.selectOption(`${rp} select[aria-label="API-Zugriff auf Fahrzeugverwaltung · Fahrzeuge"]`, 'write');
  await page.click(`${rp} [data-role="rest-api-save"]`);
  check(await appears(page, `${rp} [data-role="relay-status"]:has-text("Verbunden")`), `${tag} CUONG OS verbindet sich nicht mit dem Relay`);
  // ADR-0077: Statusseite des Relays im Browser – ohne Schlüssel, Verbindung sichtbar, Schlüsseltest falsch/richtig, Skript trotz strenger CSP
  const sp = await ctx.newPage();
  const spErrors = [];
  sp.on('console', (m) => m.type() === 'error' && !/status of 401/.test(m.text()) && spErrors.push(m.text())); // 401 beim falschen Schlüssel ist gewollt
  sp.on('pageerror', (e) => spErrors.push(String(e)));
  await sp.goto(`${RELAY_URL}/`);
  check(await appears(sp, '#relay:text-is("läuft")') && await appears(sp, '#forge:text-is("verbunden")'), `${tag} Relay-Statusseite zeigt die Verbindung nicht`);
  await sp.fill('#key', 'falscher-schluessel-123456');
  await sp.click('#test button');
  check(await appears(sp, '#result:has-text("Schlüssel stimmt nicht")'), `${tag} Relay-Statusseite erkennt falschen Schlüssel nicht`);
  await sp.fill('#key', RELAY_TOKEN);
  await sp.click('#test button');
  check(await appears(sp, '#result:has-text("Schlüssel stimmt.")') && await appears(sp, '#result:has-text("Fahrzeuge (/api/fahrzeuge)")') && !spErrors.length, `${tag} Relay-Statusseite: Schlüsseltest oder Skript fehlerhaft`);
  if (spErrors.length) console.error(`${tag} Relay-Statusseite: ${spErrors.join(' | ')}`);
  await sp.close();
  const apiList = await relayCall('/api/fahrzeuge?search=1234');
  const apiListJson = await apiList.json();
  check(apiList.status === 200 && apiListJson.records?.some((r) => r.values?.kennzeichen === 'M-AB 1234'), `${tag} REST-API liefert die Einträge nicht`);
  const apiCreate = await relayCall('/api/fahrzeuge', { method: 'POST', body: JSON.stringify({ kennzeichen: 'HH-AP 1', hersteller: 'Relay', kaufpreis: '12.50' }) });
  const created = await apiCreate.json();
  check(apiCreate.status === 201 && created.values?.kaufpreis === '12.50', `${tag} REST-API legt keinen Eintrag an`);
  check((await relayCall('/api/halter')).status === 403, `${tag} REST-API erlaubt nicht freigegebene Tabelle`);
  check((await relayCall(`/api/fahrzeuge/${created.id}`, { method: 'DELETE' })).status === 200, `${tag} REST-API löscht nicht`);
  // ADR-0060: Agenten-API – OpenAPI-Beschreibung; Tabelle mit „Ändern als Vorschlag“: 202, Vorschlag in CUONG OS, Freigabe, Status für den Agenten
  await page.selectOption(`${rp} select[aria-label="API-Zugriff auf Fahrzeugverwaltung · Halter"]`, 'propose');
  await page.click(`${rp} [data-role="rest-api-save"]`);
  check(await appears(page, `${rp} [data-role="relay-status"]:has-text("Verbunden")`), `${tag} Relay nach Änderung der Freigaben nicht verbunden`);
  const oas = await (await relayCall('/api/openapi.json')).json();
  check(oas.openapi === '3.1.0' && !!oas.paths?.['/api/halter']?.post && !oas.paths?.['/api/halter/{id}']?.patch === false, `${tag} OpenAPI-Beschreibung der Agenten-API fehlt oder ist falsch`);
  const prop = await relayCall('/api/halter', { method: 'POST', headers: { 'x-agent': 'e2e-agent', 'x-reason': encodeURIComponent('Neuer Halter laut Kaufvertrag') }, body: JSON.stringify({ name: 'Agentin Ada' }) });
  const propJson = await prop.json();
  check(prop.status === 202 && propJson.proposal?.status === 'pending', `${tag} Agenten-Vorschlag nicht mit 202 angenommen`);
  check(await appears(page, '.toast:has-text("e2e-agent schlägt eine Änderung in „Halter“ vor")'), `${tag} Hinweis auf neuen Agenten-Vorschlag fehlt`);
  await page.click('[data-role="integrations-link"]');
  const card = `[data-role="agent-proposals"] article[data-proposal-id="${propJson.proposal?.id}"]`;
  check(await appears(page, `${card}:has-text("Neuer Halter laut Kaufvertrag"):has-text("Agentin Ada")`), `${tag} Agenten-Vorschlag fehlt im Posteingang`);
  await page.click(`${card} [data-role="proposal-approve"]`);
  check(await appears(page, '.toast:has-text("Vorschlag ausgeführt")'), `${tag} Agenten-Vorschlag nicht ausgeführt`);
  const status = await (await relayCall(`/api/_proposals/${propJson.proposal?.id}`, { headers: { 'x-agent': 'e2e-agent' } })).json();
  check(status.status === 'approved' && !!status.resultId, `${tag} Agent sieht den Status seines Vorschlags nicht`);
  await page.click('.toast button:has-text("Rückgängig")');
  check(await appears(page, '.toast:has-text("Rückgängig gemacht")'), `${tag} freigegebener Agenten-Vorschlag nicht rückgängig`);
  // ADR-0079: MCP über das echte Relay – Werkzeuge, Lesen, Vorschlag auch bei Schreibfreigabe, App-Entwurf prüfen
  const mcp = async (method, params, id = 1) => (await (await relayCall('/mcp', { method: 'POST', headers: { 'x-agent': 'e2e-mcp' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }) })).json());
  const mcpTool = async (name, args) => {
    const r = (await mcp('tools/call', { name, arguments: args })).result;
    return { isError: r?.isError, text: r?.content?.[0]?.text ?? '' };
  };
  check((await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } })).result?.serverInfo?.name === 'cuong-os', `${tag} MCP initialize fehlerhaft`);
  check((await mcp('tools/list')).result?.tools?.length === 12, `${tag} MCP liefert die Werkzeuge nicht`);
  const mcpTables = await mcpTool('tabellen_auflisten', {});
  check(!mcpTables.isError && mcpTables.text.includes('"tabelle":"fahrzeuge"') && mcpTables.text.includes('"recht":"Vorschläge"'), `${tag} MCP listet die freigegebenen Tabellen nicht`);
  const mcpList = await mcpTool('eintraege_auflisten', { tabelle: 'fahrzeuge', suche: '1234' });
  check(mcpList.text.includes('M-AB 1234'), `${tag} MCP liefert die Einträge nicht`);
  const mcpProp = await mcpTool('aenderung_vorschlagen', { aktion: 'anlegen', tabelle: 'fahrzeuge', werte: { kennzeichen: 'HH-MC 1', hersteller: 'MCP' }, begruendung: 'Test über MCP' });
  const mcpPropId = mcpProp.isError ? '' : JSON.parse(mcpProp.text).vorschlag;
  check(!!mcpPropId, `${tag} MCP-Vorschlag bei Schreibfreigabe nicht als Vorschlag angelegt: ${mcpProp.text}`);
  check((await mcpTool('eintrag_lesen', { tabelle: 'halter_gibt_es_nicht', id: 'x' })).isError === true, `${tag} MCP meldet Fehler nicht als isError`);
  check((await mcpTool('app_entwurf_anleitung', {})).text.includes('```json'), `${tag} MCP-Anleitung für App-Entwürfe fehlt`);
  const mcpCheck = await mcpTool('app_entwurf_pruefen', { entwurf: { name: 'Lesezeichen', tables: [{ name: 'Lesezeichen', fields: [{ label: 'Titel', type: 'text' }, { label: 'Ampel', type: 'ampel' }] }] } });
  check(!mcpCheck.isError && JSON.parse(mcpCheck.text).gueltig === false && mcpCheck.text.includes('ampel'), `${tag} MCP-Prüfung des App-Entwurfs fehlerhaft: ${mcpCheck.text}`);
  await page.click('[data-role="integrations-link"]');
  const mcpCard = `[data-role="agent-proposals"] article[data-proposal-id="${mcpPropId}"]`;
  check(await appears(page, `${mcpCard}:has-text("Test über MCP")`), `${tag} MCP-Vorschlag fehlt im Posteingang`);
  await page.click(`${mcpCard} [data-role="proposal-reject"]`);
  check(await appears(page, '.toast:has-text("Vorschlag abgelehnt")'), `${tag} MCP-Vorschlag lässt sich nicht ablehnen`);
  // ADR-0080: Ressourcen, Prompts, neue App als Vorschlag – erst nach Einschalten erlaubt, angelegt erst nach Freigabe
  const mcpRes = (await mcp('resources/read', { uri: 'cuong-os://tabelle/fahrzeuge' })).result?.contents?.[0]?.text ?? '';
  check(mcpRes.includes('kennzeichen'), `${tag} MCP-Ressource der Tabelle fehlt`);
  const mcpPrompt = (await mcp('prompts/get', { name: 'app_entwerfen', arguments: { beschreibung: 'Notizen' } })).result?.messages?.[0]?.content?.text ?? '';
  check(mcpPrompt.includes('app_entwurf_vorschlagen') && mcpPrompt.includes('```json'), `${tag} MCP-Prompt „app_entwerfen“ fehlt`);
  const appDraft = { name: 'MCP Notizen', tables: [{ name: 'Notizen', fields: [{ label: 'Titel', type: 'text' }, { label: 'Erledigt', type: 'boolean' }] }] };
  const appOff = await mcpTool('app_entwurf_vorschlagen', { entwurf: appDraft, begruendung: 'Notizen aus dem Chat' });
  check(appOff.isError && appOff.text.includes('proposal.app_drafts_off'), `${tag} MCP-App-Vorschlag ohne Erlaubnis nicht abgelehnt: ${appOff.text}`);
  await page.check(`${rp} input[aria-label="KI darf neue Apps vorschlagen"]`);
  await page.click(`${rp} [data-role="rest-api-save"]`);
  check(await appears(page, `${rp} [data-role="relay-status"]:has-text("Verbunden")`), `${tag} Relay nach Erlauben von App-Vorschlägen nicht verbunden`);
  const appProp = await mcpTool('app_entwurf_vorschlagen', { entwurf: appDraft, begruendung: 'Notizen aus dem Chat' });
  const appPropId = appProp.isError ? '' : JSON.parse(appProp.text).vorschlag;
  check(!!appPropId, `${tag} MCP-App-Vorschlag nicht angelegt: ${appProp.text}`);
  check(await appears(page, '.toast:has-text("e2e-mcp schlägt die neue App „MCP Notizen“ vor")'), `${tag} Hinweis auf vorgeschlagene App fehlt`);
  await page.click('[data-role="integrations-link"]');
  const appCard = `[data-role="agent-proposals"] article[data-proposal-id="${appPropId}"]`;
  check(await appears(page, `${appCard}:has-text("möchte die App „MCP Notizen“ anlegen"):has-text("Erledigt")`), `${tag} App-Vorschlag fehlt im Posteingang oder zeigt den Inhalt nicht`);
  await page.click(`${appCard} [data-role="proposal-approve"]`);
  check(await appears(page, '.toast:has-text("App „MCP Notizen“ angelegt")'), `${tag} vorgeschlagene App nicht angelegt`);
  const appStatus = await mcpTool('vorschlaege_status', { id: appPropId });
  check(appStatus.text.includes('"status":"approved"'), `${tag} Agent sieht die Freigabe der App nicht`);
  // ADR-0081: Ergänzung einer bestehenden App – nur mit freigegebener Tabelle, veröffentlicht erst nach Freigabe
  check((await mcpTool('app_struktur_lesen', { app: 'MCP Notizen' })).isError === true, `${tag} App-Struktur ohne freigegebene Tabelle lesbar`);
  await page.click('[data-role="integrations-link"]');
  await page.selectOption(`${rp} select[aria-label="API-Zugriff auf MCP Notizen · Notizen"]`, 'read');
  await page.click(`${rp} [data-role="rest-api-save"]`);
  check(await appears(page, `${rp} [data-role="relay-status"]:has-text("Verbunden")`), `${tag} Relay nach Freigabe der neuen App nicht verbunden`);
  const struct = await mcpTool('app_struktur_lesen', { app: 'MCP Notizen' });
  check(!struct.isError && struct.text.includes('Erledigt'), `${tag} MCP liefert die Struktur der App nicht: ${struct.text}`);
  const extDraft = { name: 'MCP Notizen', tables: [{ name: 'Notizen', fields: [{ label: 'Priorität', type: 'single_select', choices: ['hoch', 'niedrig'] }] }] };
  const extCheck = await mcpTool('app_entwurf_pruefen', { app: 'MCP Notizen', entwurf: extDraft });
  check(!extCheck.isError && JSON.parse(extCheck.text).gueltig === true && !extCheck.text.includes('Erledigt'), `${tag} Prüfung der Ergänzung fehlerhaft: ${extCheck.text}`);
  const extProp = await mcpTool('app_ergaenzung_vorschlagen', { app: 'MCP Notizen', entwurf: extDraft, begruendung: 'Priorität fehlt' });
  const extPropId = extProp.isError ? '' : JSON.parse(extProp.text).vorschlag;
  check(!!extPropId, `${tag} MCP-Ergänzung nicht vorgeschlagen: ${extProp.text}`);
  check(await appears(page, '.toast:has-text("e2e-mcp schlägt eine Ergänzung der App „MCP Notizen“ vor")'), `${tag} Hinweis auf vorgeschlagene Ergänzung fehlt`);
  await page.click('[data-role="integrations-link"]');
  const extCard = `[data-role="agent-proposals"] article[data-proposal-id="${extPropId}"]`;
  check(await appears(page, `${extCard}:has-text("möchte die App „MCP Notizen“ ergänzen"):has-text("Priorität")`), `${tag} Ergänzung fehlt im Posteingang oder zeigt den Inhalt nicht`);
  await page.click(`${extCard} [data-role="proposal-approve"]`);
  check(await appears(page, '.toast:has-text("App „MCP Notizen“ ergänzt")'), `${tag} vorgeschlagene Ergänzung nicht veröffentlicht`);
  check((await mcpTool('tabelle_beschreiben', { tabelle: 'Notizen' })).text.includes('Priorität'), `${tag} ergänztes Feld fehlt nach der Freigabe`);
  await page.uncheck(`${rp} input[aria-label="REST-API eingeschaltet"]`);
  await page.click(`${rp} [data-role="rest-api-save"]`);
  check(await appears(page, `${rp} [data-role="relay-status"]:has-text("Aus")`), `${tag} REST-API lässt sich nicht ausschalten`);
  // ADR-0076: Lokale KI – nicht erreichbarer Server mit Hinweis, Modelle abfragen, einschalten; im AI Handover senden, Antwort im Rückweg geprüft
  const lp = '[data-role="local-ai"]';
  await page.fill(`${lp} input[aria-label="Adresse der lokalen KI"]`, 'http://127.0.0.1:9');
  await page.click(`${lp} [data-role="local-ai-test"]`);
  check(await appears(page, `${lp} [data-role="local-ai-status"]:has-text("Enable CORS")`), `${tag} Lokale KI: fehlender Server ohne Hinweis`);
  await page.fill(`${lp} input[aria-label="Adresse der lokalen KI"]`, `${LMSTUDIO_URL}/v1`);
  await page.click(`${lp} [data-role="local-ai-test"]`);
  check(await appears(page, `${lp} [data-role="local-ai-status"]:has-text("Modelle: qwen2.5-7b-instruct")`) && !(await page.textContent(`${lp} [data-role="local-ai-status"]`)).includes('embed'), `${tag} Lokale KI: Modelle nicht abgefragt`);
  await page.check(`${lp} input[aria-label="Lokale KI eingeschaltet"]`);
  await page.click(`${lp} [data-role="local-ai-save"]`);
  check(await appears(page, '.toast:has-text("Lokale KI gespeichert")') && (await page.inputValue(`${lp} input[aria-label="Adresse der lokalen KI"]`)) === LMSTUDIO_URL, `${tag} Lokale KI: Einstellungen nicht gespeichert`);
  await page.click('[data-role="app-link"]:has-text("Fahrzeugverwaltung")');
  await page.waitForSelector('.grid tbody tr:has-text("M-AB 1234")');
  await page.click('[data-role="handover"]');
  await page.click(`${hd} .handover-more summary`);
  await page.check(`${hd} input[data-section="changes"]`);
  await page.waitForFunction((s) => (document.querySelector(s)?.value ?? '').includes('## Änderungen zurückgeben'), `${hd} [data-role="handover-preview"]`, { timeout: 5000 });
  await page.click(`${hd} [data-role="handover-ai-send"]`);
  check(await appears(page, `${rd} [data-role="handover-reply-result"]:has-text("1 von 1 Änderungen passen zur App.")`) && await appears(page, `${rd}:has-text("Antwort der lokalen KI (qwen2.5-7b-instruct)")`), `${tag} Lokale KI: Antwort nicht im Rückweg geprüft`);
  const aiReq = aiCalls.at(-1);
  check(aiReq?.model === 'qwen2.5-7b-instruct' && aiReq.stream === false && aiReq.messages?.[1]?.content.startsWith('# AI Handover:') && !(await page.inputValue(`${rd} [data-role="handover-reply-text"]`)).includes('<think>'), `${tag} Lokale KI: Anfrage oder Antwort falsch`);
  await page.click(`${rd} button:has-text("Schließen")`);
  await page.click(`${hd} button:has-text("Schließen")`);
  check(!(await page.$('.grid tbody tr:has-text("HH-RE 1")')), `${tag} rückgängig gemachte Übernahme noch sichtbar`);

  // ADR-0106: Apple Kalender und Erinnerungen – echte Brücke mit Speicher im Arbeitsspeicher: verbinden, Vorschau, beide Richtungen, Konflikt, Bestätigung bei vielen Löschungen
  const appleStore = new MemoryStore();
  const appleDay = (n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const zahnarzt = appleStore.put('event', 'cal-privat', { title: 'Zahnarzt', location: 'Markt 1', allDay: true, start: appleDay(1), end: appleDay(1) });
  appleStore.put('reminder', 'rem-allgemein', { title: 'Reifen wechseln', allDay: true, start: appleDay(0), priority: 5 });
  const APPLE_TOKEN = 'e2e-apple-schluessel-0123456789';
  const apple = createAppleBridge({ token: APPLE_TOKEN, store: appleStore }).listen(0, '127.0.0.1');
  await new Promise((r) => apple.once('listening', r));
  appleUrl = `http://127.0.0.1:${apple.address().port}`;
  const ap = '[data-role="apple"]';
  await page.click('[data-role="integrations-link"]');
  await page.fill(`${ap} input[aria-label="Adresse des Apple-Hilfsprogramms"]`, 'http://127.0.0.1:9');
  await page.fill(`${ap} input[aria-label="Schlüssel des Apple-Hilfsprogramms"]`, APPLE_TOKEN);
  await page.click(`${ap} [data-role="apple-save"]`);
  check(await appears(page, '.toast:has-text("Läuft das Hilfsprogramm auf dem Mac")'), `${tag} Apple: fehlendes Hilfsprogramm ohne Hinweis`);
  await page.fill(`${ap} input[aria-label="Adresse des Apple-Hilfsprogramms"]`, appleUrl);
  await page.click(`${ap} [data-role="apple-save"]`);
  check(await appears(page, `${ap} li[data-list="Privat"]`) && await appears(page, `${ap} li[data-list="Feiertage"]:has-text("nur lesbar")`), `${tag} Apple: Kalender und Listen nicht angezeigt`);
  check(!(await page.content()).includes(APPLE_TOKEN), `${tag} Apple: Schlüssel steht in der Seite`);
  await page.click(`${ap} li[data-list="Privat"] button:has-text("Verbinden")`);
  await page.waitForSelector(`${ap} li[data-list="Privat"] button:has-text("Trennen")`);
  await page.click(`${ap} li[data-list="Erinnerungen"] button:has-text("Verbinden")`);
  await page.waitForSelector(`${ap} li[data-list="Erinnerungen"] button:has-text("Trennen")`);
  check(await appears(page, '[data-role="app-link"]:has-text("Kalender & Erinnerungen")'), `${tag} Apple: App fehlt in der Seitenleiste`);
  await page.click(`${ap} [data-role="apple-preview"]`);
  check(await appears(page, `${ap} [data-role="apple-report"]:has-text("noch nichts geändert"):has-text("hier: 1 neu")`), `${tag} Apple: Vorschau fehlt`);
  await page.click(`${ap} [data-role="apple-now"]`);
  check(await appears(page, `${ap} [data-role="apple-report"]:has-text("Letzter Abgleich")`), `${tag} Apple: Abgleich ohne Ergebnis`);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${tag} Apple: Seite scrollt seitlich`);
  await page.click('[data-role="calendar-link"]');
  await page.waitForSelector('[data-role="calendar-page"] .cal-day.today');
  if (!(await page.$(`.cal-day[data-day="${appleDay(1)}"]`))) await page.click('[data-role="calendar-next"]');
  await page.click(`.cal-day[data-day="${appleDay(1)}"] [data-role="calendar-day"]`);
  check(await appears(page, `[data-role="calendar-day-panel"][data-day="${appleDay(1)}"] [data-role="calendar-item"]:has-text("Zahnarzt")`) && !(await page.textContent('[data-role="calendar-day-panel"]')).includes('00:00'), `${tag} Apple: ganztägiger Termin fehlt im Kalender oder zeigt eine Uhrzeit`);
  await page.click('[data-role="tasks-link"]');
  check(await appears(page, 'main :text("Reifen wechseln")'), `${tag} Apple: Erinnerung fehlt in den Aufgaben`);
  await page.click('[data-role="app-link"]:has-text("Kalender & Erinnerungen")');
  await page.click('.view-tabs button:has-text("Alle Termine"), button:has-text("Alle Termine")');
  await page.click('.grid tbody tr:has-text("Zahnarzt")');
  await page.waitForSelector('dialog[open] form, .form form, form.form');
  await page.fill('dialog[open] input[aria-label="Titel"], dialog[open] .field:has-text("Titel") input', 'Zahnarzt verschoben');
  await page.click('dialog[open] button.primary:has-text("Speichern")');
  await page.waitForSelector('.grid tbody tr:has-text("Zahnarzt verschoben")');
  appleStore.put('event', 'cal-privat', { title: 'Vom iPhone', allDay: true, start: appleDay(2), end: appleDay(2) });
  appleStore.put('event', 'cal-privat', { location: 'Markt 2' }, zahnarzt.id);
  await page.click('[data-role="integrations-link"]');
  await page.click(`${ap} [data-role="apple-now"]`);
  check(await appears(page, '.toast:has-text("Abgeglichen: 3 Änderungen")') && appleStore.get(zahnarzt.id).title === 'Zahnarzt verschoben' && appleStore.get(zahnarzt.id).location === 'Markt 2', `${tag} Apple: Änderungen beider Seiten nicht zusammengeführt`);
  for (let i = 0; i < 11; i++) appleStore.put('event', 'cal-privat', { title: `Serie ${i}`, allDay: true, start: appleDay(3), end: appleDay(3) }, `viele-${i}`);
  await page.click(`${ap} [data-role="apple-now"]`);
  await appears(page, '.toast:has-text("Abgeglichen: 11 Änderungen")');
  for (let i = 0; i < 11; i++) appleStore.remove(`viele-${i}`);
  await page.click(`${ap} [data-role="apple-now"]`);
  check(await appears(page, `${ap} [data-role="apple-confirm"]:has-text("11 hier")`), `${tag} Apple: viele Löschungen ohne Rückfrage`);
  await page.click(`${ap} [data-role="apple-confirm"] button`);
  await page.click('dialog[open] button:has-text("Löschungen ausführen")');
  check(await appears(page, '.toast:has-text("Abgeglichen: 11 Änderungen")') && !(await page.$(`${ap} [data-role="apple-confirm"]`)), `${tag} Apple: bestätigte Löschungen nicht ausgeführt`);
  await page.click(`${ap} li[data-list="Privat"] button:has-text("Trennen")`);
  await page.click('dialog[open] button:has-text("Trennen")');
  check(await appears(page, `${ap} li[data-list="Erinnerungen"]`) && appleStore.all('event', 'cal-privat').length === 2, `${tag} Apple: Trennen verändert Einträge`);
  // Kontakte: eigenes Adressbuch, eigene App, beide Richtungen
  const mara = appleStore.put('contact', 'con-icloud', { given: 'Mara', family: 'Beispiel', phone: '+49 30 0000001', email: 'mara@example.org' });
  await page.click(`${ap} [data-role="apple-load"]`);
  await page.click(`${ap} li[data-list="iCloud"] button:has-text("Verbinden")`);
  await page.waitForSelector(`${ap} li[data-list="iCloud"] button:has-text("Trennen")`);
  await page.click(`${ap} [data-role="apple-now"]`);
  await page.click('[data-role="app-link"]:has-text("Kontakte")');
  await page.click('.grid tbody tr:has-text("Mara Beispiel")');
  await page.fill('dialog[open] .field:has-text("Telefon") input', '+49 30 0000002');
  await page.click('dialog[open] button.primary:has-text("Speichern")');
  await page.waitForSelector('.grid tbody tr:has-text("0000002")');
  await page.click('[data-role="integrations-link"]');
  // Abgleich starten und sein Ende abwarten: Danach steht ein neuer Knopf ohne Markierung da
  const appleNow = async (during = async () => {}) => {
    await page.locator(`${ap} [data-role="apple-now"]`).evaluate((b) => b.setAttribute('data-before', ''));
    await page.click(`${ap} [data-role="apple-now"]`);
    await during();
    await page.waitForSelector(`${ap} [data-role="apple-now"]:not([data-before])`);
  };
  await appleNow();
  check(JSON.stringify([appleStore.get(mara.id)].map((c) => [c.given, c.family, c.phone, c.email])) === '[["Mara","Beispiel","+49300000002","mara@example.org"]]', `${tag} Apple: Kontakt nicht in beide Richtungen abgeglichen`);
  // Endet ein Abgleich, während jemand im Formular arbeitet, bleiben die Eingaben stehen (das Hilfsprogramm antwortet hier erst danach)
  const appleOn = `${ap} input[aria-label="Abgleich mit Apple eingeschaltet"]`;
  let answer;
  const held = new Promise((r) => (answer = r));
  const appleLists = appleStore.lists.bind(appleStore);
  appleStore.lists = async () => (await held, appleLists());
  await appleNow(async () => {
    await page.uncheck(appleOn);
    answer();
  });
  check(!(await page.isChecked(appleOn)), `${tag} Apple: Abgleich verwirft Eingaben im Formular`);
  await page.click(`${ap} [data-role="apple-save"]`);
  check(await appears(page, '.toast:has-text("Abgleich mit Apple ausgeschaltet")'), `${tag} Apple: Abgleich lässt sich nicht ausschalten`);
  apple.closeAllConnections();
  apple.close();

  // ADR-0091: Assistent – Quellen suchen (nichts an die KI), nur angehakte senden, Antwort mit Belegen, Quelle öffnen
  await page.click('[data-role="assistant-link"]');
  check(await appears(page, '[data-role="assistant-page"]') && !(await page.$('[data-role="assistant-off"]')), `${tag} Assistent: Seite fehlt oder meldet die eingeschaltete KI als aus`);
  const askBefore = aiCalls.length;
  await page.fill('[data-role="assistant-question"]', 'Was wissen wir über 1234?');
  await page.click('[data-role="assistant-search"]');
  check(await appears(page, '[data-role="assistant-source"]:has-text("M-AB 1234")') && aiCalls.length === askBefore, `${tag} Assistent: Quellensuche findet den Eintrag nicht oder sendet schon`);
  await page.click('[data-role="assistant-ask"]');
  check(await appears(page, '[data-role="assistant-text"] [data-role="assistant-cite"]:text-is("[1]")') && await appears(page, '[data-role="assistant-answer"] .notice:has-text("[9]")') && !(await page.textContent('[data-role="assistant-text"]')).includes('<think>'), `${tag} Assistent: Antwort ohne Belege oder ohne Hinweis auf unbekannte Quelle`);
  const askReq = aiCalls.at(-1)?.messages?.[1]?.content ?? '';
  check(askReq.startsWith('# Frage an CUONG OS') && askReq.includes('## Quellen') && /### \[1\] M-AB 1234/.test(askReq), `${tag} Assistent: Auftrag ohne nummerierte Quellen`);
  await page.click('[data-role="assistant-cite"]:text-is("[1]")');
  check(await appears(page, 'dialog[open] h2:has-text("Eintrag bearbeiten")'), `${tag} Assistent: Quellenverweis öffnet den Eintrag nicht`);
  await page.click('dialog[open] button:has-text("Abbrechen")');

  // ADR-0078: KI-Entwurf – Nexus „Neue App mit KI“ mit lokaler KI (Korrekturschleife), Webhook eigens bestätigen, im Studio öffnen;
  // im Studio „Mit KI ergänzen“ über eingefügte Antwort (nur ergänzen, Entwurf)
  const ad = '[data-role="ai-draft-dialog"]';
  await page.click('[data-role="nexus-link"]');
  await page.click('.quick-actions button:has-text("Neue App mit KI")');
  await page.waitForSelector(ad);
  await page.fill(`${ad} [data-role="ai-draft-description"]`, 'Verträge mit Kunden verwalten, 30 Tage vor Ende erinnern');
  const callsBefore = aiCalls.length;
  await page.click(`${ad} [data-role="ai-draft-local"]`);
  check(await appears(page, `${ad} [data-role="ai-draft-preview"] h3:has-text("Vorschau: „Vertragsablage“")`) && await appears(page, `${ad} [data-role="ai-draft-status"]:has-text("2 Runden")`), `${tag} KI-Entwurf: keine Vorschau nach Korrekturrunde`);
  const draftCalls = aiCalls.slice(callsBefore).map((c) => c.messages?.[1]?.content ?? '');
  check(draftCalls.length === 2 && draftCalls[1].includes('Unbekannter Feldtyp „ampel“') && !draftCalls[0].includes('M-AB 1234'), `${tag} KI-Entwurf: Korrekturauftrag falsch oder Daten gesendet`);
  check(await appears(page, `${ad} .ai-draft-group[data-kind="relation"]:has-text("Verträge → Kunden")`) && await appears(page, `${ad} .ai-draft-group[data-kind="automation"]:has-text("Ende melden")`), `${tag} KI-Entwurf: Vorschau unvollständig`);
  check(await page.isDisabled(`${ad} [data-role="ai-draft-apply"]`), `${tag} KI-Entwurf: Webhook ohne Bestätigung übernehmbar`);
  await page.check(`${ad} [data-role="ai-draft-risk"]`);
  await page.click(`${ad} [data-role="ai-draft-apply-studio"]`);
  check(await appears(page, '.toast:has-text("App „Vertragsablage“ angelegt")') && await appears(page, '.studio-title h1:has-text("Vertragsablage")'), `${tag} KI-Entwurf: App nicht angelegt oder Studio nicht geöffnet`);
  check(await appears(page, '.studio-table:has-text("Verträge")') && await appears(page, '[data-role="studio-automations"]:has-text("(2)")'), `${tag} KI-Entwurf: Tabellen oder Automationen fehlen`);
  await page.click('[data-role="studio-ai"]');
  await page.waitForSelector(ad);
  check(await appears(page, `${ad} h2:has-text("Mit KI ergänzen")`), `${tag} KI-Entwurf: Studio-Dialog fehlt`);
  await page.click(`${ad} .ai-draft-paste summary`).catch(() => {});
  await page.fill(`${ad} [data-role="ai-draft-answer"]`, 'Gern:\n' + JSON.stringify({ name: 'x', tables: [{ name: 'Verträge', fields: [{ label: 'Status', type: 'text' }, { label: 'Kündigungsfrist', type: 'integer' }] }, { name: 'Ansprechpartner', fields: [{ label: 'Name', type: 'text' }, { label: 'Kunde', type: 'reference', target: 'Kunden' }] }] }));
  await page.click(`${ad} [data-role="ai-draft-check"]`);
  check(await appears(page, `${ad} [data-role="ai-draft-preview"] h3:has-text("Was dazukommt")`) && await appears(page, `${ad} [data-role="ai-draft-preview"]:has-text("Bereits vorhanden, bleibt unverändert: Verträge, Status")`) && await appears(page, `${ad} .ai-draft-group[data-kind="field"]:has-text("Kündigungsfrist")`), `${tag} KI-Entwurf: Ergänzung nicht richtig angezeigt`);
  await page.click(`${ad} [data-role="ai-draft-apply"]`);
  check(await appears(page, '.toast:has-text("Ergänzung als Entwurf übernommen")') && await appears(page, '[data-role="draft-status"]:has-text("Entwurf")') && await appears(page, '.studio-table:has-text("Ansprechpartner")'), `${tag} KI-Entwurf: Ergänzung nicht als Entwurf übernommen`);
  await page.click('[data-role="nexus-link"]');
  await page.click('[data-role="app-link"]:has-text("Fahrzeugverwaltung")');
  await page.waitForSelector('.grid tbody tr:has-text("M-AB 1234")');

  // Stand verändern, dann Backup wiederherstellen (inkl. automatischer Sicherung des bisherigen Stands)
  await page.click('.grid tbody tr');
  await page.click('dialog button:has-text("In den Papierkorb")');
  await page.waitForSelector('text=Noch keine Fahrzeuge.');
  await toSettings();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Backup wiederherstellen")')]);
  await chooser.setFiles(backupPath);
  check(await appears(page, 'dialog:has-text("Backup wiederherstellen?")'), `${tag} Bestätigungsdialog fehlt`);
  check(await appears(page, 'dialog li:has-text("Fahrzeuge: 1 Einträge")'), `${tag} Zusammenfassung im Dialog falsch`);
  const [preDl] = await Promise.all([page.waitForEvent('download'), page.click('dialog button:has-text("Wiederherstellen")')]);
  check(preDl.suggestedFilename().includes('vor-wiederherstellung'), `${tag} keine Sicherung vor Wiederherstellung`);
  check(await appears(page, '.grid tbody tr:has-text("M-AB 1234")'), `${tag} Datensatz nach Wiederherstellung fehlt`);

  // Nach der Wiederherstellung weiter schreiben und neu laden: muss dauerhaft gespeichert bleiben (OPFS, nicht Arbeitsspeicher)
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'N-AC 1');
  await page.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Neu');
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('.grid tbody tr:has-text("N-AC 1")');
  await page.reload();
  await page.waitForSelector('body[data-ready="true"]');
  await openApp();
  check(await appears(page, '.grid tbody tr:has-text("N-AC 1")'), `${tag} nach Wiederherstellung angelegter Datensatz nach Neuladen verloren`);
  check(await appears(page, '.grid tbody tr:has-text("M-AB 1234")'), `${tag} wiederhergestellter Datensatz nach Neuladen verloren`);
  check((await page.evaluate(() => globalThis.__forgeInfo))?.persistent === true, `${tag} nach Wiederherstellung nicht mehr dauerhaft`);

  // Ungültige Datei wird abgelehnt
  await toSettings();
  const junk = join(mkdtempSync(join(tmpdir(), 'forge-e2e-')), 'kaputt.forgebackup');
  writeFileSync(junk, 'kein backup');
  const [chooser2] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Backup wiederherstellen")')]);
  await chooser2.setFiles(junk);
  check(await appears(page, '.toast:has-text("Backup abgelehnt")'), `${tag} ungültige Datei nicht abgelehnt`);

  // ADR-0068: Sprache umschalten – Englisch nach dem Neuladen, Vorgabe Deutsch, zurück auf Deutsch
  check((await page.getAttribute('html', 'lang')) === 'de' && (await page.inputValue('[data-role="lang-switch"]')) === 'de', `${tag} Sprache: Vorgabe nicht Deutsch`);
  await Promise.all([page.waitForEvent('load'), page.selectOption('[data-role="lang-switch"]', 'en')]);
  await page.waitForSelector('body[data-ready="true"]');
  await toSettings();
  check((await page.getAttribute('html', 'lang')) === 'en' && (await appears(page, '[data-role="settings-link"]:has-text("Data & backup")')) && (await appears(page, '[data-role="databases"] h2:has-text("Databases")')) && (await appears(page, '[data-role="backup-protection"] h2:has-text("Backup encryption")')), `${tag} Sprache: Englisch nicht angezeigt`);
  // Etappe 2: Datenansicht und Formular auf Englisch
  await toData();
  check((await appears(page, '.toolbar button:has-text("+ New")')) && (await appears(page, 'button:has-text("Export …")')), `${tag} Sprache: Datenansicht nicht englisch`);
  await page.click('.toolbar button:has-text("+ New")');
  check(await appears(page, 'dialog h2:has-text("New record")') && (await appears(page, 'dialog button:has-text("Save")')), `${tag} Sprache: Formular nicht englisch`);
  await page.click('dialog button:has-text("Cancel")');
  // Etappe 3: Export-Dialog, Nexus, Zeitstrahl und Mind auf Englisch
  await page.click('button:has-text("Export …")');
  check(await appears(page, 'dialog[data-role="export-dialog"]:has-text("Scope"):has-text("Whole app (all tables)")'), `${tag} Sprache: Export-Dialog nicht englisch`);
  await page.click('dialog[data-role="export-dialog"] button:has-text("Cancel")');
  await page.click('[data-role="nexus-link"]');
  check(await appears(page, '[aria-label="Quick actions"]'), `${tag} Sprache: Nexus nicht englisch`);
  await page.click('[data-role="timeline-link"]');
  check(await page.waitForSelector('select option:has-text("All changes")', { state: 'attached', timeout: 5000 }).then(() => true, () => false), `${tag} Sprache: Zeitstrahl nicht englisch`);
  await page.click('[data-role="mind-link"]');
  check(await appears(page, 'p.eyebrow:has-text("Workspace · knowledge graph")'), `${tag} Sprache: Mind nicht englisch`);
  // Etappe 4: Studio, Integrationen und Systemzustand auf Englisch
  await toData();
  await page.click('[data-role="mode-studio"]');
  check((await appears(page, 'button:has-text("+ Add field")')) && (await appears(page, 'button:has-text("Rename app")')), `${tag} Sprache: Studio nicht englisch`);
  await page.click('[data-role="integrations-link"]');
  check(await appears(page, 'h2:has-text("Network permissions")'), `${tag} Sprache: Integrationen nicht englisch`);
  await page.click('[data-role="health-link"]');
  check(await appears(page, 'button:has-text("Check again")'), `${tag} Sprache: Systemzustand nicht englisch`);
  // Etappe 5: Hilfe auf Englisch
  await page.click('[data-role="help-link"]');
  check((await appears(page, 'h1.page-title:text-is("Help")')) && (await appears(page, '[data-role="help"] details[open] summary:has-text("Where is my data?")')), `${tag} Sprache: Hilfe nicht englisch`);
  await Promise.all([page.waitForEvent('load'), page.selectOption('[data-role="lang-switch"]', 'de')]);
  await page.waitForSelector('body[data-ready="true"]');
  await toSettings();
  check((await page.getAttribute('html', 'lang')) === 'de' && (await appears(page, '[data-role="settings-link"]:has-text("Daten & Sicherung")')), `${tag} Sprache: zurück auf Deutsch fehlgeschlagen`);

  // ADR-0061: mehrere Datenbanken – Backup als neue Datenbank öffnen, wechseln (mit Neuladen), leere anlegen, umbenennen, löschen
  const dbs = '[data-role="databases"]';
  const dbName = 'dialog input[aria-label="Name der Datenbank"]';
  const reloadVia = async (click) => {
    await Promise.all([page.waitForEvent('load'), click()]);
    await page.waitForSelector('body[data-ready="true"]');
  };
  check(await appears(page, `${dbs} li.db-item.active:has-text("Meine Daten")`) && (await appears(page, '[data-role="db-switch"]:has-text("Meine Daten")')), `${tag} Datenbanken: geöffnete Datenbank nicht angezeigt`);
  check(backupDl.suggestedFilename().startsWith('cuong-meine-daten-'), `${tag} Dateiname beim Speichern ohne Namen der Datenbank`);
  const [dbChooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(`${dbs} [data-role="db-from-file"]`)]);
  await dbChooser.setFiles(backupPath);
  await page.waitForSelector(dbName);
  await page.fill(dbName, 'Kopie');
  await reloadVia(() => page.click('dialog button:has-text("Anlegen und öffnen")'));
  check(await appears(page, '[data-role="db-switch"]:has-text("Kopie")'), `${tag} aus Datei geöffnete Datenbank nicht aktiv`);
  await openApp();
  check((await appears(page, '.grid tbody tr:has-text("M-AB 1234")')) && !(await page.$('.grid tbody tr:has-text("N-AC 1")')), `${tag} aus Datei geöffnete Datenbank enthält nicht den Stand der Datei`);
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'K-OP 1');
  await page.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Kopie');
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('.grid tbody tr:has-text("K-OP 1")');
  await toSettings();
  await page.click(`${dbs} [data-role="db-create"]`);
  await page.fill(dbName, 'Leer');
  await reloadVia(() => page.click('dialog button:has-text("Anlegen und öffnen")'));
  check((await appears(page, '[data-role="db-switch"]:has-text("Leer")')) && (await page.locator('[data-role="app-link"]').count()) === 0, `${tag} neue Datenbank nicht leer oder nicht aktiv`);
  await toSettings();
  await page.click(`${dbs} li.db-item.active [data-role="db-rename"]`);
  await page.fill(dbName, 'Leer 2');
  await page.click('dialog button:has-text("Umbenennen")');
  check(await appears(page, '[data-role="db-switch"]:has-text("Leer 2")'), `${tag} Datenbank nicht umbenannt`);
  await reloadVia(() => page.click(`${dbs} li.db-item:has-text("Meine Daten") [data-role="db-open"]`));
  check(await appears(page, '[data-role="db-switch"]:has-text("Meine Daten")'), `${tag} Wechsel zur ersten Datenbank fehlgeschlagen`);
  await openApp();
  check((await appears(page, '.grid tbody tr:has-text("N-AC 1")')) && !(await page.$('.grid tbody tr:has-text("K-OP 1")')), `${tag} Datenbanken nicht getrennt`);
  await toSettings();
  for (const n of ['Leer 2', 'Kopie']) {
    await page.click(`${dbs} li.db-item:has-text("${n}") [data-role="db-delete"]`);
    await page.click('dialog button:has-text("Endgültig löschen")');
    await page.waitForSelector(`${dbs} li.db-item:has-text("${n}")`, { state: 'detached' });
  }
  // Die Liste wird nach jedem Löschen neu gezeichnet – auf den Endzustand warten statt einmal zu zählen
  check(await page.waitForFunction((s) => document.querySelectorAll(s).length === 1, `${dbs} li.db-item`, { timeout: 5000 }).then(() => true, () => false), `${tag} Datenbank nicht gelöscht`);

  // ADR-0064: Datenbank als SQLite-Datei speichern und als neue Datenbank wieder öffnen
  const [sqlDl] = await Promise.all([page.waitForEvent('download'), page.click(`${dbs} [data-role="db-save-sqlite"]`)]);
  const sqlPath = await sqlDl.path();
  check(/^cuong-meine-daten-.*\.sqlite3$/.test(sqlDl.suggestedFilename()), `${tag} SQLite-Datei: falscher Dateiname ${sqlDl.suggestedFilename()}`);
  check(readFileSync(sqlPath).subarray(0, 16).toString('latin1') === 'SQLite format 3\u0000', `${tag} SQLite-Datei ist keine SQLite-Datenbank`);
  const [sqlChooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(`${dbs} [data-role="db-from-file"]`)]);
  await sqlChooser.setFiles(sqlPath);
  await page.waitForSelector(dbName);
  await page.fill(dbName, 'SQL-Kopie');
  await reloadVia(() => page.click('dialog button:has-text("Anlegen und öffnen")'));
  await openApp();
  check(await appears(page, '.grid tbody tr:has-text("N-AC 1")'), `${tag} SQLite-Datei: geöffnete Datenbank enthält nicht den gespeicherten Stand`);
  await toSettings();
  await reloadVia(() => page.click(`${dbs} li.db-item:has-text("Meine Daten") [data-role="db-open"]`));
  await toSettings();
  await page.click(`${dbs} li.db-item:has-text("SQL-Kopie") [data-role="db-delete"]`);
  await page.click('dialog button:has-text("Endgültig löschen")');
  check(await page.waitForFunction((s) => document.querySelectorAll(s).length === 1, `${dbs} li.db-item`, { timeout: 5000 }).then(() => true, () => false), `${tag} SQLite-Kopie nicht gelöscht`);

  // ---------- Verknüpfungen: Halter anlegen, Fahrzeug verknüpfen, Rückwärtsanzeige, Löschen blockiert ----------
  await toData();
  await page.click('.tabs button:has-text("Halter")');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Name") >> xpath=following-sibling::input', 'Erika Mustermann');
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('.grid tbody tr:has-text("Erika Mustermann")');
  await page.click('.tabs button:has-text("Fahrzeuge")');
  await page.click('.grid tbody tr:has-text("M-AB 1234")');
  await page.selectOption('dialog >> label:has-text("Halter") >> xpath=following-sibling::select', { label: 'Erika Mustermann' });
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.toast:has-text("Gespeichert")'), `${tag} Verknüpfung nicht gespeichert`);
  await page.click('.tabs button:has-text("Halter")');
  await page.click('.grid tbody tr:has-text("Erika Mustermann")');
  check(await appears(page, 'dialog .related-list:has-text("M-AB 1234")'), `${tag} Rückwärtsanzeige fehlt`);
  await page.click('dialog button:has-text("In den Papierkorb")');
  check(await appears(page, 'dialog .form-error:has-text("Wird noch von 1 Eintrag in „Fahrzeuge“")'), `${tag} Löschen trotz Verknüpfung nicht blockiert`);
  await page.click('dialog button:has-text("Abbrechen")');
  await page.click('.tabs button:has-text("Fahrzeuge")');

  // ---------- Studio: Feld anlegen → veröffentlichen → im Formular nutzen ----------
  await page.click('[data-role="mode-studio"]');
  await page.click('button:has-text("+ Feld hinzufügen")');
  await page.fill('dialog >> label:has-text("Bezeichnung") >> xpath=following-sibling::input', 'Farbe');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '[data-role="draft-status"]:has-text("Entwurf")'), `${tag} Entwurf nicht angezeigt`);
  check(await appears(page, '.field-row:has-text("Farbe") .tag.new'), `${tag} neues Feld nicht markiert`);
  await page.click('button:has-text("Veröffentlichen …")');
  check(await appears(page, 'dialog .plan-step:has-text("Farbe")'), `${tag} Plan zeigt neues Feld nicht`);
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("Revision 2 veröffentlicht")'), `${tag} Veröffentlichung nicht bestätigt`);

  await page.click('[data-role="mode-data"]');
  await page.click('.grid tbody tr:has-text("M-AB 1234")');
  await page.fill('dialog >> label:has-text("Farbe") >> xpath=following-sibling::input', 'Rot');
  await page.fill('dialog >> label:has-text("Modell") >> xpath=following-sibling::input', 'Golf');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.toast:has-text("Gespeichert")'), `${tag} neues Feld nicht speicherbar`);

  // ---------- Studio: verlustbehaftete Typänderung braucht Bestätigung ----------
  await page.click('[data-role="mode-studio"]');
  await page.click('.field-row:has-text("Modell") button:has-text("Bearbeiten")');
  await page.selectOption('dialog select', 'integer');
  await page.click('dialog button[type="submit"]');
  await page.click('button:has-text("Veröffentlichen …")');
  check(await appears(page, 'dialog .plan-step.lossy:has-text("Modell")'), `${tag} verlustbehaftete Umwandlung nicht erkannt`);
  check(await appears(page, 'dialog .samples td:has-text("Golf")'), `${tag} Vorschau zeigt betroffenen Wert nicht`);
  check(await page.isDisabled('dialog button:has-text("Jetzt veröffentlichen")'), `${tag} Veröffentlichen ohne Bestätigung möglich`);
  await page.check('dialog input[data-step]');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("Revision 3 veröffentlicht")'), `${tag} verlustbehaftete Veröffentlichung fehlgeschlagen`);

  // Schnappschüsse wurden abgelegt (vor Revision 2 und 3)
  await toSettings();
  check(await appears(page, '[data-role="snapshot"]:has-text("Revision 3")'), `${tag} Schnappschuss vor Revision 3 fehlt`);
  check((await page.$$('[data-role="snapshot"]')).length >= 2, `${tag} zu wenige Schnappschüsse`);

  // ---------- Studio: Formel mit Live-Prüfung → veröffentlichen → in Liste und Formular ----------
  await toData();
  await page.click('[data-role="mode-studio"]');
  await page.click('.studio-table:has-text("Halter")');
  await page.click('button:has-text("+ Feld hinzufügen")');
  await page.fill('dialog >> label:has-text("Bezeichnung") >> xpath=following-sibling::input', 'Anzahl Fahrzeuge');
  await page.selectOption('dialog >> label:has-text("Typ") >> xpath=following-sibling::select', 'formula');
  await page.fill('dialog textarea.formula-input', '[Fahrzeuge].[Kennzeichen]');
  check(await appears(page, 'dialog .formula-status.bad:has-text("mehrere Werte")'), `${tag} Formel-Live-Prüfung meldet Liste ohne Aggregat nicht`);
  await page.fill('dialog textarea.formula-input', 'count([Fahrzeuge].[Kennzeichen])');
  await page.selectOption('dialog select[aria-label="Ergebnistyp"]', 'integer');
  check(await appears(page, 'dialog .formula-status.ok:has-text("COUNT([Fahrzeuge].[Kennzeichen])")'), `${tag} gültige Formel nicht bestätigt`);
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.field-row:has-text("Anzahl Fahrzeuge") code.formula-src'), `${tag} Formel nicht in der Feldliste`);
  // ADR-0087: Zusammenfassung (Rollup) über die Rückwärtsseite – in SQL berechnet, sortierbar
  await page.click('button:has-text("+ Feld hinzufügen")');
  await page.fill('dialog >> label:has-text("Bezeichnung") >> xpath=following-sibling::input', 'Fahrzeuge gezählt');
  await page.selectOption('dialog >> label:has-text("Typ") >> xpath=following-sibling::select', 'rollup');
  check(await appears(page, 'dialog select[data-role="rollup-source"]') && (await page.locator('dialog select[data-role="rollup-source"] option', { hasText: 'Fahrzeuge' }).count()) === 1, `${tag} Rollup: Verknüpfung nicht wählbar`);
  await page.selectOption('dialog select[data-role="rollup-field"]', '');
  await page.selectOption('dialog select[data-role="rollup-aggregate"]', 'count');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.field-row:has-text("Fahrzeuge gezählt") code.formula-src:has-text("Anzahl in Fahrzeuge")'), `${tag} Rollup nicht in der Feldliste`);
  await page.click('button:has-text("Veröffentlichen …")');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("Revision 4 veröffentlicht")'), `${tag} Formel nicht veröffentlicht`);
  await page.click('[data-role="mode-data"]');
  await page.click('.tabs button:has-text("Halter")');
  check(await appears(page, '.grid th:has-text("ƒ Anzahl Fahrzeuge")'), `${tag} Formelspalte fehlt`);
  check(await appears(page, '.grid tbody tr:has-text("Erika Mustermann") td.num:text-is("1")'), `${tag} Formelwert in der Liste falsch`);
  await page.click('.grid tbody tr:has-text("Erika Mustermann")');
  check(await appears(page, 'dialog .computed-value:text-is("1")'), `${tag} Formelwert im Formular fehlt`);
  check(await appears(page, 'dialog .field.computed:has-text("Σ Fahrzeuge gezählt") .computed-value:text-is("1")'), `${tag} Rollup-Wert im Formular fehlt`);
  await page.click('dialog button:has-text("Abbrechen")');
  check(await appears(page, '.grid tbody tr:has-text("Erika Mustermann") td.num:text-is("1")'), `${tag} Rollup-Wert in der Liste fehlt`);
  // Sortieren nach der Zusammenfassung (SQL-Unterabfrage)
  await page.click('.grid th:has-text("Fahrzeuge gezählt") button');
  check(await appears(page, '.grid th[aria-sort="ascending"]:has-text("Fahrzeuge gezählt")'), `${tag} Sortieren nach Rollup nicht möglich`);
  check((await page.locator('.toast.bad:visible').count()) === 0, `${tag} Sortieren nach Rollup meldet Fehler`);
  await page.click('.tabs button:has-text("Fahrzeuge")');

  // ---------- Stufe C: Ansichten und Formular im Studio → in der App ----------
  await page.click('[data-role="mode-studio"]');
  await page.click('.studio-table:has-text("Fahrzeuge")');
  await page.click('[data-sub="views"]');
  await page.click('button:has-text("+ Ansicht")');
  await page.fill('dialog >> label:has-text("Name") >> xpath=following-sibling::input', 'Kaufkalender');
  await page.selectOption('dialog select[aria-label="Ansichtstyp"]', 'calendar');
  await page.selectOption('dialog select[aria-label="Datum (Beginn)"]', { label: 'Kaufdatum' });
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.field-row:has-text("Kaufkalender") .tag:has-text("Kalender")'), `${tag} Kalenderansicht nicht angelegt`);
  await page.click('button:has-text("+ Ansicht")');
  await page.fill('dialog >> label:has-text("Name") >> xpath=following-sibling::input', 'Galerie 1234');
  await page.selectOption('dialog select[aria-label="Ansichtstyp"]', 'gallery');
  await page.click('dialog button[type="submit"]');
  await page.click('.field-row:has-text("Galerie 1234") button:has-text("Bearbeiten")');
  await page.click('dialog button:has-text("+ Bedingung")');
  await page.selectOption('dialog .cond-row select[aria-label="Feld"]', { label: 'Kennzeichen' });
  await page.selectOption('dialog .cond-row select[aria-label="Bedingung"]', 'contains');
  await page.fill('dialog .cond-row input[aria-label="Wert"]', '1234');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.field-row:has-text("Galerie 1234") .tag:has-text("gefiltert")'), `${tag} Filter nicht gespeichert`);
  // Stufe V1: Graph-Ansicht und Zeitleiste zum Ziehen
  await page.click('button:has-text("+ Ansicht")');
  await page.fill('dialog >> label:has-text("Name") >> xpath=following-sibling::input', 'Netz');
  await page.selectOption('dialog select[aria-label="Ansichtstyp"]', 'graph');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.field-row:has-text("Netz") .tag:has-text("Graph")'), `${tag} Graph-Ansicht nicht angelegt`);
  await page.click('button:has-text("+ Ansicht")');
  await page.fill('dialog >> label:has-text("Name") >> xpath=following-sibling::input', 'Kaufzeitleiste');
  await page.selectOption('dialog select[aria-label="Ansichtstyp"]', 'timeline');
  await page.selectOption('dialog select[aria-label="Datum (Beginn)"]', { label: 'Kaufdatum' });
  await page.click('dialog button[type="submit"]');
  await page.click('.studio-table:has-text("Halter")');
  await page.click('[data-sub="form"]');
  await page.click('button:has-text("Formular gestalten")');
  await page.click('.fds-item:has-text("E-Mail") button:has-text("Ausblenden")');
  check(await appears(page, '.form-designer-section:has-text("Nicht im Formular") .fds-item:has-text("E-Mail")'), `${tag} Feld nicht ausgeblendet`);
  await page.click('button:has-text("+ Abschnitt")');
  check(await appears(page, '.form-designer-section[data-section-id] >> nth=1'), `${tag} Abschnitt nicht angelegt`);
  await page.click('button:has-text("Veröffentlichen …")');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("Revision 5 veröffentlicht")'), `${tag} Ansichten/Formular nicht veröffentlicht`);

  await page.click('[data-role="mode-data"]');
  await page.click('.tabs button:has-text("Fahrzeuge")');
  await page.click('.view-tab:has-text("Nach Kraftstoff")');
  check(await appears(page, '.kanban .lane .card'), `${tag} Kanban ohne Karten`);
  await page.click('.kanban .card .card-move button >> nth=0');
  check(await appears(page, '.toast:has-text("verschoben")'), `${tag} Kanban-Verschieben fehlgeschlagen`);
  await page.click('.view-tab:has-text("Galerie 1234")');
  check(await appears(page, '.gallery .card:has-text("M-AB 1234")'), `${tag} Galerie zeigt gefilterten Eintrag nicht`);
  check((await page.$$('.gallery .card')).length === 1, `${tag} Galerie-Filter wirkt nicht`);
  await page.click('.view-tab:has-text("Kaufkalender")');
  check(await appears(page, '.calendar .cal-grid .cal-day.today'), `${tag} Kalender ohne heutigen Tag`);
  await page.click('.cal-day.today .cal-num');
  const today = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  check((await page.inputValue('dialog >> label:has-text("Kaufdatum") >> xpath=following-sibling::input')) === today, `${tag} Kalender belegt das Datum nicht vor`);
  // Stufe V1: Eintrag im Kalender auf den nächsten Tag ziehen, per Tastatur zurück
  await page.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'K-AL 77');
  await page.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Opel');
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('.cal-day.today .cal-entry:has-text("K-AL 77")');
  const dragTo = async (from, to) => {
    const a = await page.locator(from).boundingBox();
    const b = await page.locator(to).boundingBox();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 });
    await page.mouse.up();
  };
  // Nachbartag in derselben Kalenderzeile: sonntags (letzte Spalte) der Vortag, sonst der Folgetag
  const sunday = await page.evaluate((t) => new Date(`${t}T00:00:00Z`).getUTCDay() === 0, today);
  const neighbor = await page.evaluate(([t, d]) => new Date(Date.parse(`${t}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10), [today, sunday ? -1 : 1]);
  // Kalenderzeile in die Mitte rollen: unten liegt sonst die Meldung „Angelegt“ über dem Ziel-Tag
  await page.$eval('.cal-day.today', (c) => c.scrollIntoView({ block: 'center' }));
  await dragTo('.cal-day.today .cal-entry:has-text("K-AL 77")', `.cal-day[data-day="${neighbor}"]`);
  check(await appears(page, `.toast:has-text("${sunday ? 'Verschoben um 1 Tag früher' : 'Verschoben um 1 Tag später'}")`), `${tag} Ziehen im Kalender ohne Wirkung`);
  check(await appears(page, `.cal-day[data-day="${neighbor}"] .cal-entry:has-text("K-AL 77")`), `${tag} gezogener Eintrag nicht am neuen Tag`);
  await page.focus(`.cal-day[data-day="${neighbor}"] .cal-entry:has-text("K-AL 77")`);
  await page.keyboard.press(sunday ? 'Alt+ArrowRight' : 'Alt+ArrowLeft');
  check(await appears(page, '.cal-day.today .cal-entry:has-text("K-AL 77")'), `${tag} Verschieben per Tastatur im Kalender wirkungslos`);
  // Zeitleiste: Balken eine Woche nach rechts ziehen
  await page.click('.view-tab:has-text("Kaufzeitleiste")');
  const tlBar = page.locator('.tl-row:has-text("K-AL 77") .tl-bar');
  await tlBar.waitFor();
  // Eine noch sichtbare Meldung (mit „Rückgängig“) kann über dem Balken liegen – Ziehen mit der Maus trifft sonst sie
  await page.waitForSelector('.toast.show', { state: 'detached', timeout: 8000 }).catch(() => {});
  const bb = await tlBar.boundingBox();
  const tw = (await page.locator('.tl-row:has-text("K-AL 77") .tl-track').boundingBox()).width;
  await page.mouse.move(bb.x + 3, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + 3 + (tw / 91) * 7, bb.y + bb.height / 2, { steps: 8 });
  await page.mouse.up();
  check(await appears(page, '.toast:has-text("Verschoben um 7 Tage später")'), `${tag} Ziehen in der Zeitleiste ohne Wirkung`);
  // Graph-Ansicht: Einträge und verknüpfte Halter, Klick öffnet den Eintrag
  await page.click('.view-tab:has-text("Netz")');
  check(await appears(page, '.record-graph .rg-node.own[data-record-id]'), `${tag} Graph-Ansicht ohne Einträge`);
  check((await appears(page, '.record-graph .rg-node.other')) && (await page.$$('.record-graph .rg-edge')).length >= 1, `${tag} Graph-Ansicht ohne Verknüpfung`);
  await page.click('.record-graph .rg-node.own >> nth=0');
  check(await appears(page, 'dialog[open] .form-body'), `${tag} Graph-Knoten öffnet den Eintrag nicht`);
  await page.click('dialog button:has-text("Abbrechen")');
  await page.click('.tabs button:has-text("Halter")');
  await page.click('.grid tbody tr:has-text("Erika Mustermann")');
  await page.waitForSelector('dialog .form-section');
  check(!(await page.$('dialog label:has-text("E-Mail")')), `${tag} ausgeblendetes Feld erscheint im Formular`);
  await page.click('dialog button:has-text("Abbrechen")');
  await page.click('.tabs button:has-text("Fahrzeuge")');

  // ---------- Stufe D3: Dashboard der Vorlage ----------
  await toData();
  await page.click('.tabs [data-dashboard-id]');
  check(await appears(page, '.dashboard .widget .kpi-value'), `${tag} Dashboard zeigt keine Kennzahl`);
  const total = await page.textContent('.widget:has-text("Kaufpreis gesamt") .kpi-value');
  check(/€/.test(total ?? ''), `${tag} Kaufpreis gesamt nicht als Betrag formatiert: ${total}`);
  check(await appears(page, '.widget:has-text("Fahrzeuge je Kraftstoff") .seg, .widget:has-text("Fahrzeuge je Kraftstoff") .hbar'), `${tag} Anteile werden nicht gezeichnet`);
  // Stufe D5: Dashboard-Filter wirken auf die Werte
  const countAll = Number(await page.textContent('.widget:has-text("Fahrzeuge im Bestand") .kpi-value'));
  await page.selectOption('.dash-filters select[aria-label="Kraftstoff"]', { label: '(ohne Angabe)' });
  await page.waitForFunction(() => !document.querySelector('.dash-grid.loading'));
  const countEmpty = Number(await page.textContent('.widget:has-text("Fahrzeuge im Bestand") .kpi-value'));
  check(countEmpty <= countAll, `${tag} Filter „ohne Angabe“ erhöht die Anzahl (${countAll} → ${countEmpty})`);
  await page.selectOption('.dash-filters select[aria-label="Kaufdatum"]', 'today');
  await page.waitForFunction(() => !document.querySelector('.dash-grid.loading'));
  check((await page.textContent('.widget:has-text("Fahrzeuge im Bestand") .kpi-value'))?.trim() === '0', `${tag} Zeitraum „Heute“ filtert nicht`);
  await page.click('.dash-filters button:has-text("Zurücksetzen")');
  await page.waitForFunction(() => !document.querySelector('.dash-grid.loading'));
  check(Number(await page.textContent('.widget:has-text("Fahrzeuge im Bestand") .kpi-value')) === countAll, `${tag} Zurücksetzen stellt die Werte nicht wieder her`);
  await page.click('.widget:has-text("Fahrzeuge je Kraftstoff") button:has-text("Tabelle")');
  check(await appears(page, '.widget:has-text("Fahrzeuge je Kraftstoff") .viz-table td'), `${tag} Tabellenansicht des Widgets fehlt`);
  const bar = await page.$('.widget .hbar');
  if (bar) {
    await bar.hover();
    check(await appears(page, '.viz-tip:not([hidden])'), `${tag} kein Tooltip beim Überfahren`);
  }
  await page.click('.tabs button:has-text("Fahrzeuge")');

  // ---------- Stufe D4: Dashboard im Studio anlegen → veröffentlichen → in der App ----------
  await page.click('[data-role="mode-studio"]');
  await page.click('button:has-text("+ Dashboard")');
  await page.fill('dialog input', 'Kosten');
  await page.click('dialog button:has-text("OK")');
  check(await appears(page, '.studio-tables [data-dashboard-id]:has-text("Kosten") .tag:has-text("neu")'), `${tag} Dashboard nicht angelegt`);
  await page.click('button:has-text("+ Widget")');
  await page.selectOption('dialog select[aria-label="Darstellung"]', 'line');
  await page.selectOption('dialog select[aria-label="Kennzahl"]', 'sum');
  check(await appears(page, 'dialog .widget-problems li:has-text("Titel")'), `${tag} Live-Prüfung meldet fehlenden Titel nicht`);
  await page.fill('dialog >> label:has-text("Titel") >> xpath=following-sibling::input', 'Kaufpreis je Kraftstoff');
  await page.selectOption('dialog select[aria-label="Darstellung"]', 'bar');
  await page.selectOption('dialog select[aria-label="Gruppieren nach"]', { label: 'Kraftstoff' });
  check(await appears(page, 'dialog .widget-preview .widget'), `${tag} Widget-Vorschau fehlt`);
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.field-row[data-widget-id]:has-text("Kaufpreis je Kraftstoff")'), `${tag} Widget nicht hinzugefügt`);
  await page.click('button:has-text("+ Filter")');
  await page.fill('dialog >> label:has-text("Bezeichnung") >> xpath=following-sibling::input', 'Kauf');
  await page.selectOption('dialog select[aria-label="Feld"]', { label: 'Kaufdatum' });
  await page.selectOption('dialog select[aria-label="Voreinstellung"]', 'this_year');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.fds-item[data-filter-id]:has-text("wirkt auf 1 Widget")'), `${tag} Dashboard-Filter nicht angelegt`);
  await page.click('button:has-text("Veröffentlichen …")');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("Revision 6 veröffentlicht")'), `${tag} Dashboard nicht veröffentlicht`);
  await page.click('[data-role="mode-data"]');
  await page.click('.tabs button:has-text("Kosten")');
  check((await page.inputValue('.dash-filters select[aria-label="Kauf"]')) === 'this_year', `${tag} Voreinstellung des Filters nicht aktiv`);
  await page.click('[data-role="mode-studio"]');
  await page.click('[data-role="mode-data"]');
  await page.click('.tabs button:has-text("Kosten")');
  check(await appears(page, '.dashboard .widget:has-text("Kaufpreis je Kraftstoff") .widget-body'), `${tag} neues Dashboard nicht in der App`);
  check(!(await page.$('.dashboard .widget-error')), `${tag} neues Widget zeigt einen Fehler`);
  await page.click('.tabs button:has-text("Fahrzeuge")');

  // ---------- Stufe E1: Volltextsuche (FTS5) im Browser ----------
  await toData();
  await page.click('.tabs button:has-text("Halter")');
  await page.fill('.toolbar input.search', 'MUSTERM');
  check(await appears(page, '.grid tbody tr:has-text("Erika Mustermann")'), `${tag} Volltextsuche findet Wortanfang nicht`);
  await page.fill('.toolbar input.search', 'xyzzy');
  check(await appears(page, '.empty:has-text("Keine Treffer")'), `${tag} Suche ohne Treffer zeigt keinen Hinweis`);
  await page.fill('.toolbar input.search', '');
  await page.click('.tabs button:has-text("Fahrzeuge")');

  // ---------- Stufe E2: Nexus-Startseite ----------
  await page.click('[data-role="nexus-link"]');
  check(await appears(page, '.nexus .recent-list .recent'), `${tag} „Zuletzt bearbeitet“ ist leer`);
  check(await appears(page, '.app-card .app-stats dt:has-text("Fahrzeuge")'), `${tag} Kennzahlen je Tabelle fehlen`);
  await page.fill('.nexus-search', 'mustermann');
  check(await appears(page, '.hit-list .hit:has-text("Erika Mustermann") mark'), `${tag} Suche über alle Apps ohne markierten Treffer`);
  await page.click('.hit-list .hit:has-text("Erika Mustermann")');
  check(await appears(page, 'dialog[open] h2:has-text("Halter")'), `${tag} Treffer öffnet den Eintrag nicht`);
  await page.click('dialog button:has-text("Abbrechen")');
  await page.click('[data-role="nexus-link"]');
  await page.click('.recent-list .recent >> nth=0');
  check(await appears(page, 'dialog[open] .form-body'), `${tag} „Zuletzt bearbeitet“ öffnet den Eintrag nicht`);
  await page.click('dialog button:has-text("Abbrechen")');
  await page.click('.tabs button:has-text("Fahrzeuge")');

  // ---------- Stufe E3: Vorlagen ----------
  await toData();
  await page.click('[data-role="mode-studio"]');
  await page.click('button:has-text("Als Vorlage …")');
  await page.fill('dialog >> label:has-text("Name der Vorlage") >> xpath=following-sibling::input', 'Meine Flotte');
  await page.click('dialog button:has-text("Im Arbeitsbereich speichern")');
  check(await appears(page, '.toast:has-text("Vorlage „Meine Flotte“ gespeichert")'), `${tag} Vorlage nicht gespeichert`);
  await page.click('button:has-text("Als Vorlage …")');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('dialog button:has-text("Als Datei exportieren")')]);
  const tplFile = join(mkdtempSync(join(tmpdir(), 'forge-e2e-')), dl.suggestedFilename());
  await dl.saveAs(tplFile);
  check(/\.forgetemplate\.json$/.test(tplFile), `${tag} Vorlagendatei falsch benannt: ${tplFile}`);
  await page.click('dialog button:has-text("Abbrechen")');
  // Aus eingebauter Vorlage
  await page.click('[data-role="new-app"]');
  check(await appears(page, 'dialog .template-card[data-template="Meine Flotte"] .tag:has-text("gespeichert")'), `${tag} gespeicherte Vorlage fehlt in der Galerie`);
  await page.fill('#new-app-name', 'Budget');
  await page.click('dialog .template-card[data-template="Haushaltsbuch"] button:has-text("Verwenden")');
  check(await appears(page, '[data-role="app-link"]:has-text("Budget")'), `${tag} App aus Vorlage nicht angelegt`);
  check(await appears(page, '.tabs [data-dashboard-id]:has-text("Monatsübersicht")'), `${tag} Dashboard der Vorlage fehlt`);
  await page.click('.tabs button:has-text("Buchungen")');
  check(await appears(page, 'text=Noch keine Buchungen.'), `${tag} Tabelle der Vorlage fehlt`);
  // Aus Datei
  await page.click('[data-role="new-app"]');
  await page.fill('#new-app-name', 'Flotte Import');
  const [chooser3] = await Promise.all([page.waitForEvent('filechooser'), page.click('dialog [data-role="template-file"]')]);
  await chooser3.setFiles(tplFile);
  check(await appears(page, '[data-role="app-link"]:has-text("Flotte Import")'), `${tag} App aus Vorlagendatei nicht angelegt`);
  check(await appears(page, '.tabs button:has-text("Halter")'), `${tag} importierte App unvollständig`);
  // Gespeicherte Vorlage löschen
  await page.click('[data-role="new-app"]');
  await page.click('dialog .template-card[data-template="Meine Flotte"] button:has-text("Löschen")');
  check(await appears(page, '.toast:has-text("Vorlage „Meine Flotte“ gelöscht")'), `${tag} Vorlage nicht gelöscht`);
  await page.click('dialog button:has-text("Abbrechen")');

  // ---------- Stufe E4: Einrichtungshilfe und Systemzustand ----------
  await page.click('[data-role="nexus-link"]');
  if (await appears(page, '[data-role="onboarding"]')) {
    check(await appears(page, '[data-role="onboarding"] [data-step="record"].done'), `${tag} Schritt „Ersten Eintrag anlegen“ nicht abgehakt`);
    check(await appears(page, '[data-role="onboarding"] [data-step="app"].done'), `${tag} Schritt „Eigene App“ nicht abgehakt`);
    await page.click('[data-role="onboarding"] button:has-text("Ausblenden")');
    const gone = await page.waitForSelector('[data-role="onboarding"]', { state: 'detached', timeout: 5000 }).then(() => true, () => false);
    check(gone, `${tag} Einrichtungshilfe nicht ausgeblendet`);
  }
  await page.click('[data-role="health-link"]');
  check(await appears(page, '.health-item[data-health-id="integrity"].s-ok'), `${tag} Integrität nicht in Ordnung`);
  check(await appears(page, '.health-item[data-health-id="search"].s-ok'), `${tag} Suchindex nicht in Ordnung`);
  check(await appears(page, '.health-item[data-health-id="platform"].s-ok'), `${tag} Plattform-Schema nicht aktuell`);
  check(await appears(page, '.health-item[data-health-id="backup"] .health-label'), `${tag} Backup-Status ohne Text`);
  await page.click('button:has-text("„Erste Schritte“ wieder einblenden")');
  check(await appears(page, '.nexus'), `${tag} zurück zu Nexus fehlgeschlagen`);

  // ---------- Stufe F1b: Fotos (Blob-Store im OPFS) ----------
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
  await toData();
  await page.click('.tabs button:has-text("Fahrzeuge")');
  await page.click('.view-tab:has-text("Alle Fahrzeuge")');
  await page.click('.grid tbody tr:has-text("M-AB 1234")');
  await page.setInputFiles('dialog input[type="file"]', { name: 'auto.png', mimeType: 'image/png', buffer: PNG });
  check(await appears(page, 'dialog .file-item .thumb img'), `${tag} Vorschau nach dem Hochladen fehlt`);
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.toast:has-text("Gespeichert")'), `${tag} Foto nicht gespeichert`);
  await page.click('.view-tab:has-text("Galerie")');
  await page.waitForSelector('.gallery .card:has-text("M-AB 1234") .card-cover img');
  const w = await page.$eval('.gallery .card:has-text("M-AB 1234") .card-cover img', (img) => new Promise((res) => (img.complete ? res(img.naturalWidth) : img.addEventListener('load', () => res(img.naturalWidth)))));
  check(w === 1, `${tag} Titelbild nicht gerendert (Breite ${w})`);
  await page.click('.gallery .card:has-text("M-AB 1234")');
  const [dlImg] = await Promise.all([page.waitForEvent('download'), page.click('dialog .file-item button[aria-label^="„auto.png“ herunterladen"]')]);
  check(dlImg.suggestedFilename() === 'auto.png', `${tag} Download-Name falsch: ${dlImg.suggestedFilename()}`);
  // Kein Bild im Bildfeld → abgelehnt
  await page.setInputFiles('dialog input[type="file"]', { name: 'notiz.txt', mimeType: 'text/plain', buffer: Buffer.from('hallo') });
  await page.waitForSelector('dialog .file-item:has-text("notiz.txt")');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, 'dialog .field-error:has-text("kein unterstütztes Bild")'), `${tag} Textdatei im Bildfeld nicht abgelehnt`);
  await page.click('dialog button:has-text("Abbrechen")');
  await page.click('[data-role="health-link"]');
  check(await appears(page, '.health-item[data-health-id="files"].s-ok, .health-item[data-health-id="files"].s-info'), `${tag} Dateien im Systemzustand nicht in Ordnung`);

  // ---------- Stufe F2: Dokumententresor (Vorschau, Versionen, Suche über Dateinamen) ----------
  await page.click('[data-role="new-app"]');
  await page.fill('#new-app-name', 'Tresor');
  await page.click('dialog .template-card[data-template="Dokumententresor"] button:has-text("Verwenden")');
  check(await appears(page, '[data-role="app-link"]:has-text("Tresor")'), `${tag} Dokumententresor nicht angelegt`);
  await page.click('.tabs button:has-text("Dokumente")');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Titel") >> xpath=following-sibling::input', 'Mietvertrag');
  await page.setInputFiles('dialog input[type="file"]', { name: 'mv-scan-2026.txt', mimeType: 'text/plain', buffer: Buffer.from('Fassung 1') });
  await page.waitForSelector('dialog .file-item:has-text("mv-scan-2026.txt")');
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('.grid tbody tr:has-text("Mietvertrag")');
  await page.click('.grid tbody tr:has-text("Mietvertrag")');
  await page.click('dialog .file-item button:has-text("Ansehen")');
  check(await appears(page, 'dialog.viewer .viewer-text:has-text("Fassung 1")'), `${tag} Textvorschau fehlt`);
  await page.click('dialog.viewer button:has-text("Schließen")');
  await page.click('dialog .file-item button[aria-label^="„mv-scan-2026.txt“ entfernen"]');
  await page.setInputFiles('dialog input[type="file"]', { name: 'mv-scan-2026-v2.txt', mimeType: 'text/plain', buffer: Buffer.from('Fassung 2') });
  await page.waitForSelector('dialog .file-item:has-text("mv-scan-2026-v2.txt")');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.toast:has-text("Gespeichert")'), `${tag} neue Fassung nicht gespeichert`);
  await page.click('.grid tbody tr:has-text("Mietvertrag")');
  await page.click('dialog button:has-text("Versionen …")');
  await page.waitForSelector('dialog .version-list .version >> nth=1');
  check((await page.$$('dialog .version-list .version')).length === 2, `${tag} falsche Anzahl Versionen`);
  await page.click('dialog .version:has-text("mv-scan-2026.txt") button:has-text("Diese Version übernehmen")');
  check(await appears(page, 'dialog .file-item:has-text("mv-scan-2026.txt")'), `${tag} alte Fassung nicht ins Formular übernommen`);
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.toast:has-text("Gespeichert")'), `${tag} alte Fassung nicht gespeichert`);
  await page.fill('.toolbar input.search', 'scan');
  check(await appears(page, '.grid tbody tr:has-text("Mietvertrag")'), `${tag} Suche über Dateinamen findet nichts`);
  await page.fill('.toolbar input.search', '');

  // ---------- Stufe F3: verschlüsselte Backups (age) – Schlüssel und Passwort ----------
  const slow = (sel) => page.waitForSelector(sel, { timeout: 30000 }).then(() => true, () => false);
  await toSettings();
  await page.click('[data-role="backup-protection"] button:has-text("Schlüssel verwenden")');
  await page.waitForSelector('dialog textarea[aria-label="Neuer Backup-Schlüssel"]');
  const backupKey = await page.inputValue('dialog textarea[aria-label="Neuer Backup-Schlüssel"]');
  check(/^AGE-SECRET-KEY-1[0-9A-Z]{58}$/.test(backupKey), `${tag} Schlüsselformat: ${backupKey.slice(0, 20)}`);
  const [keyDl] = await Promise.all([page.waitForEvent('download'), page.click('dialog button:has-text("Als Datei speichern")')]);
  check(readFileSync(await keyDl.path(), 'utf8').includes(backupKey), `${tag} Schlüsseldatei ohne Schlüssel`);
  await page.click('dialog button:has-text("Verschlüsselung einschalten")');
  check(await appears(page, 'dialog .form-error:has-text("Probe")'), `${tag} Einschalten ohne Probe nicht verhindert`);
  await page.fill('dialog textarea[aria-label="Schlüssel zur Probe"]', `# Kommentar\n${backupKey}\n`);
  await page.click('dialog button:has-text("Verschlüsselung einschalten")');
  check(await appears(page, '[data-role="backup-protection"][data-mode="key"]'), `${tag} Schlüsselschutz nicht eingeschaltet`);
  const [encDl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Backup erstellen")')]);
  check(encDl.suggestedFilename().endsWith('.forgebackup.age'), `${tag} verschlüsselter Dateiname: ${encDl.suggestedFilename()}`);
  const encPath = await encDl.path();
  check(readFileSync(encPath).subarray(0, 21).toString() === 'age-encryption.org/v1', `${tag} Backup nicht im age-Format`);
  const [chooserEnc] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Backup wiederherstellen")')]);
  await chooserEnc.setFiles(encPath);
  await page.waitForSelector('dialog #backup-key');
  await page.fill('dialog #backup-key', backupKey);
  await page.click('dialog button:has-text("Weiter")');
  check(await slow('dialog:has-text("Backup wiederherstellen?")'), `${tag} verschlüsseltes Backup (Schlüssel) nicht geprüft`);
  const [preEnc] = await Promise.all([page.waitForEvent('download'), page.click('dialog button:has-text("Wiederherstellen")')]);
  check(preEnc.suggestedFilename().endsWith('.age'), `${tag} Sicherung vor Wiederherstellung nicht verschlüsselt: ${preEnc.suggestedFilename()}`);
  check(await slow('.toast:has-text("Backup wiederhergestellt")'), `${tag} Wiederherstellung (Schlüssel) fehlgeschlagen`);

  // Passwort: einrichten, Backup mit Passwort, Wiederherstellen mit falschem und richtigem Passwort
  const PW = 'korrekt-pferd-batterie-42';
  await toSettings();
  check(await appears(page, '[data-role="backup-protection"][data-mode="key"]'), `${tag} Schutz-Einstellung nach Wiederherstellung verloren`);
  await page.click('[data-role="backup-protection"] button:has-text("Passwort verwenden")');
  await page.fill('dialog #backup-pass', PW);
  await page.fill('dialog #backup-pass-2', `${PW}x`);
  await page.click('dialog button:has-text("Weiter")');
  check(await appears(page, 'dialog .form-error:has-text("stimmen nicht überein")'), `${tag} Tippfehler beim Passwort nicht erkannt`);
  await page.fill('dialog #backup-pass-2', PW);
  await page.click('dialog button:has-text("Weiter")');
  check(await slow('[data-role="backup-protection"][data-mode="passphrase"]'), `${tag} Passwortschutz nicht eingeschaltet`);
  await page.click('button:has-text("Backup erstellen")');
  await page.fill('dialog #backup-pass', PW);
  await page.fill('dialog #backup-pass-2', PW);
  const [pwDl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('dialog button:has-text("Weiter")')]);
  check(pwDl.suggestedFilename().endsWith('.forgebackup.age'), `${tag} Passwort-Backup-Dateiname: ${pwDl.suggestedFilename()}`);
  const [chooserPw] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Backup wiederherstellen")')]);
  await chooserPw.setFiles(await pwDl.path());
  await page.fill('dialog #backup-pass', 'ganz-falsches-passwort');
  await page.click('dialog button:has-text("Weiter")');
  check(await slow('dialog:has-text("Passwort falsch")'), `${tag} falsches Passwort nicht gemeldet`);
  await page.fill('dialog #backup-pass', PW);
  await page.click('dialog button:has-text("Weiter")');
  check(await slow('dialog:has-text("Backup wiederherstellen?")'), `${tag} verschlüsseltes Backup (Passwort) nicht geprüft`);
  await page.click('dialog button:has-text("Wiederherstellen")');
  await page.waitForSelector('dialog #backup-pass-2');
  await page.fill('dialog #backup-pass', PW);
  await page.fill('dialog #backup-pass-2', PW);
  const [prePw] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('dialog button:has-text("Weiter")')]);
  check(prePw.suggestedFilename().endsWith('.age'), `${tag} Sicherung vor Wiederherstellung (Passwort) nicht verschlüsselt`);
  check(await slow('.toast:has-text("Backup wiederhergestellt")'), `${tag} Wiederherstellung (Passwort) fehlgeschlagen`);
  await toSettings();
  await page.click('[data-role="backup-protection"] button:has-text("Verschlüsselung ausschalten")');
  check(await appears(page, '[data-role="backup-protection"][data-mode="none"]'), `${tag} Verschlüsselung nicht ausgeschaltet`);

  // ---------- Stufe G1: Wiki (Markdown, Verweise [[…]], Rückverweise, Umbenennen) ----------
  // Wiki als Markdown (ADR-0063): Titel steht als „# …“ im Dokument (oder im Feld „Titel“, wenn als Felder bearbeitet)
  const titleIs = (v) => page.waitForFunction((x) => {
    const doc = document.querySelector('dialog[open] [data-role="document-text"]')?.value;
    return doc !== undefined ? doc.split('\n').includes(`# ${x}`) : document.querySelector('dialog[open] .form-body input')?.value === x;
  }, v, { timeout: 5000 }).then(() => true, () => false);
  await page.click('[data-role="new-app"]');
  await page.fill('#new-app-name', 'Wissen');
  await page.click('dialog .template-card[data-template="Wiki"] button:has-text("Verwenden")');
  check(await appears(page, '[data-role="app-link"]:has-text("Wissen")'), `${tag} Wiki nicht angelegt`);
  await page.click('.grid tbody tr:has-text("Startseite")');
  check(await appears(page, 'dialog .md-view .md h4:has-text("So geht")'), `${tag} Markdown-Überschrift nicht gerendert`);
  check(await appears(page, 'dialog .md-view .md li.task input[type="checkbox"]:checked'), `${tag} Aufgabenliste nicht gerendert`);
  check(await appears(page, 'dialog .md a.wiki-link:not(.missing):has-text("Projekt Gartenhaus")'), `${tag} Wiki-Verweis nicht aufgelöst`);
  check(await appears(page, 'dialog .md a.wiki-link.missing:has-text("Ideen für 2027")'), `${tag} fehlende Seite nicht markiert`);
  await page.click('dialog .md a.wiki-link:has-text("Projekt Gartenhaus")');
  check(await titleIs('Projekt Gartenhaus'), `${tag} Wiki-Verweis öffnet die Seite nicht`);
  check(await appears(page, 'dialog [data-role="backlinks"] button:has-text("Startseite")'), `${tag} Rückverweis fehlt`);
  check(await appears(page, 'dialog [data-role="backlinks"] button:has-text("Einkaufsliste Baumarkt")'), `${tag} zweiter Rückverweis fehlt`);
  await page.click('dialog [data-role="backlinks"] button:has-text("Startseite")');
  check(await titleIs('Startseite'), `${tag} Rückverweis öffnet die Seite nicht`);
  // Fehlende Seite per Klick anlegen; Inhalt mit Schadcode-Versuch bleibt Text
  await page.click('dialog .md a.wiki-link.missing:has-text("Ideen für 2027")');
  await page.click('dialog button:has-text("Anlegen")');
  check(await titleIs('Ideen für 2027'), `${tag} neue Seite nicht mit Titel vorbelegt`);
  check((await page.inputValue('dialog [data-role="document-text"]')).startsWith('---\nbereich:\n---\n\n# Ideen für 2027'), `${tag} neue Seite nicht als Dokument mit YAML-Kopf vorbelegt`);
  await page.fill('dialog textarea.md-input', '---\nbereich: Wissen\n---\n# Ideen für 2027\n\nZurück zur [[Startseite]]\n\n<img src=x onerror="globalThis.__xss=1"> [klick](javascript:globalThis.__xss=2)');
  await page.click('dialog [data-role="md-view"]');
  check(await appears(page, 'dialog .md a.wiki-link:not(.missing):has-text("Startseite")'), `${tag} Vorschau löst Verweis nicht auf`);
  check(!(await page.$('dialog .md img')) && !(await page.$('dialog .md a[href^="javascript"]')), `${tag} HTML oder javascript:-Link im Markdown wirksam`);
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.toast:has-text("Angelegt")'), `${tag} neue Wiki-Seite nicht angelegt`);
  check((await page.evaluate(() => globalThis.__xss)) === undefined, `${tag} Schadcode ausgeführt`);
  check(await appears(page, '.grid tbody tr:has-text("Ideen für 2027"):has-text("Wissen")'), `${tag} Eigenschaft aus dem YAML-Kopf nicht übernommen`);
  // Seite als Dokument: Eigenschaften in der Ansicht; Fehler verständlich; Umschalten auf Felder und zurück
  await page.click('.grid tbody tr:has-text("Ideen für 2027")');
  check(await appears(page, 'dialog [data-role="document-view"] dl.doc-props dd:text-is("Wissen")'), `${tag} Eigenschaften der Seite nicht angezeigt`);
  await page.click('dialog [data-role="md-edit"]');
  await page.fill('dialog [data-role="document-text"]', '---\nbereich: Urlaub\n---\n# Ideen für 2027\n');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, 'dialog [data-role="document"] .field-error:has-text("„Urlaub“ ist keine Auswahl")'), `${tag} ungültige Eigenschaft im Dokument nicht gemeldet`);
  await page.click('dialog [data-role="document-mode"]');
  await page.click('dialog.sheet button.solid:has-text("Verwerfen")');
  check(await appears(page, 'dialog[open] .form-body input') && await titleIs('Ideen für 2027'), `${tag} Umschalten auf Felder zeigt keine Eingabefelder`);
  await page.click('dialog [data-role="document-mode"]');
  check(await appears(page, 'dialog [data-role="document"]'), `${tag} Umschalten zurück auf Dokument wirkt nicht`);
  await page.click('dialog button:has-text("Abbrechen")');
  // Umbenennen im Dokument: Verweise mitändern
  await page.click('.grid tbody tr:has-text("Projekt Gartenhaus")');
  await page.click('dialog [data-role="md-edit"]');
  await page.fill('dialog [data-role="document-text"]', (await page.inputValue('dialog [data-role="document-text"]')).replace('# Projekt Gartenhaus', '# Gartenhaus 2027'));
  await page.click('dialog button[type="submit"]');
  check(await appears(page, 'dialog:has-text("Verweise mitändern?"):has-text("2 Seiten")'), `${tag} Umbenennen bietet Mitändern nicht an`);
  await page.click('dialog button:has-text("Verweise ändern")');
  check(await appears(page, '.toast:has-text("2 Seiten angepasst")'), `${tag} Verweise nicht angepasst`);
  await page.click('.grid tbody tr:has-text("Einkaufsliste Baumarkt")');
  check(await appears(page, 'dialog .md a.wiki-link:not(.missing):has-text("Gartenhaus 2027")'), `${tag} umbenannter Verweis nicht aufgelöst`);
  await page.click('dialog button:has-text("Abbrechen")');
  await page.fill('.toolbar input.search', 'Fundament');
  check(await appears(page, '.grid tbody tr:has-text("Gartenhaus 2027")'), `${tag} Suche im Wiki-Inhalt findet nichts`);
  await page.fill('.toolbar input.search', '');
  // ADR-0094: Verweise über Apps – [[Tresor/Dokumente/…]], Rückverweis am Ziel, Prüfliste im Systemzustand, fehlendes Ziel dort anlegen
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog textarea.md-input', '---\nbereich: Wissen\n---\n# Verträge\n\nSiehe [[Tresor/Dokumente/Mietvertrag|Mietvertrag]] und [[Tresor/Dokumente/Kaufvertrag|Kaufvertrag]].');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.toast:has-text("Angelegt")'), `${tag} Verweise über Apps: Seite nicht angelegt`);
  await page.click('.grid tbody tr:has-text("Verträge")');
  check(await appears(page, 'dialog .md a.wiki-link:not(.missing):has-text("Mietvertrag")'), `${tag} Verweise über Apps: Ziel in anderer App nicht aufgelöst`);
  check(await appears(page, 'dialog .md a.wiki-link.missing:has-text("Kaufvertrag")'), `${tag} Verweise über Apps: fehlendes Ziel nicht markiert`);
  await page.click('dialog .md a.wiki-link:has-text("Mietvertrag")');
  check(await appears(page, '[data-role="app-link"].active:has-text("Tresor")') || await appears(page, 'dialog[open] input[value="Mietvertrag"]'), `${tag} Verweise über Apps: Sprung in die andere App fehlt`);
  check(await appears(page, 'dialog[open] [data-role="backlinks"] button:has-text("Verträge (Wissen › Seiten)")'), `${tag} Verweise über Apps: Rückverweis aus dem Wiki fehlt`);
  await page.keyboard.press('Escape');
  await page.click('[data-role="health-link"]');
  await page.click('[data-role="broken-links-check"]');
  check(await appears(page, '[data-role="broken-links"] li:has-text("[[Tresor/Dokumente/Kaufvertrag]]"):has-text("Verträge")'), `${tag} Verweise über Apps: Prüfliste meldet fehlendes Ziel nicht`);
  check(!(await page.$('[data-role="broken-links"] li:has-text("Mietvertrag")')), `${tag} Verweise über Apps: Prüfliste meldet vorhandenes Ziel`);
  await page.click('[data-role="broken-links"] li:has-text("Kaufvertrag") button:has-text("Öffnen")');
  check(await titleIs('Verträge'), `${tag} Verweise über Apps: „Öffnen“ zeigt die Seite nicht`);
  await page.click('dialog .md a.wiki-link.missing:has-text("Kaufvertrag")');
  check(await appears(page, 'dialog:has-text("„Kaufvertrag“ in „Tresor › Dokumente“ anlegen?")'), `${tag} Verweise über Apps: Anlegen im Ziel nicht angeboten`);
  await page.click('dialog button:has-text("Anlegen")');
  check(await appears(page, 'dialog[open] >> label:has-text("Titel") >> xpath=following-sibling::input[@value="Kaufvertrag"]') || (await page.inputValue('dialog[open] >> label:has-text("Titel") >> xpath=following-sibling::input').catch(() => '')) === 'Kaufvertrag', `${tag} Verweise über Apps: neuer Eintrag im Ziel nicht vorbelegt`);
  await page.click('dialog[open] button[type="submit"]');
  check(await appears(page, '.toast:has-text("Angelegt")'), `${tag} Verweise über Apps: Ziel nicht angelegt`);
  await page.click('[data-role="app-link"]:has-text("Wissen")');
  await page.waitForSelector('.grid tbody tr:has-text("Verträge")');
  // Ordner mit .md-Dateien (ADR-0063): Export als .zip, eine Datei wieder einlesen (Vorschau, dann neu)
  await page.click('[data-role="export"]');
  await page.check('dialog[data-role="export-dialog"] input[name="fmt"][value="mdfolder"]');
  // Obsidian (ADR-0067): Unterordner nach „Bereich“ (Vorschlag), Vault-Name für „In Obsidian öffnen“
  check(await appears(page, 'dialog[data-role="export-dialog"] [data-role="obsidian-export"]:visible') && (await page.inputValue('dialog[data-role="export-dialog"] [data-role="obsidian-folder-field"]')) !== '', `${tag} Obsidian: Unterordner nicht vorgeschlagen`);
  await page.fill('dialog[data-role="export-dialog"] [data-role="obsidian-vault"]', 'Mein Vault');
  const [mdZip] = await Promise.all([page.waitForEvent('download'), page.click('dialog[data-role="export-dialog"] button[type="submit"]')]);
  const zipBytes = readFileSync(await mdZip.path());
  check(mdZip.suggestedFilename() === 'wissen-seiten-markdown.zip' && zipBytes.subarray(0, 2).toString() === 'PK' && zipBytes.includes(Buffer.from('Gartenhaus 2027.md')), `${tag} Markdown-Ordner nicht als .zip mit einer Datei je Seite exportiert`);
  check(zipBytes.includes(Buffer.from('Projekt/Gartenhaus 2027.md')), `${tag} Obsidian: Seiten nicht in Unterordnern nach Bereich`);
  const [mdChooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="import"]')]);
  await mdChooser.setFiles([{ name: 'Teich.md', mimeType: 'text/markdown', buffer: Buffer.from('---\nbereich: Projekt\naliases: [Gartenteich]\n---\nTeich hinter dem [[Gartenhaus 2027]].') }]);
  check(await appears(page, 'dialog[data-role="document-import-dialog"] [data-role="import-preview"] tr td:nth-child(2):text-is("1")') && await appears(page, 'dialog[data-role="document-import-dialog"] :text("„aliases“")'), `${tag} Vorschau beim Einlesen von .md-Dateien falsch`);
  await page.click('dialog[data-role="document-import-dialog"] button[type="submit"]');
  check(await appears(page, '.toast:has-text("Eingelesen: 1 neu")') && await appears(page, '.grid tbody tr:has(td:text-is("Teich")):has-text("Projekt")'), `${tag} .md-Datei nicht als Seite eingelesen`);
  await page.click('.toast button:has-text("Rückgängig")');
  check(await page.locator('.grid tbody tr:has(td:text-is("Teich"))').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), `${tag} Einlesen der .md-Dateien nicht rückgängig`);
  // „In Obsidian öffnen“: obsidian://-Adresse mit Vault, Unterordner und Titel (Navigation abgefangen)
  await page.evaluate(() => {
    globalThis.__obsidian = null;
    const A = globalThis.HTMLAnchorElement;
    const orig = A.prototype.click;
    A.prototype.click = function () {
      if (this.href.startsWith('obsidian:')) globalThis.__obsidian = this.href;
      else orig.call(this);
    };
  });
  await page.click('.grid tbody tr:has-text("Gartenhaus 2027")');
  await page.click('dialog [data-role="open-obsidian"]');
  check(await page.waitForFunction(() => globalThis.__obsidian === 'obsidian://open?vault=Mein%20Vault&file=Projekt%2FGartenhaus%202027', null, { timeout: 5000 }).then(() => true, () => false), `${tag} Obsidian: falsche Adresse beim Öffnen`);
  await page.click('dialog button:has-text("Abbrechen")');
  // ADR-0070: eingebettete Bilder (![[plan.png]]) aus dem Bildfeld des Eintrags – Bildfeld im Studio anlegen, Bild wählen, Ansicht
  await page.click('[data-role="mode-studio"]');
  await page.click('.studio-table:has-text("Seiten")');
  await page.click('button:has-text("+ Feld hinzufügen")');
  await page.fill('dialog >> label:has-text("Bezeichnung") >> xpath=following-sibling::input', 'Bilder');
  await page.selectOption('dialog >> label:has-text("Typ") >> xpath=following-sibling::select', 'image');
  await page.click('dialog button[type="submit"]');
  await page.click('button:has-text("Veröffentlichen …")');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("veröffentlicht")'), `${tag} Bildfeld im Wiki nicht veröffentlicht`);
  await page.click('[data-role="mode-data"]');
  await page.click('.grid tbody tr:has-text("Gartenhaus 2027")');
  await page.setInputFiles('dialog input[type="file"]', { name: 'Plan.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64') });
  await page.waitForSelector('dialog .file-item:has-text("Plan.png")');
  await page.click('dialog [data-role="md-edit"]');
  await page.fill('dialog [data-role="document-text"]', (await page.inputValue('dialog [data-role="document-text"]')) + '\n\n![[attachments/plan.png|120]] ![[fehlt.png]]\n');
  await page.click('dialog [data-role="md-view"]');
  await page.waitForSelector('dialog .md img.md-embed[data-embed="attachments/plan.png"]');
  const embW = await page.$eval('dialog .md img.md-embed', (img) => new Promise((res) => (img.complete && img.naturalWidth ? res(img.naturalWidth) : img.addEventListener('load', () => res(img.naturalWidth)))));
  check(embW === 1 && (await page.$eval('dialog .md img.md-embed', (img) => img.style.width)) === '120px', `${tag} Obsidian: eingebettetes Bild nicht aus dem Bildfeld angezeigt`);
  check(await appears(page, 'dialog .md .md-embed.missing[data-embed="fehlt.png"]'), `${tag} Obsidian: fehlendes Bild nicht gekennzeichnet`);
  await page.click('dialog button:has-text("Abbrechen")');

  // ADR-0072: Ordner verbinden – Datei aus dem Ordner wird Seite, Seiten werden Dateien, Änderung im Ordner kommt an
  const vaultWrite = (name, text) => page.evaluate(([n, t]) => void window.__e2eVault.set(n, new TextEncoder().encode(t)), [name, text]);
  const vaultRead = (name) => page.evaluate((n) => (window.__e2eVault.has(n) ? new TextDecoder().decode(window.__e2eVault.get(n)) : null), name);
  await vaultWrite('Aus Obsidian.md', '# Aus Obsidian\n\nGeschrieben in Obsidian');
  await page.click('[data-role="folder-link"]');
  await page.click('dialog[data-role="folder-link-dialog"] [data-role="folder-pick"]');
  check(await appears(page, '.grid tbody tr:has-text("Aus Obsidian")'), `${tag} Ordner verbinden: Datei aus dem Ordner nicht als Seite eingelesen`);
  // Unterordner nach „Bereich“ (Voreinstellung): die Seite liegt unter „Projekt/“ – gezielt lesen, ohne den Ordner zu durchlaufen
  const written = (await vaultRead('Projekt/Gartenhaus 2027.md')) ?? (await vaultRead('Gartenhaus 2027.md'));
  check(typeof written === 'string' && written.includes('# Gartenhaus 2027') && written.includes('forge_id:'), `${tag} Ordner verbinden: Seite nicht als Datei geschrieben`);
  check(await appears(page, '[data-role="folder-link"]:has-text("Ordner: e2e-vault")'), `${tag} Ordner verbinden: Verbindung nicht angezeigt`);
  await vaultWrite('Aus Obsidian.md', (await vaultRead('Aus Obsidian.md')).replace('# Aus Obsidian', '# Aus Obsidian geändert'));
  await page.click('[data-role="folder-link"]');
  await page.click('dialog[data-role="folder-link-dialog"] [data-role="folder-sync-now"]');
  check(await appears(page, '.grid tbody tr:has-text("Aus Obsidian geändert")'), `${tag} Ordner verbinden: Änderung im Ordner nicht übernommen`);

  // ---------- Stufe G2: Verlauf eines Eintrags und Zeitstrahl ----------
  await page.click('.grid tbody tr:has-text("Gartenhaus 2027")');
  await page.click('dialog [data-role="record-history"]');
  check(await appears(page, 'dialog.history .history-entry[data-kind="record.update"] tr:has(td.before:text-is("Projekt Gartenhaus")):has(td.after:text-is("Gartenhaus 2027"))'), `${tag} Verlauf zeigt Umbenennung nicht mit vorher/nachher`);
  check(await appears(page, 'dialog.history .history-entry[data-kind="record.insert"]'), `${tag} Verlauf ohne Anlegen`);
  await page.click('dialog.history button:has-text("Schließen")');
  await page.click('dialog button:has-text("Abbrechen")');
  await page.click('[data-role="timeline-link"]');
  check(await appears(page, '.timeline-day .timeline-date:text-is("Heute")'), `${tag} Zeitstrahl ohne „Heute“`);
  check(await appears(page, '.timeline-item[data-kind="record.update"]:has-text("Gartenhaus 2027")'), `${tag} Änderung fehlt im Zeitstrahl`);
  check(await appears(page, '.timeline-item[data-kind="definition.publish"]'), `${tag} Veröffentlichung fehlt im Zeitstrahl`);
  await page.selectOption('[data-role="timeline-kind"]', { label: 'Angelegt' });
  check(await page.waitForFunction(() => document.querySelectorAll('.timeline-item').length > 0 && [...document.querySelectorAll('.timeline-item')].every((x) => x.getAttribute('data-kind') === 'record.insert'), null, { timeout: 5000 }).then(() => true, () => false), `${tag} Filter „Angelegt“ wirkt nicht`);
  await page.selectOption('[data-role="timeline-app"]', { label: 'Wissen' });
  await page.click('.timeline-item[data-kind="record.insert"] button:has-text("Ideen für 2027")');
  check(await appears(page, '[data-role="app-link"].active:has-text("Wissen")'), `${tag} Zeitstrahl öffnet die App nicht`);
  check(await titleIs('Ideen für 2027'), `${tag} Zeitstrahl öffnet den Eintrag nicht`);
  await page.click('dialog button:has-text("Abbrechen")');

  // ---------- Stufe G3: Wissensgraph „Mind“ ----------
  await page.click('[data-role="mind-link"]');
  check(await appears(page, '.mind-svg .mind-node[aria-label^="Startseite"]'), `${tag} Wiki-Seite fehlt im Graph`);
  check(await appears(page, '.mind-svg .mind-edge.wiki') && await appears(page, '.mind-svg .mind-edge.ref'), `${tag} Graph ohne Verweis- oder Verknüpfungskante`);
  await page.focus('.mind-node[aria-label^="Gartenhaus 2027"]');
  await page.keyboard.press('Enter');
  check(await appears(page, '[data-role="mind-panel"] h2:text-is("Gartenhaus 2027")'), `${tag} Auswahl im Graph zeigt keine Details`);
  check(await appears(page, '[data-role="mind-panel"] .mind-conns button:text-is("Startseite")'), `${tag} Verbindungen im Graph fehlen`);
  await page.click('[data-role="mind-panel"] button:has-text("Umgebung zeigen")');
  check(await appears(page, '[data-role="mind-focus"]:has-text("Umgebung von „Gartenhaus 2027“")'), `${tag} Umgebung im Graph nicht gezeigt`);
  check(!(await page.$('.mind-node[aria-label^="M-AB 1234"]')), `${tag} Umgebung enthält fremde Einträge`);
  await page.click('[data-role="mind-list-mode"]');
  await page.click('.mind-list-item button:text-is("Einkaufsliste Baumarkt")');
  check(await titleIs('Einkaufsliste Baumarkt'), `${tag} Listenansicht öffnet den Eintrag nicht`);
  await page.click('dialog [data-role="record-mind"]');
  check(await appears(page, '[data-role="mind-focus"]:has-text("Umgebung von „Einkaufsliste Baumarkt“")'), `${tag} „Im Graph“ öffnet die Umgebung nicht`);
  check(!(await page.$('dialog[open]')), `${tag} Formular bleibt nach „Im Graph“ offen`);

  // ---------- Stufe J: Vorlage „Project Leadership OS“ ----------
  await page.click('[data-role="new-app"]');
  check(await appears(page, 'dialog .template-card[data-template="Project Leadership OS"]:has-text("47 Beispieleinträgen")'), `${tag} Leadership-Vorlage fehlt in der Galerie`);
  await page.click('dialog .template-card[data-template="Project Leadership OS"] button:has-text("Verwenden")');
  check(await appears(page, '[data-role="app-link"]:has-text("Project Leadership OS")'), `${tag} Leadership-App nicht angelegt`);
  await page.click('.tabs [data-dashboard-id]:has-text("Executive Cockpit")');
  check(await appears(page, '.widget:has(h3:text-is("Projekte auf Rot")) .kpi-value:text-is("1")'), `${tag} Cockpit: Kennzahl „Projekte auf Rot“ falsch`);
  check(await appears(page, '.widget:has(h3:text-is("Projekte nach Status")) .seg[data-slot="bad"]'), `${tag} Ampel-Diagramm ohne Statusfarbe Rot`);
  await page.click('.tabs button:has-text("RAID")');
  check(await appears(page, '.grid tbody tr:has-text("Verzögerung Mietvertrag"):has(td.num:text-is("9"))'), `${tag} RAID: Risikowert nicht berechnet`);
  await page.click('.tabs button:has-text("Aufgaben")');
  await page.click('.view-tab:has-text("Mein Tag – Top 3")');
  await page.waitForSelector('.gallery .card');
  check((await page.$$('.gallery .card')).length === 3, `${tag} „Mein Tag – Top 3“ zeigt nicht drei Aufgaben`);
  // Lücken aus J: Formeln über Formeln anderer Tabellen, COUNTIF, relative Datumsfilter (zeitunabhängig geprüft)
  await page.click('.tabs button:has-text("Projekte")');
  await page.click('.view-tab:has-text("Alle Projekte")');
  check(await appears(page, '.grid th:has-text("ƒ Höchster Risikowert")'), `${tag} Spalte „Höchster Risikowert“ fehlt`);
  check(await appears(page, '.grid tbody tr:has-text("Standortkonsolidierung Nord"):has(td.num:text-is("9"))'), `${tag} MAX über Formel der RAID-Tabelle falsch`);
  await page.click('.tabs [data-dashboard-id]:has-text("Executive Cockpit")');
  check(await appears(page, '.widget:has(h3:text-is("Überfällige Aufgaben")) .kpi-value'), `${tag} Kennzahl mit relativem Datumsfilter fehlt`);
  await page.click('[data-role="mode-studio"]');
  await page.click('.studio-table:has-text("Aufgaben")');
  await page.click('[data-sub="views"]');
  await page.click('.field-row[data-view-id]:has-text("Überfällig") button:has-text("Bearbeiten")');
  check(await appears(page, 'dialog .cond-row [data-role="rel-days"]'), `${tag} Baukasten zeigt relatives Datum nicht`);
  check((await page.$eval('dialog .cond-row select[data-role="date-mode"]', (e) => e.value)) === 'rel', `${tag} relatives Datum nicht als „heute ± Tage“ erkannt`);
  await page.fill('dialog .cond-row [data-role="rel-days"]', '-3');
  check(await appears(page, 'dialog .cond-row .meta:text-is("heute − 3 Tage")'), `${tag} Anzeige „heute − 3 Tage“ fehlt`);
  await page.click('dialog button:has-text("Abbrechen")');
  await page.click('[data-role="mode-data"]');

  // ---------- Stufe K1: interaktive HTML-Apps (isoliert, Zustand in CUONG OS) ----------
  const TOOL = `<!doctype html><html><head><title>Zähler-Tool</title><script src="https://cdn.example.org/lib.js"></script></head><body>
<p id="n">0</p><button id="plus" onclick="inc()">+1</button><p id="probe"></p>
<script>
let n = Number(localStorage.getItem('zaehler') || 0); document.getElementById('n').textContent = n;
function inc() { n++; localStorage.zaehler = String(n); document.getElementById('n').textContent = n; }
const out = [];
out.push('origin:' + self.origin);
try { out.push('parent:' + (top.document ? 'offen' : '?')); } catch { out.push('parent:blockiert'); }
try { indexedDB.open('x'); out.push('idb:offen'); } catch { out.push('idb:blockiert'); }
fetch('https://example.org/').then(() => { out.push('net:offen'); show(); }, () => { out.push('net:blockiert'); show(); });
function show() { document.getElementById('probe').textContent = out.join(' '); }
</script></body></html>`;
  const [chooserHtml] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="html-import"]')]);
  await chooserHtml.setFiles({ name: 'zaehler.html', mimeType: 'text/html', buffer: Buffer.from(TOOL) });
  check(await appears(page, '[data-role="html-link"]:has-text("Zähler-Tool")'), `${tag} HTML-App nicht eingelesen`);
  check(await appears(page, '[data-role="html-notes"]:has-text("blockiert")'), `${tag} Hinweis auf blockierte externe Inhalte fehlt`);
  const tool = page.frameLocator('iframe.html-frame');
  await tool.locator('#plus').click();
  await tool.locator('#plus').click();
  check((await tool.locator('#n').textContent()) === '2', `${tag} HTML-App reagiert nicht`);
  check(await tool.locator('#probe:has-text("net:blockiert")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} Netzwerkprobe der HTML-App fehlt`);
  const probe = await tool.locator('#probe').textContent();
  const isolated = probe.includes('origin:null') && probe.includes('parent:blockiert') && probe.includes('net:blockiert');
  if (!isolated) console.error(`${tag} Isolationsprobe: ${probe}`);
  check(isolated, `${tag} HTML-App nicht isoliert`);
  await page.waitForTimeout(600); // Zustand wird gebündelt gespeichert
  await page.reload();
  await page.waitForSelector('body[data-ready="true"]');
  await page.click('[data-role="html-link"]:has-text("Zähler-Tool")');
  check(await page.frameLocator('iframe.html-frame').locator('#n:text-is("2")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} Zustand der HTML-App nach Neuladen verloren`);
  check(await appears(page, '[data-role="html-meta"]:has-text("gespeicherter Zustand")'), `${tag} gespeicherter Zustand nicht angezeigt`);
  // Stufe K2a: Probleme beim Ausführen werden angezeigt; fehlende Bibliothek als Datei nachreichen
  check(await appears(page, '[data-role="html-diag"]:has-text("Externe Datei blockiert: https://cdn.example.org/lib.js")'), `${tag} blockierte externe Datei nicht als Problem angezeigt`);
  const [chooserLib] = await Promise.all([page.waitForEvent('filechooser'), page.click('button:has-text("Dateien ergänzen")')]);
  await chooserLib.setFiles({ name: 'lib.js', mimeType: 'text/javascript', buffer: Buffer.from('window.LIB_OK = true;') });
  check(await appears(page, '.toast:has-text("1 Datei eingebettet – Fassung 2")'), `${tag} Datei nicht eingebettet`);
  check(await page.frameLocator('iframe.html-frame').locator('#n:text-is("2")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} Zustand nach Einbetten verloren`);
  check(!(await page.$('[data-role="html-diag"]:has-text("cdn.example.org/lib.js")')), `${tag} eingebettete Datei weiter als blockiert gemeldet`);

  // Stufe K2a: App aus mehreren Dateien (HTML + Skript + Stil, Windows-1252) in einem Schritt einlesen
  const MULTI = Buffer.concat([Buffer.from('<!doctype html><html><head><meta charset="windows-1252"><title>Mehrteilig</title><link rel="stylesheet" href="css/stil.css"></head><body><p id="t">Gr'), Buffer.from([0xfc, 0xdf]), Buffer.from('e</p><p id="js"></p><script src="js/app.js"></script></body></html>')]);
  const [chooserMulti] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="html-import"]')]);
  await chooserMulti.setFiles([
    { name: 'index.html', mimeType: 'text/html', buffer: MULTI },
    { name: 'app.js', mimeType: 'text/javascript', buffer: Buffer.from("document.getElementById('js').textContent = 'Skript läuft';") },
    { name: 'stil.css', mimeType: 'text/css', buffer: Buffer.from('#t { color: rgb(1, 2, 3); }') },
  ]);
  const multi = page.frameLocator('iframe.html-frame');
  check(await multi.locator('#js:text-is("Skript läuft")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} Begleitskript einer mehrteiligen HTML-App läuft nicht`);
  check((await multi.locator('#t').textContent()) === 'Grüße', `${tag} Umlaute aus Windows-1252 falsch`);
  check((await multi.locator('#t').evaluate((e) => getComputedStyle(e).color)) === 'rgb(1, 2, 3)', `${tag} Begleit-Stylesheet nicht angewendet`);

  // Stufe K2b: Datenbrücke – ohne Freigabe kein Zugriff, nach Freigabe Lesen und Anlegen über window.forge
  const BRIDGE = `<!doctype html><title>Flotten-Brücke</title><p id="out">…</p><button id="add">Anlegen</button><script>
const out = document.getElementById('out');
forge.list('fahrzeuge').then((r) => { out.textContent = 'Anzahl ' + r.total; }, (e) => { out.textContent = 'Fehler ' + e.code; });
document.getElementById('add').onclick = () => forge.create('fahrzeuge', { kennzeichen: 'HT-BR 1', hersteller: 'Brücke', kraftstoff: 'elektro', kaufpreis: '1234.50' })
  .then((r) => { out.textContent = 'Angelegt ' + r.values.kennzeichen + ' ' + r.values.kraftstoff + ' ' + r.values.kaufpreis; }, (e) => { out.textContent = 'Fehler ' + e.code; });
</script>`;
  const [chooserBr] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="html-import"]')]);
  await chooserBr.setFiles({ name: 'bruecke.html', mimeType: 'text/html', buffer: Buffer.from(BRIDGE) });
  const br = () => page.frameLocator('iframe.html-frame');
  check(await br().locator('#out:text-is("Fehler bridge.not_granted")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} Datenbrücke ohne Freigabe nicht gesperrt`);
  await page.click('button:has-text("Datenzugriff")');
  await page.selectOption('dialog[data-role="html-grants-dialog"] select[aria-label="Zugriff auf Fahrzeugverwaltung · Fahrzeuge"]', 'write');
  await page.click('dialog[data-role="html-grants-dialog"] button[type="submit"]');
  check(await appears(page, '[data-role="html-meta"]:has-text("Datenzugriff auf 1 Tabelle")'), `${tag} Freigabe nicht gespeichert`);
  check(await br().locator('#out:has-text("Anzahl ")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} Datenbrücke liest nach Freigabe nicht`);
  await br().locator('#add').click();
  check(await br().locator('#out:text-is("Angelegt HT-BR 1 Elektro 1234.50")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} Datenbrücke legt keinen Eintrag an`);
  await page.click('[data-role="app-link"]:has-text("Fahrzeugverwaltung")');
  await page.click('.tabs button:has-text("Fahrzeuge")');
  await page.click('.view-tab >> nth=0');
  check(await appears(page, '.grid tbody tr:has-text("HT-BR 1")'), `${tag} über die Datenbrücke angelegter Eintrag fehlt in CUONG OS`);

  // ADR-0102: HTML-App als Reiter in einer App – erreicht die Tabellen der App ohne eigene Freigabe; Einbettung aufheben
  const EMBED = `<!doctype html><title>Übersicht</title><p id="out">…</p><script>
forge.tables().then((t) => { document.getElementById('out').textContent = 'Tabellen ' + t.length + ' ' + [...new Set(t.map((x) => x.mode))].join(','); }, (e) => { document.getElementById('out').textContent = 'Fehler ' + e.code; });
</script>`;
  const [chooserEm] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="html-import"]')]);
  await chooserEm.setFiles({ name: 'uebersicht.html', mimeType: 'text/html', buffer: Buffer.from(EMBED) });
  check(await page.frameLocator('iframe.html-frame').locator('#out:text-is("Tabellen 0 ")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} HTML-App vor dem Einbetten hat Datenzugriff`);
  await page.click('[data-role="html-embed"]');
  await page.selectOption('[data-role="html-embed-app"]', { label: 'Fahrzeugverwaltung' });
  await page.fill('[data-role="html-embed-label"]', 'Übersicht-Reiter');
  await page.click('[data-role="html-embed-save"]');
  check(await appears(page, '[data-role="html-tab"]:has-text("Übersicht-Reiter")'), `${tag} HTML-App erscheint nicht als Reiter der App`);
  await page.click('[data-role="html-tab"]:has-text("Übersicht-Reiter")');
  check(await page.frameLocator('.view-html iframe.html-frame').locator('#out:text-matches("^Tabellen [1-9][0-9]* write$")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} eingebettete HTML-App erreicht die Tabellen der App nicht`);
  check(!(await page.$('.toolbar:not([hidden]) .search')), `${tag} Suchleiste im HTML-Reiter sichtbar`);
  await page.click('[data-role="html-link"]:has-text("Übersicht")');
  check(await appears(page, '[data-role="html-embedded"]:has-text("Fahrzeugverwaltung")'), `${tag} Hinweis auf die Einbettung fehlt`);
  await page.click('[data-role="html-embed"]');
  await page.selectOption('[data-role="html-embed-app"]', '');
  await page.click('[data-role="html-embed-save"]');
  check(await appears(page, '.toast:has-text("Einbettung aufgehoben")') && !(await page.$('[data-role="html-embedded"]')), `${tag} Einbettung nicht aufgehoben`);

  // Studio-3.0-Kompatibilität: Module erwarten synchron parent.ForgeLeadership (read/write)
  const STUDIO3 = `<!doctype html><title>Studio-Modul</title><p id="v"></p><button id="w" onclick="parent.ForgeLeadership.write({ n: (parent.ForgeLeadership.read() || { n: 0 }).n + 1 }, null); show()">+</button>
<script>function show() { document.getElementById('v').textContent = String((parent.ForgeLeadership.read() || { n: 0 }).n); } show();</script>`;
  const [chooserS3] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="html-import"]')]);
  await chooserS3.setFiles({ name: 'modul.html', mimeType: 'text/html', buffer: Buffer.from(STUDIO3) });
  await page.frameLocator('iframe.html-frame').locator('#w').click();
  await page.waitForTimeout(600);
  await page.click('button:has-text("Neu starten")');
  check(await page.frameLocator('iframe.html-frame').locator('#v:text-is("1")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} Studio-3.0-Modul: Daten über parent.ForgeLeadership nicht gespeichert`);

  // Stufe K1b: Studio-3.0-Modul in CUONG-OS-App umwandeln und ablösen
  const MODUL = `<!doctype html><title>Mini-OS</title><button id="seed">Daten anlegen</button><script>
(()=>{const F=(key,label,type='text',options=null)=>({key,label,type,options}),project=F('projectId','Projekt','ref','projects');
const schemas={projects:{label:'Projekte',fields:[F('name','Projektname'),F('health','Status','select',['Grün','Gelb','Rot']),F('budget','Budget EUR','number')]},
tasks:{label:'Aufgaben',fields:[F('title','Titel'),project,F('top3','Top 3','checkbox')]}};
document.getElementById('seed').onclick=()=>parent.ForgeLeadership.write({version:4,projects:[{id:'p1',name:'Portal',health:'Rot',budget:1500}],tasks:[{id:'t1',title:'Konzept',projectId:'p1',top3:true}]},null);
})();</script>`;
  const [chooserMod] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="html-import"]')]);
  await chooserMod.setFiles({ name: 'mini-os.html', mimeType: 'text/html', buffer: Buffer.from(MODUL) });
  await page.frameLocator('iframe.html-frame').locator('#seed').click();
  await page.waitForTimeout(600);
  await page.click('[data-role="html-convert"]');
  check(await appears(page, '[data-role="html-convert-dialog"] td:text-is("Aufgaben")'), `${tag} Umwandlungsvorschau fehlt`);
  check(await appears(page, '[data-role="html-convert-dialog"] .field-label:has-text("Daten übernehmen (2 Einträge)")'), `${tag} Vorschau zählt die gespeicherten Daten nicht`);
  await page.fill('#convert-name', 'Mini OS');
  await page.click('[data-role="html-convert-dialog"] button[type="submit"]');
  check(await appears(page, '[data-role="app-link"].active:has-text("Mini OS")'), `${tag} umgewandelte App nicht geöffnet`);
  await page.click('.tabs button:has-text("Aufgaben")');
  check(await appears(page, '.grid tbody tr:has-text("Konzept"):has-text("Portal")'), `${tag} Daten/Verknüpfung nicht übernommen`);
  check(await appears(page, '[data-role="html-link"]:has-text("Mini-OS · abgelöst")'), `${tag} HTML-App nicht als abgelöst markiert`);
  await page.click('[data-role="html-link"]:has-text("Mini-OS")');
  check(await appears(page, '[data-role="html-archived"]:has-text("Mini OS")'), `${tag} Hinweis „abgelöst“ fehlt`);
  check(!(await page.$('[data-role="html-convert"]')), `${tag} abgelöste HTML-App bietet erneut Umwandlung an`);

  // Stufe K1c: allgemeine HTML-Datei (Formular + Liste im localStorage) umwandeln
  const TODO = `<!doctype html><title>Meine Todos</title><h2>Neue Aufgabe</h2>
<form id="f"><label>Titel <input name="titel" required></label><label for="d">Fällig am</label><input id="d" type="date">
<label>Priorität <select id="p"><option value="">Bitte wählen</option><option>Hoch</option><option>Niedrig</option></select></label>
<label><input type="checkbox" id="e"> Erledigt</label><button>Speichern</button></form>
<script>
const items = JSON.parse(localStorage.getItem('todos') || '[]');
document.getElementById('f').addEventListener('submit', (ev) => { ev.preventDefault();
  items.push({ titel: document.querySelector('[name=titel]').value, faellig: document.getElementById('d').value, prioritaet: document.getElementById('p').value, erledigt: document.getElementById('e').checked });
  localStorage.setItem('todos', JSON.stringify(items)); });
</script>`;
  const [chooserTodo] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="html-import"]')]);
  await chooserTodo.setFiles({ name: 'todos.html', mimeType: 'text/html', buffer: Buffer.from(TODO) });
  const todo = page.frameLocator('iframe.html-frame');
  for (const [t, d, pr] of [['Steuer', '2026-12-20', 'Hoch'], ['Reifen', '2026-12-05', 'Niedrig']]) {
    await todo.locator('[name=titel]').fill(t);
    await todo.locator('#d').fill(d);
    await todo.locator('#p').selectOption(pr);
    await todo.locator('button:has-text("Speichern")').click();
  }
  await page.waitForTimeout(600);
  await page.click('[data-role="html-convert"]');
  check(await appears(page, '[data-role="convert-candidates"] li:has-text("Neue Aufgabe – Formular – entspricht wohl „Todos“")'), `${tag} Formular nicht erkannt oder Doppel nicht erkannt`);
  check(await appears(page, '[data-role="convert-candidates"] li:has-text("Todos – gespeicherte Daten: todos (2)")'), `${tag} gespeicherte Liste nicht erkannt`);
  check(await appears(page, '[data-role="convert-candidates"] li:has-text("Fällig am (Datum)"):has-text("Priorität (Auswahl)"):has-text("Erledigt (Ja/Nein)")'), `${tag} Feldtypen des Formulars falsch`);
  check(await appears(page, '[data-role="convert-candidates"] li:has-text("gespeicherte Daten"):has-text("Priorität (Auswahl)")'), `${tag} gespeicherte Liste übernimmt Typ des Formularfelds nicht`);
  check(!(await page.isChecked('[data-role="convert-candidates"] li:has-text("Neue Aufgabe – Formular") input')), `${tag} Formular-Doppel der gespeicherten Liste vorausgewählt`);
  await page.fill('#convert-name', 'Todos CUONG OS');
  await page.click('[data-role="html-convert-dialog"] button[type="submit"]');
  check(await appears(page, '[data-role="app-link"].active:has-text("Todos CUONG OS")'), `${tag} allgemeine Umwandlung: App nicht angelegt`);
  check(await appears(page, '.grid tbody tr:has-text("Steuer"):has-text("20.12.2026")'), `${tag} allgemeine Umwandlung: Daten fehlen oder Datum falsch`);
  check((await page.$$('.tabs button')).length === 1, `${tag} abgewählter Kandidat wurde trotzdem angelegt`);

  // Angriffsprobe: fremde Herkunft bettet cuong-os.html#forge-runner OHNE Sandbox ein → kein Runner-Modus, kein fremder Code
  const evil = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><body><iframe id="f" src="${url}#forge-runner"></iframe><script>
      window.got = [];
      addEventListener('message', (e) => window.got.push(e.data && e.data.type));
      setTimeout(() => document.getElementById('f').contentWindow.postMessage({ type: 'forge:load', html: '<script>parent.postMessage({ type: "pwned" }, "*")<\\/script>', state: {} }, '*'), 1500);
    </script></body>`);
  }).listen(0);
  const attacker = await ctx.newPage();
  await attacker.goto(`http://127.0.0.1:${evil.address().port}/`);
  await attacker.waitForTimeout(3000);
  const got = await attacker.evaluate(() => globalThis.got);
  const runnerInactive = !got.includes('forge:ready') && !got.includes('pwned');
  if (!runnerInactive) console.error(`${tag} Angreiferseite erhielt: ${JSON.stringify(got)}`);
  check(runnerInactive, `${tag} Runner ohne Sandbox aktiv`);
  await attacker.close();
  evil.close();

  // ---------- Neue App ----------
  await page.click('[data-role="new-app"]');
  await page.fill('#new-app-name', 'Haushalt');
  await page.click('dialog button:has-text("Anlegen")');
  check(await appears(page, '[data-role="app-link"]:has-text("Haushalt")'), `${tag} neue App nicht in der Navigation`);
  check(await appears(page, '.studio-table:has-text("Einträge")'), `${tag} neue App nicht im Studio geöffnet`);
  await page.click('[data-role="mode-data"]');
  check(await appears(page, 'text=Noch keine Einträge.'), `${tag} neue App ohne Datenansicht`);

  // ---------- Studio: Verknüpfung über die Oberfläche anlegen und nutzen ----------
  await page.click('[data-role="mode-studio"]');
  await page.click('button:has-text("+ Tabelle")');
  await page.fill('dialog input', 'Kategorien');
  // Der Dialog sperrt das Studio, bis die Tabelle gespeichert ist – sonst träfe „+ Feld hinzufügen“ danach die falsche Tabelle
  const holds = await page.evaluate(() => {
    const d = [...document.querySelectorAll('dialog[open]')].find((x) => x.textContent.includes('Neue Tabelle'));
    d.querySelector('button[type="submit"]').click();
    return d.open;
  });
  check(holds, `${tag} Studio: Dialog „Neue Tabelle“ schließt vor dem Speichern`);
  await page.click('.studio-table:has-text("Einträge")');
  await page.click('button:has-text("+ Feld hinzufügen")');
  await page.fill('dialog >> label:has-text("Bezeichnung") >> xpath=following-sibling::input', 'Kategorie');
  await page.selectOption('dialog >> label:has-text("Typ") >> xpath=following-sibling::select', 'reference');
  await page.selectOption('dialog >> label:has-text("Verknüpft mit Tabelle") >> xpath=following-sibling::select', { label: 'Kategorien' });
  await page.click('dialog button[type="submit"]');
  await page.click('button:has-text("Veröffentlichen …")');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("Revision 2 veröffentlicht")'), `${tag} Verknüpfung im Studio nicht veröffentlicht`);
  await page.click('[data-role="relations"]');
  check(await appears(page, 'svg.rel-graph .rel-edge'), `${tag} Beziehungsdesigner zeigt keine Verknüpfung`);
  check((await page.$$('svg.rel-graph .rel-card')).length === 2, `${tag} Beziehungsdesigner: falsche Anzahl Tabellen`);
  await page.click('[data-role="mode-data"]');
  await page.click('.tabs button:has-text("Kategorien")');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Name") >> xpath=following-sibling::input', 'Lebensmittel');
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('.grid tbody tr:has-text("Lebensmittel")');
  await page.click('.tabs button:has-text("Einträge")');
  // erst nach dem Wechsel „+ Neu“ drücken – sonst öffnet bei langsamem Rechner noch der Dialog von „Kategorien“
  await page.waitForSelector('.tabs button[aria-current="true"]:has-text("Einträge")');
  await page.waitForSelector('text=Noch keine Einträge.');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Titel") >> xpath=following-sibling::input', 'Wocheneinkauf');
  await page.selectOption('dialog >> label:has-text("Kategorie") >> xpath=following-sibling::select', { label: 'Lebensmittel' });
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.grid tbody tr:has-text("Wocheneinkauf"):has-text("Lebensmittel")'), `${tag} Verknüpfung in neuer App nicht angezeigt`);

  // ADR-0057: n:m-Verknüpfung im Studio anlegen (mehrere Einträge), im Formular per Chips wählen, in der Liste mit Namen zeigen
  await page.click('.tabs button:has-text("Kategorien")');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Name") >> xpath=following-sibling::input', 'Haushaltswaren');
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('.grid tbody tr:has-text("Haushaltswaren")');
  await page.click('[data-role="mode-studio"]');
  await page.click('.studio-table:has-text("Einträge")');
  await page.click('button:has-text("+ Feld hinzufügen")');
  await page.fill('dialog >> label:has-text("Bezeichnung") >> xpath=following-sibling::input', 'Schlagworte');
  await page.selectOption('dialog >> label:has-text("Typ") >> xpath=following-sibling::select', 'reference');
  await page.selectOption('dialog >> label:has-text("Verknüpft mit Tabelle") >> xpath=following-sibling::select', { label: 'Kategorien' });
  await page.selectOption('[data-role="reference-cardinality"]', 'many');
  await page.fill('dialog >> label:has-text("Rückwärtsfeld") >> xpath=following-sibling::input', 'Verschlagwortet');
  await page.click('dialog button[type="submit"]');
  await page.click('button:has-text("Veröffentlichen …")');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("Revision 3 veröffentlicht")'), `${tag} n:m-Verknüpfung nicht veröffentlicht`);
  await page.click('[data-role="mode-data"]');
  await page.click('.tabs button:has-text("Einträge")');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Titel") >> xpath=following-sibling::input', 'Großeinkauf');
  await page.click('dialog fieldset.multi-ref label.chip:has-text("Lebensmittel")');
  await page.click('dialog fieldset.multi-ref label.chip:has-text("Haushaltswaren")');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.grid tbody tr:has-text("Großeinkauf"):has-text("Lebensmittel"):has-text("Haushaltswaren")'), `${tag} n:m-Verknüpfung nicht mit beiden Namen angezeigt`);
  await page.click('.grid tbody tr:has-text("Großeinkauf")');
  check(await page.isChecked('dialog fieldset.multi-ref label.chip:has-text("Lebensmittel") input') && await page.isChecked('dialog fieldset.multi-ref label.chip:has-text("Haushaltswaren") input'), `${tag} n:m-Auswahl im Formular nicht erhalten`);
  await page.click('dialog fieldset.multi-ref label.chip:has-text("Lebensmittel")');
  await page.click('dialog button[type="submit"]');
  check(await page.locator('.grid tbody tr:has-text("Großeinkauf"):has-text("Lebensmittel")').waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false), `${tag} n:m-Verknüpfung lässt sich nicht entfernen`);

  // Stufe A2: App löschen – nur mit Namen als Bestätigung, vorher Schnappschuss, danach weg
  await page.click('[data-role="mode-studio"]');
  await page.click('[data-role="app-delete"]');
  const dd = 'dialog[data-role="app-delete-dialog"]';
  await page.fill(`${dd} input[aria-label="Name der App zur Bestätigung"]`, 'Haus');
  check(await page.isDisabled(`${dd} button[type="submit"]`), `${tag} Löschen ohne vollständigen Namen möglich`);
  await page.fill(`${dd} input[aria-label="Name der App zur Bestätigung"]`, 'Haushalt');
  await page.click(`${dd} button[type="submit"]`);
  check(await appears(page, '.toast:has-text("App „Haushalt“ gelöscht")'), `${tag} App nicht gelöscht`);
  check(await appears(page, '.nexus') && !(await page.$('[data-role="app-link"]:has-text("Haushalt")')), `${tag} gelöschte App noch in der Navigation`);
  await page.click('[data-role="settings-link"]');
  check(await appears(page, '[data-role="snapshot"]:has-text("Vor dem Löschen der App „Haushalt“")'), `${tag} Schnappschuss vor dem Löschen fehlt`);
  await page.click('[data-role="nexus-link"]');

  // ADR-0051: Automation im Studio anlegen (angelegt → Feld setzen), veröffentlichen, wirkt beim Anlegen, steht im Protokoll
  await openApp();
  await page.click('[data-role="mode-studio"]');
  await page.click('[data-role="studio-automations"]');
  await page.click('[data-role="automation-add"]');
  await page.fill('form[data-role="automation-dialog"] input[type="text"] >> nth=0', 'Hersteller vorbelegen');
  await page.selectOption('[data-role="automation-trigger"]', 'record_created');
  await page.click('[data-role="automation-add-set"]');
  await page.selectOption('.action-box .assign-row select[aria-label="Feld"]', { label: 'Hersteller' }); // „Modell“ ist hier schon eine Ganzzahl
  await page.fill('.action-box .assign-value input', 'Automatisch');
  await page.click('form[data-role="automation-dialog"] button[type="submit"]');
  check(await appears(page, '[data-role="automations"] .field-row:has-text("Hersteller vorbelegen"):has-text("Neuer Eintrag in „Fahrzeuge“")'), `${tag} Automation nicht angelegt`);
  await page.click('button:has-text("Veröffentlichen …")');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("veröffentlicht")'), `${tag} Automation nicht veröffentlicht`);
  await page.click('[data-role="mode-data"]');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'HH-AU 1');
  await page.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Ford');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.grid tbody tr:has-text("HH-AU 1"):has-text("Automatisch")'), `${tag} Automation wirkt beim Anlegen nicht`);
  await page.click('[data-role="mode-studio"]');
  await page.click('[data-role="studio-automations"]');
  check(await appears(page, '[data-role="automation-runs"] .run.ok:has-text("Hersteller vorbelegen"):has-text("HH-AU 1")'), `${tag} Lauf der Automation fehlt im Protokoll`);
  // ADR-0092: Probelauf zeigt die Wirkung auf die letzten Einträge, ändert nichts
  const runsBeforePreview = await page.locator('[data-role="automation-runs"] .run').count();
  await page.click('[data-role="automations"] .field-row:has-text("Hersteller vorbelegen") [data-role="automation-preview"]');
  check(await appears(page, 'dialog [data-role="automation-preview-dialog"]:has-text("Von den letzten")'), `${tag} Probelauf: Dialog fehlt`);
  check(await appears(page, 'dialog [data-role="automation-preview-dialog"] .preview-record:has-text("HH-AU 1"):has-text("Hersteller: bleibt Automatisch")'), `${tag} Probelauf: Wirkung auf den Eintrag fehlt`);
  check(await appears(page, 'dialog [data-role="automation-preview-dialog"]:has-text("nichts wurde geändert")'), `${tag} Probelauf: Hinweis „nichts geändert“ fehlt`);
  await page.click('dialog [data-role="automation-preview-dialog"] button:has-text("Schließen")');
  check((await page.locator('[data-role="automation-runs"] .run').count()) === runsBeforePreview, `${tag} Probelauf hat einen Lauf protokolliert`);

  // ADR-0071: „Datum erreicht“ (Kaufdatum ist heute) → Hinweis und Wert rechnen; Hinweis unter „Hinweise“, „Öffnen“ zeigt den Eintrag
  await page.click('[data-role="mode-data"]');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'HH-AU 2');
  await page.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'VW');
  await page.fill('dialog >> label:has-text("Kaufdatum") >> xpath=following-sibling::input', today);
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.grid tbody tr:has-text("HH-AU 2")'), `${tag} Eintrag für „Datum erreicht“ nicht angelegt`);
  await page.click('[data-role="mode-studio"]');
  await page.click('[data-role="studio-automations"]');
  await page.click('[data-role="automation-add"]');
  await page.fill('form[data-role="automation-dialog"] input[type="text"] >> nth=0', 'Jahrestag');
  await page.selectOption('[data-role="automation-trigger"]', 'date_reached');
  await page.selectOption('[data-role="automation-date-field"]', { label: 'Kaufdatum' });
  await page.selectOption('[data-role="automation-date-when"]', 'on');
  await page.fill('form[data-role="automation-dialog"] input[type="time"]', '23:59'); // nicht vom Minutentakt, nur von Hand
  await page.click('[data-role="automation-add-notify"]');
  await page.fill('[data-role="automation-notify-message"]', 'Jahrestag prüfen');
  await page.click('[data-role="automation-add-set"]');
  await page.selectOption('.action-box[data-action="set_fields"] .assign-row select[aria-label="Feld"]', { label: 'Hersteller' });
  await page.selectOption('.action-box[data-action="set_fields"] .assign-row select[aria-label="Quelle"]', 'formula');
  await page.fill('[data-role="automation-formula"]', '[Hersteller] & " (geprüft)"');
  await page.click('form[data-role="automation-dialog"] button[type="submit"]');
  check(await appears(page, '[data-role="automations"] .field-row:has-text("Jahrestag"):has-text("„Kaufdatum“ ist heute"):has-text("Hinweis „Jahrestag prüfen“")'), `${tag} Automation „Datum erreicht“ nicht angelegt`);
  await page.click('button:has-text("Veröffentlichen …")');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("veröffentlicht")'), `${tag} Automation „Datum erreicht“ nicht veröffentlicht`);
  await page.click('[data-role="automations"] .field-row:has-text("Jahrestag") [data-role="automation-run"]');
  check(await appears(page, '[data-role="automation-runs"] .run.ok:has-text("Jahrestag"):has-text("1× Felder gesetzt, 1× Hinweis")'), `${tag} „Datum erreicht“ hat den Eintrag nicht bearbeitet`);
  await page.click('[data-role="mode-data"]');
  check(await appears(page, '.grid tbody tr:has-text("HH-AU 2"):has-text("Automatisch (geprüft)")'), `${tag} Automation: Wert nicht berechnet`);
  check(await appears(page, '[data-role="notices-count"]:has-text("1")'), `${tag} Hinweise: Zahl der ungelesenen fehlt`);
  await page.click('[data-role="notices"]');
  check(await appears(page, 'dialog[data-role="notices-dialog"] [data-role="notice"].unread:has-text("Jahrestag prüfen"):has-text("HH-AU 2")'), `${tag} Hinweise: Hinweis der Automation fehlt`);
  await page.click('dialog[data-role="notices-dialog"] [data-role="notice-open"]');
  check(await appears(page, 'dialog[open] >> label:has-text("Kennzeichen") >> xpath=following-sibling::input[@value="HH-AU 2"]') || (await page.inputValue('dialog[open] >> label:has-text("Kennzeichen") >> xpath=following-sibling::input').catch(() => '')) === 'HH-AU 2', `${tag} Hinweise: „Öffnen“ zeigt den Eintrag nicht`);
  await page.keyboard.press('Escape');
  check(await page.locator('[data-role="notices-count"]').isHidden(), `${tag} Hinweise: nach dem Öffnen nicht gelesen`);

  // ADR-0093: Freigabe – „Hersteller vorbelegen“ wartet nach dem Anlegen auf Bestätigung, „Freigeben“ führt aus
  await page.click('[data-role="mode-studio"]');
  await page.click('[data-role="studio-automations"]');
  await page.click('[data-role="automations"] .field-row:has-text("Hersteller vorbelegen") button:has-text("Bearbeiten")');
  await page.check('[data-role="automation-approval"]');
  await page.click('form[data-role="automation-dialog"] button[type="submit"]');
  check(await appears(page, '[data-role="automations"] .field-row:has-text("Hersteller vorbelegen"):has-text("mit Freigabe")'), `${tag} Freigabe: Automation nicht als „mit Freigabe“ markiert`);
  await page.click('button:has-text("Veröffentlichen …")');
  await page.click('dialog button:has-text("Jetzt veröffentlichen")');
  check(await appears(page, '.toast:has-text("veröffentlicht")'), `${tag} Freigabe: nicht veröffentlicht`);
  await page.click('[data-role="mode-data"]');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'HH-AU 3');
  await page.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Opel');
  await page.click('dialog button[type="submit"]');
  check(await appears(page, '.grid tbody tr:has-text("HH-AU 3"):has-text("Opel")'), `${tag} Freigabe: Automation wirkte ohne Bestätigung`);
  await page.click('[data-role="notices"]');
  check(await appears(page, 'dialog[data-role="notices-dialog"] [data-role="approval"]:has-text("Hersteller vorbelegen"):has-text("HH-AU 3")'), `${tag} Freigabe: wartender Lauf fehlt unter „Hinweise“`);
  await page.click('dialog[data-role="notices-dialog"] [data-role="approval-approve"]');
  check(await appears(page, '.toast:has-text("Freigegeben: 1× Felder gesetzt")'), `${tag} Freigabe: Lauf nicht ausgeführt`);
  check(await appears(page, 'dialog[data-role="notices-dialog"]') && !(await page.$('dialog[data-role="notices-dialog"] [data-role="approval"]')), `${tag} Freigabe: Lauf wartet nach dem Freigeben noch`);
  await page.keyboard.press('Escape');
  await page.click('[data-role="mode-studio"]');
  await page.click('[data-role="studio-automations"]');
  check(await appears(page, '[data-role="automation-runs"] .run.ok:has-text("Hersteller vorbelegen"):has-text("Freigegeben")'), `${tag} Freigabe: Lauf fehlt im Protokoll`);
  await page.click('[data-role="mode-data"]');
  check(await appears(page, '.grid tbody tr:has-text("HH-AU 3"):has-text("Automatisch")'), `${tag} Freigabe: Wert nach dem Freigeben nicht gesetzt`);
  await page.click('[data-role="nexus-link"]');

  // ADR-0058: Vorlage „Life OS“ aus der Galerie – zwölf Lebensbereiche, Scorecard, n:m-Lebensbereiche im Ziel, Good-Time-Abschnitt nur bei passendem Typ
  await page.click('[data-role="new-app"]');
  await page.fill('#new-app-name', 'Mein Leben');
  await page.click('dialog .template-card[data-template="Life OS"] button:has-text("Verwenden")');
  check(await appears(page, '[data-role="app-link"]:has-text("Mein Leben")'), `${tag} Life OS nicht angelegt`);
  check(await appears(page, '.tabs [data-dashboard-id]:has-text("Scorecard")'), `${tag} Life-OS-Scorecard fehlt`);
  check(await appears(page, '[data-role="lifeos-scorecard"] .lo-pillar[data-pillar="Liebe"] .lo-area:has-text("Familie")'), `${tag} Life-OS-Cockpit nicht als Startseite`);
  await page.click('.tabs button:has-text("Lebensbereiche")');
  await page.click('.viewbar button:has-text("Alle Lebensbereiche")');
  check(await appears(page, '.grid tbody tr:has-text("Freunde & Gemeinschaft")') && (await page.locator('.grid tbody tr').count()) === 12, `${tag} Life OS ohne die zwölf Lebensbereiche`);
  await page.click('.tabs button:has-text("Ziele")');
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Titel") >> xpath=following-sibling::input', 'Halbmarathon laufen');
  await page.click('dialog fieldset.multi-ref label.chip:has-text("Körperliche Gesundheit")');
  await page.click('dialog fieldset.multi-ref label.chip:has-text("Energie & Erholung")');
  await page.click('dialog button[type="submit"]');
  await page.click('.viewbar button:has-text("Alle Ziele")');
  check(await appears(page, '.grid tbody tr:has-text("Halbmarathon laufen"):has-text("Körperliche Gesundheit"):has-text("Energie & Erholung")'), `${tag} Life-OS-Ziel ohne mehrere Lebensbereiche`);
  await page.click('.tabs button:has-text("Journal")');
  await page.click('.toolbar button:has-text("+ Neu")');
  // Sichtbarkeit der Abschnitte wird nach dem Öffnen ausgewertet – kurz warten, bis der Dialog seinen Endzustand hat
  await page.waitForSelector('dialog[open] .form-section');
  const aeiouHidden = await page.locator('dialog .form-section:has-text("AEIOU")').waitFor({ state: "hidden", timeout: 3000 }).then(() => true, () => false);
  check(aeiouHidden, `${tag} Good-Time-Abschnitt bei Reflexion sichtbar`);
  await page.selectOption('dialog >> label:has-text("Typ") >> xpath=following-sibling::select', { label: 'Good Time' });
  check(await appears(page, 'dialog .form-section:has-text("AEIOU")'), `${tag} Good-Time-Abschnitt erscheint nicht`);
  await page.keyboard.press('Escape');
  // ADR-0059: Cockpit – über „Bewerten“ eine Bewertung erfassen; Gesamtwert aus der letzten Bewertung, als unvollständig gekennzeichnet
  await page.click('[data-role="lifeos-tab"]');
  await page.click('[data-role="lifeos-scorecard"] .lo-area:has-text("Körperliche Gesundheit") [data-role="lifeos-assess"]');
  await page.fill('dialog >> label:has-text("Zufriedenheit") >> xpath=following-sibling::input', '72');
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('dialog', { state: 'hidden' });
  await page.click('[data-role="lifeos-tab"]');
  check(await appears(page, '[data-role="lifeos-scorecard"] .lo-overall:has-text("72 (unvollständig: 1 von 12)")'), `${tag} Cockpit zeigt die Bewertung nicht als Gesamtwert`);
  check(await appears(page, '[data-role="lifeos-scorecard"] .lo-area:has-text("Körperliche Gesundheit") .lo-area-score:text-is("72")'), `${tag} Cockpit zeigt die letzte Bewertung des Bereichs nicht`);
  await page.click('[data-role="lifeos-reviews"] li[data-cadence="woche"] [data-role="lifeos-review"]');
  await page.waitForSelector('dialog >> label:has-text("Titel")');
  check((await page.inputValue('dialog >> label:has-text("Titel") >> xpath=following-sibling::input')).startsWith('Wochenreview') && (await page.locator('dialog >> label:has-text("Rhythmus") >> xpath=following-sibling::select').evaluate((s) => s.selectedOptions[0]?.textContent)) === 'Wöchentlich', `${tag} Review aus dem Cockpit nicht vorbelegt`);
  await page.keyboard.press('Escape');
  // ADR-0103: Affirmationen einrichten; eingebettete Karten-Seite liefert Karten und zieht die erste des Tages; Cockpit zeigt Tageskarte und Verlauf
  await page.click('[data-role="lifeos-tab"]');
  await page.click('[data-role="lifeos-affirmations-setup"]');
  await page.click('dialog[open] button:has-text("Einrichten")');
  check(await appears(page, '.tabs button:has-text("Gezogene Karten")') && await appears(page, '[data-role="lifeos-affirmations"]:has-text("Noch keine aktive Karte")'), `${tag} Affirmationen nicht eingerichtet`);
  const CARDS = `<!doctype html><title>Affirmationen</title><p id="out">…</p><button id="seed">Karten</button><script>
document.getElementById('seed').onclick = async () => { try {
  for (const [nummer, affirmation] of [[1, 'Ich bin ruhig.'], [2, 'Ich wachse.']]) await forge.create('affirmationen', { nummer, affirmation, kategorie: 'Ruhe & Präsenz' });
  document.getElementById('out').textContent = 'fertig'; } catch (e) { document.getElementById('out').textContent = e.message; } };
</script>`;
  const [chooserAf] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-role="html-import"]')]);
  await chooserAf.setFiles({ name: 'karten.html', mimeType: 'text/html', buffer: Buffer.from(CARDS) });
  await page.click('[data-role="html-embed"]');
  await page.selectOption('[data-role="html-embed-app"]', { label: 'Mein Leben' });
  await page.click('[data-role="html-embed-save"]');
  await page.click('[data-role="lifeos-affirmations"] button:has-text("Karten öffnen")');
  await page.frameLocator('.view-html iframe.html-frame').locator('#seed').click();
  check(await page.frameLocator('.view-html iframe.html-frame').locator('#out:text-is("fertig")').waitFor({ timeout: 5000 }).then(() => true, () => false), `${tag} Karten-Seite schreibt keine Karten`);
  await page.click('[data-role="lifeos-tab"]');
  await page.click('[data-role="lifeos-draw"]');
  check(await appears(page, '[data-role="lifeos-day-card"]:text-matches("^Ich (bin ruhig|wachse)\\\\.$")') && !(await page.$('[data-role="lifeos-draw"]')), `${tag} Tageskarte fehlt im Cockpit`);
  await page.click('[data-role="lifeos-affirmations"] button:has-text("Verlauf öffnen")');
  check(await appears(page, '.grid tbody tr:has-text("Tageskarte")') && (await page.locator('.grid tbody tr').count()) === 1, `${tag} Tageskarte fehlt im Verlauf`);
  // ADR-0111: Mein Tag – einrichten, Affirmation als Vorsatz, Eingaben überstehen das Neuzeichnen, Aufgabe im Fokus, Abschluss
  await page.click('[data-role="lifeos-tab"]');
  await page.click('[data-role="lifeos-day-setup"]');
  await page.click('dialog[open] button:has-text("Einrichten")');
  check(await appears(page, '[data-role="lifeos-day"] [data-role="lifeos-day-card"]') && await appears(page, '.tabs button:text-is("Tage")'), `${tag} Mein Tag nicht eingerichtet`);
  const affirmation = await page.textContent('[data-role="lifeos-day-card"]');
  await page.fill('[data-role="lifeos-day-goal"]', 'Angebot ist verschickt');
  await page.click('[data-role="lifeos-day-use-card"]');
  await page.fill('[data-role="lifeos-day-task"] input', 'Angebot fertigstellen');
  await page.click('[data-role="lifeos-day-task"] button[type="submit"]');
  check(await appears(page, '[data-role="lifeos-day-todo"] li:has-text("Angebot fertigstellen") [data-role="lifeos-day-done"]') && (await page.inputValue('[data-role="lifeos-day-task"] input')) === '', `${tag} Mein Tag ohne neue Aufgabe im Fokus`);
  check((await page.inputValue('[data-role="lifeos-day-goal"]')) === 'Angebot ist verschickt' && (await page.inputValue('[data-role="lifeos-day-intention"]')) === affirmation, `${tag} Mein Tag verliert Eingaben beim Neuzeichnen`);
  // ADR-0112: AI Handover mit fertigem Auftrag und noch ungespeicherten Eingaben; der zweite Auftrag ist wählbar; Eingaben bleiben
  await page.click('[data-role="lifeos-day-ai"]');
  const dayPrompt = await page.waitForFunction(() => { const v = document.querySelector('dialog[data-role="handover-dialog"] [data-role="handover-preview"]')?.value ?? ''; return v.includes('## Änderungen zurückgeben') ? v : null; }, null, { timeout: 5000 }).then((x) => x.jsonValue(), () => '');
  check(dayPrompt.startsWith('# AI Handover: Mein Tag planen') && dayPrompt.includes('Ziel des Tages: Angebot ist verschickt') && dayPrompt.includes(`Affirmation: ${affirmation}`) && dayPrompt.includes('Angebot fertigstellen'), `${tag} Mein Tag öffnet das AI Handover nicht mit dem Stand des Tages`);
  await page.selectOption('dialog[data-role="handover-dialog"] [data-role="handover-template"]', { label: 'Mein Tag auswerten' });
  check((await page.inputValue('dialog[data-role="handover-dialog"] [data-role="handover-task"]')).includes('auszuwerten'), `${tag} Mein Tag: Auftrag zum Auswerten fehlt`);
  // Rückweg: Die übernommene Antwort gilt statt des Entwurfs; „Rückgängig“ führt zum leeren Tag zurück
  const dayIso = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await page.click('dialog[data-role="handover-dialog"] [data-role="handover-reply"]');
  await page.fill('[data-role="handover-reply-text"]', JSON.stringify({ cuong: 'aenderungen', aenderungen: [{ aktion: 'anlegen', tabelle: 'Tage', werte: { 'Ziel des Tages': 'Ziel aus der Antwort', Datum: dayIso } }] }));
  await page.click('[data-role="handover-reply-check"]');
  await page.click('[data-role="handover-reply-apply"]');
  check(await page.waitForSelector('[data-role="lifeos-day-goal-text"]:text-is("Ziel aus der Antwort")', { state: 'attached', timeout: 5000 }).then(() => true, () => false), `${tag} Mein Tag zeigt die übernommene KI-Antwort nicht`);
  await page.waitForSelector('dialog[data-role="handover-reply-dialog"]', { state: 'detached' });
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[data-role="handover-dialog"]', { state: 'detached' });
  await page.click('.toast.show .toast-action');
  await page.waitForSelector('[data-role="lifeos-day-goal"]');
  await page.fill('[data-role="lifeos-day-goal"]', 'Angebot ist verschickt');
  await page.click('[data-role="lifeos-day-use-card"]');
  await page.click('[data-role="lifeos-day-form"] button[type="submit"]');
  check(await appears(page, '[data-role="lifeos-day-goal-text"]:text-is("Angebot ist verschickt")') && (await page.textContent('[data-role="lifeos-day-intention-text"]')) === affirmation, `${tag} Mein Tag zeigt Ziel und Vorsatz nicht`);
  await page.click('[data-role="lifeos-day-done"]');
  check(await appears(page, '[data-role="lifeos-day-todo"] li.lo-done:has-text("Angebot fertigstellen")'), `${tag} Mein Tag: Aufgabe nicht abgehakt`);
  check(await page.evaluate(() => { const c = document.querySelector('[data-role="lifeos-day"]'); return c.scrollWidth <= c.clientWidth + 1; }), `${tag} Mein Tag läuft über den Rand`);
  if (!(await page.locator('[data-role="lifeos-day-close"]').evaluate((d) => d.open))) await page.click('[data-role="lifeos-day-close"] summary');
  await page.click('[data-role="lifeos-day-close"] label.chip:has-text("Teilweise")');
  await page.fill('[data-role="lifeos-day-close"] textarea', 'Früher anfangen');
  await page.click('[data-role="lifeos-day-close"] button[type="submit"]');
  check(await appears(page, '[data-role="lifeos-day-result"]:has-text("Ziel erreicht: Teilweise · Früher anfangen")') && !(await page.$('[data-role="lifeos-reviews"] li[data-cadence="tag"].lo-review-due')), `${tag} Mein Tag lässt sich nicht abschließen`);
  await page.click('[data-role="nexus-link"]');

  // ADR-0073: Literatur – Vorlage, BibTeX einlesen (Dublette erkannt), Literaturverzeichnis (APA), Zitat [@schlüssel] im Wiki öffnet die Quelle
  await page.click('[data-role="new-app"]');
  await page.click('dialog .template-card[data-template="Literatur"] button:has-text("Verwenden")');
  check(await appears(page, '[data-role="app-link"]:has-text("Literatur")'), `${tag} Literatur: Vorlage nicht angelegt`);
  await page.click('[data-role="bib-import-open"]');
  await page.fill('#bib-import-text', '@book{ahrens, title={How to take smart notes}, author={S{\\"o}nke Ahrens}, year={2017}, isbn={978-1542866507}}\n@article{nguyen2023, author={Nguyen, Anh and Tran, Binh}, title={Lernen mit Karteikarten}, journal={Zeitschrift für Didaktik}, volume={12}, number={3}, pages={45--67}, year={2023}}');
  await page.click('dialog[data-role="bib-import"] [data-role="bib-preview-run"]');
  check(await appears(page, 'dialog[data-role="bib-import"] .bib-list li.dup:has-text("How to take smart notes")') && (await appears(page, 'dialog[data-role="bib-import"] .bib-list li.new:has-text("Lernen mit Karteikarten"):has-text("[@nguyen2023]")')), `${tag} Literatur: Vorschau erkennt Dublette nicht`);
  await page.click('dialog[data-role="bib-import"] [data-role="bib-apply"]');
  check(await appears(page, '.grid tbody tr:has-text("Lernen mit Karteikarten"):has-text("Nguyen, Anh; Tran, Binh")'), `${tag} Literatur: BibTeX nicht eingelesen`);
  await page.click('[data-role="bib-export-open"]');
  await page.waitForSelector('dialog[data-role="bib-export"] [data-role="bib-apa"] .bib-entry');
  const apaLines = await page.$$eval('dialog[data-role="bib-export"] [data-role="bib-apa"] .bib-entry', (ps) => ps.map((p) => p.textContent));
  const apaItalic = await page.$$eval('dialog[data-role="bib-export"] [data-role="bib-apa"] .bib-entry em', (es) => es.map((e) => e.textContent));
  check(apaLines.includes('Nguyen, A., & Tran, B. (2023). Lernen mit Karteikarten. Zeitschrift für Didaktik, 12(3), 45–67.') && apaItalic.includes('How to take smart notes.'), `${tag} Literatur: Literaturverzeichnis (APA) falsch`);
  await page.click('dialog[data-role="bib-export"] input[name="bib-fmt"][value="bibtex"]');
  check(await page.waitForFunction(() => document.querySelector('dialog[data-role="bib-export"] [data-role="bib-output"] textarea')?.value.includes('@article{nguyen2023,'), null, { timeout: 5000 }).then(() => true, () => false), `${tag} Literatur: BibTeX-Export fehlt`);
  await page.click('dialog[data-role="bib-export"] button:has-text("Schließen")');
  await page.click('[data-role="app-link"]:has-text("Wissen")');
  await page.click('.grid tbody tr:has-text("Gartenhaus 2027")');
  await page.click('dialog [data-role="md-edit"]');
  await page.fill('dialog [data-role="document-text"]', (await page.inputValue('dialog [data-role="document-text"]')) + '\n\nSiehe [@nguyen2023, S. 50] und [@unbekannt].\n');
  await page.click('dialog [data-role="md-view"]');
  check(await appears(page, 'dialog .md .cite a.cite-link:text-is("Nguyen & Tran, 2023, S. 50")') && (await appears(page, 'dialog .md .cite.missing:text-is("[@unbekannt]")')), `${tag} Literatur: Zitat im Wiki nicht aufgelöst`);
  await page.click('dialog button:has-text("Speichern")');
  await page.waitForSelector('dialog[open]', { state: 'detached' }).catch(() => {});
  await page.click('.grid tbody tr:has-text("Gartenhaus 2027")');
  await page.click('dialog .md .cite a.cite-link');
  check(await appears(page, 'dialog [data-role="cite-usages"] button:has-text("Gartenhaus 2027 (Wissen)")') && (await appears(page, '[data-role="app-link"].active:has-text("Literatur")')), `${tag} Literatur: Zitat öffnet die Quelle nicht oder „Zitiert in“ fehlt`);
  await page.keyboard.press('Escape');
  await page.click('[data-role="nexus-link"]');

  // ADR-0075: ICM-Workflow – Vorlage, Stage-Contracts eines Workflows ansehen und in einen Ordner schreiben (Konflikt nur nach „Ersetzen“)
  await page.click('[data-role="new-app"]');
  await page.click('dialog .template-card[data-template="ICM-Workflow"] button:has-text("Verwenden")');
  check(await appears(page, '[data-role="app-link"]:has-text("ICM-Workflow")'), `${tag} ICM: Vorlage nicht angelegt`);
  await page.click('.grid tbody tr:has-text("Wissensintegration")');
  await page.click('dialog [data-role="icm-open"]');
  await page.waitForSelector('dialog[data-role="icm-contracts"] .icm-file');
  const icmPaths = await page.$$eval('dialog[data-role="icm-contracts"] .icm-file', (ds) => ds.map((x) => x.dataset.path));
  const icmRoot = await page.$eval('dialog[data-role="icm-contracts"] .icm-file .icm-text', (x) => x.textContent);
  check(icmPaths.length === 5 && icmPaths[2] === 'wissensintegration/stages/02_auswerten/CONTEXT.md' && icmRoot.includes('| 02 | [Auswerten](stages/02_auswerten/CONTEXT.md) | Agent | Stimmen Richtung und Quellenbewertung? |'), `${tag} ICM: Stage-Contracts fehlen oder falsch`);
  await page.click('dialog[data-role="icm-contracts"] [data-role="icm-write"]');
  check(await appears(page, 'dialog[data-role="icm-contracts"] [data-role="icm-status"]:has-text("5 geschrieben, 0 unverändert")') && (await vaultRead('wissensintegration/stages/02_auswerten/CONTEXT.md'))?.includes('## Review Gate\n\n- Stimmen Richtung und Quellenbewertung?: nach dem Schreiben stoppen'), `${tag} ICM: Stage-Contracts nicht in den Ordner geschrieben`);
  await vaultWrite('wissensintegration/CONTEXT.md', '# von Hand geändert\n');
  await page.click('dialog[data-role="icm-contracts"] [data-role="icm-write"]');
  const icmConflict = await appears(page, 'dialog[data-role="icm-contracts"] [data-role="icm-status"]:has-text("1 Dateien gibt es")') && (await vaultRead('wissensintegration/CONTEXT.md')) === '# von Hand geändert\n';
  await page.click('dialog[data-role="icm-contracts"] [data-role="icm-write"]:has-text("Ersetzen")');
  check(icmConflict && (await appears(page, 'dialog[data-role="icm-contracts"] [data-role="icm-status"]:has-text("1 geschrieben, 4 unverändert")')) && (await vaultRead('wissensintegration/CONTEXT.md'))?.startsWith('# Workflow „Wissensintegration“'), `${tag} ICM: geänderte Datei ohne Rückfrage überschrieben`);
  await page.click('dialog[data-role="icm-contracts"] button:has-text("Schließen")');
  await page.keyboard.press('Escape');
  await page.click('[data-role="nexus-link"]');

  // ADR-0084: Befehlsmenü (Cmd/Strg+K, Lupe) – Orte, Einträge, Schnellanlage
  const menuInput = 'dialog[data-role="command-menu"] input';
  await page.keyboard.press('Control+k');
  check(await appears(page, menuInput), `${tag} Befehlsmenü öffnet sich nicht mit Strg+K`);
  await page.fill(menuInput, '+ halter: Kai Schnell');
  check(await appears(page, 'dialog[data-role="command-menu"] .command-item.active:has-text("„Kai Schnell“ in Halter anlegen")'), `${tag} Befehlsmenü: Schnellanlage bietet die Tabelle nicht an`);
  await page.keyboard.press('Enter');
  check(await appears(page, '.toast:has-text("„Kai Schnell“ in Halter angelegt")') && !(await page.$('dialog[data-role="command-menu"]')), `${tag} Befehlsmenü: Schnellanlage legt keinen Eintrag an`);
  await page.click('[data-role="command-open"]');
  await page.fill(menuInput, 'kai schn');
  check(await appears(page, 'dialog[data-role="command-menu"] .command-item:has-text("Kai Schnell")'), `${tag} Befehlsmenü: Eintrag aus der Volltextsuche fehlt`);
  await page.click('dialog[data-role="command-menu"] .command-item:has-text("Kai Schnell")');
  check(await appears(page, 'dialog[open] h2:has-text("Halter")'), `${tag} Befehlsmenü: Treffer öffnet den Eintrag nicht`);
  await page.click('dialog[open] button:has-text("Abbrechen")');
  await page.keyboard.press('Control+k');
  await page.fill(menuInput, '+ fahrzeuge: HH-Q 1');
  check(await appears(page, 'dialog[data-role="command-menu"] .command-item.active:has-text("im Formular")'), `${tag} Befehlsmenü: Tabelle mit Pflichtfeldern nicht als Formular angeboten`);
  await page.keyboard.press('Enter');
  check(await appears(page, 'dialog[open] h2:has-text("Fahrzeug")'), `${tag} Befehlsmenü: Formular für neuen Eintrag öffnet sich nicht`);
  const prefilled = await page.$$eval('dialog[open] input', (xs) => xs.some((x) => x.value === 'HH-Q 1'));
  check(prefilled, `${tag} Befehlsmenü: Titel nicht im Formular vorbelegt`);
  await page.click('dialog[open] button:has-text("Abbrechen")');
  await page.keyboard.press('Control+k');
  await page.fill(menuInput, 'systemzu');
  await page.keyboard.press('Enter');
  check(await appears(page, '.page-title:has-text("Systemzustand")'), `${tag} Befehlsmenü: Ort öffnet sich nicht`);
  await page.keyboard.press('Control+k');
  await appears(page, menuInput);
  await page.keyboard.press('Escape');
  check(await page.waitForSelector('dialog[data-role="command-menu"]', { state: 'detached', timeout: 3000 }).then(() => true, () => false), `${tag} Befehlsmenü: Esc schließt nicht`);
  await page.click('[data-role="nexus-link"]');

  // ADR-0085: Nexus persönlich – Favoriten, Fällig mit Abhaken und Rückgängig, Karten anpassen
  const toastGone = () => page.waitForSelector('.toast.show', { state: 'detached', timeout: 6000 }).catch(() => {});
  await page.click('[data-role="app-link"]:has-text("Project Leadership OS")');
  await page.click('.tabs button:has-text("Aufgaben")');
  await page.click('.title-row [data-role="favorite-toggle"]');
  check(await appears(page, '.toast:has-text("Als Favorit gemerkt")') && await appears(page, '.title-row [data-role="favorite-toggle"][aria-pressed="true"]'), `${tag} Nexus persönlich: Tabelle lässt sich nicht als Favorit merken`);
  const dueToday = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await page.click('.toolbar button:has-text("+ Neu")');
  await page.fill('dialog >> label:has-text("Titel") >> xpath=following-sibling::input', 'E2E heute fällig');
  await page.fill('dialog >> label:has-text("Fällig am") >> xpath=following-sibling::input', dueToday);
  await page.click('dialog button[type="submit"]');
  await page.waitForSelector('.grid tbody tr:has-text("E2E heute fällig")');
  await page.click('.grid tbody tr:has-text("E2E heute fällig")');
  await page.click('dialog [data-role="favorite-toggle"]');
  check(await appears(page, 'dialog [data-role="favorite-toggle"][aria-pressed="true"]'), `${tag} Nexus persönlich: Eintrag lässt sich nicht als Favorit merken`);
  await page.click('dialog[open] button:has-text("Abbrechen")');
  await page.click('[data-role="nexus-link"]');
  check(await appears(page, '[data-card="favorites"] [data-role="favorite"]:has-text("E2E heute fällig")') && await appears(page, '[data-card="favorites"] [data-role="favorite"]:has-text("Tabelle · Project Leadership OS")'), `${tag} Nexus persönlich: Favoriten fehlen auf der Startseite`);
  check(await appears(page, '[data-card="due"]:has-text("Wählen Sie unter „Anpassen“")'), `${tag} Nexus persönlich: Fällig ohne Hinweis zur Einrichtung`);
  await page.click('[data-role="nexus-customize"]');
  await page.check('dialog .customize-due:has-text("Aufgaben · Project Leadership OS") [data-role="due-source"]');
  await page.uncheck('dialog .customize-card[data-card="recent"] input[type="checkbox"]');
  await page.click('dialog [data-role="nexus-customize-save"]');
  check(await appears(page, '[data-card="due"] .due-today [data-role="due-item"]:has-text("E2E heute fällig")'), `${tag} Nexus persönlich: heute fälliger Eintrag fehlt unter „Fällig“`);
  check(!(await page.$('[data-card="recent"]')), `${tag} Nexus persönlich: ausgeblendete Karte noch sichtbar`);
  await toastGone();
  await page.click('[data-card="due"] [data-role="due-item"]:has-text("E2E heute fällig") [data-role="due-complete"]');
  check(await appears(page, '.toast:has-text("„E2E heute fällig“ erledigt")') && await page.waitForSelector('[data-card="due"] [data-role="due-item"]:has-text("E2E heute fällig")', { state: 'detached', timeout: 3000 }).then(() => true, () => false), `${tag} Nexus persönlich: Abhaken entfernt den Eintrag nicht`);
  await page.click('.toast.show .toast-action');
  check(await appears(page, '[data-card="due"] [data-role="due-item"]:has-text("E2E heute fällig")'), `${tag} Nexus persönlich: Rückgängig bringt den Eintrag nicht zurück`);
  await page.keyboard.press('Control+k');
  check(await appears(page, 'dialog[data-role="command-menu"] .command-item.g-favorite >> nth=0'), `${tag} Nexus persönlich: Favoriten fehlen im Befehlsmenü`);
  check((await page.$eval('dialog[data-role="command-menu"] .command-item', (x) => x.classList.contains('g-favorite'))), `${tag} Nexus persönlich: Favoriten stehen im Befehlsmenü nicht vorn`);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[data-role="command-menu"]', { state: 'detached', timeout: 3000 }).catch(() => {});
  await page.click('[data-role="nexus-customize"]');
  await page.check('dialog .customize-card[data-card="recent"] input[type="checkbox"]');
  await page.click('dialog [data-role="nexus-customize-save"]');
  check(await appears(page, '[data-card="recent"]'), `${tag} Nexus persönlich: Karte lässt sich nicht wieder einblenden`);
  await toastGone();

  // ADR-0086: Direktbearbeitung in der Tabelle – Zelle ändern, Rückgängig, Esc, neue Zeile
  await page.click('[data-role="app-link"]:has-text("Project Leadership OS")');
  await page.click('.tabs button:has-text("Aufgaben")');
  await page.click('.view-tab:has-text("Offene Aufgaben")');
  await page.click('[data-role="inline-edit"]');
  check(await appears(page, '[data-role="inline-edit"][aria-pressed="true"]') && await appears(page, '.grid td.editable:has-text("E2E heute fällig")'), `${tag} Direktbearbeitung: Modus lässt sich nicht einschalten`);
  await page.click('.grid td.editable:has-text("E2E heute fällig")');
  check(!(await page.$('dialog[open]')), `${tag} Direktbearbeitung: Klick auf eine Zelle öffnet das Formular`);
  await page.fill('.grid td.editing input', 'E2E direkt geändert');
  await page.keyboard.press('Enter');
  check(await appears(page, '.toast:has-text("„Titel“ gespeichert")') && await appears(page, '.grid td.editable:text-is("E2E direkt geändert")'), `${tag} Direktbearbeitung: Zelle wird nicht gespeichert`);
  await page.keyboard.press('Escape');
  await page.click('.toast.show .toast-action');
  check(await appears(page, '.grid td.editable:text-is("E2E heute fällig")'), `${tag} Direktbearbeitung: Rückgängig stellt die Zelle nicht wieder her`);
  await toastGone();
  await page.click('.grid td.editable:text-is("E2E heute fällig")');
  await page.fill('.grid td.editing input', 'verworfen');
  await page.keyboard.press('Escape');
  check(await appears(page, '.grid td.editable:text-is("E2E heute fällig")') && !(await page.$('.grid td.editing')), `${tag} Direktbearbeitung: Esc verwirft die Eingabe nicht`);
  await page.fill('[data-role="inline-new"]', 'E2E neue Zeile');
  await page.press('[data-role="inline-new"]', 'Enter');
  check(await appears(page, '.toast:has-text("„E2E neue Zeile“ angelegt")') && await appears(page, '.grid td.editable:text-is("E2E neue Zeile")'), `${tag} Direktbearbeitung: neue Zeile wird nicht angelegt`);
  await page.click('.grid tr:has-text("E2E neue Zeile") [data-role="row-open"]');
  check(await appears(page, 'dialog[open] h2:has-text("Eintrag bearbeiten")'), `${tag} Direktbearbeitung: Zeile lässt sich nicht im Formular öffnen`);
  await page.click('dialog[open] button:has-text("Abbrechen")');
  await page.click('[data-role="inline-edit"]');
  check(await appears(page, '[data-role="inline-edit"][aria-pressed="false"]') && !(await page.$('.grid td.editable')), `${tag} Direktbearbeitung: Modus lässt sich nicht ausschalten`);
  await toastGone();
  await page.click('[data-role="nexus-link"]');

  // ADR-0088: Aufgaben zentral – Gruppen, ohne Datum, „+ Aufgabe“ mit Datum, Abhaken mit Rückgängig
  await page.click('[data-card="due"] [data-role="due-all-tasks"]');
  check(await appears(page, '[data-role="tasks-page"] [data-bucket="today"] [data-role="task-item"]:has-text("E2E heute fällig")'), `${tag} Aufgaben: heute fälliger Eintrag fehlt`);
  check(await appears(page, '[data-role="tasks-page"] [data-bucket="none"] [data-role="task-item"]:has-text("E2E neue Zeile")'), `${tag} Aufgaben: Eintrag ohne Datum fehlt`);
  check(await appears(page, '[data-role="tasks-link"].active'), `${tag} Aufgaben: Seitenleiste markiert die Seite nicht`);
  const later = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 30); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await page.fill('[data-role="task-title"]', 'E2E Aufgabe später');
  await page.fill('[data-role="task-date"]', later);
  await page.click('[data-role="task-add"]');
  check(await appears(page, '.toast:has-text("„E2E Aufgabe später“ angelegt")') && await appears(page, '[data-bucket="later"] [data-role="task-item"]:has-text("E2E Aufgabe später")'), `${tag} Aufgaben: „+ Aufgabe“ mit Datum fehlt unter „Später“`);
  await toastGone();
  await page.click('[data-role="task-item"]:has-text("E2E Aufgabe später") [data-role="task-complete"]');
  check(await appears(page, '.toast:has-text("„E2E Aufgabe später“ erledigt")') && await page.waitForSelector('[data-role="task-item"]:has-text("E2E Aufgabe später")', { state: 'detached', timeout: 3000 }).then(() => true, () => false), `${tag} Aufgaben: Abhaken entfernt die Aufgabe nicht`);
  await page.click('.toast.show .toast-action');
  check(await appears(page, '[data-bucket="later"] [data-role="task-item"]:has-text("E2E Aufgabe später")'), `${tag} Aufgaben: Rückgängig bringt die Aufgabe nicht zurück`);
  await toastGone();
  await page.click('[data-role="task-item"]:has-text("E2E heute fällig") button.recent');
  check(await appears(page, 'dialog[open] h2:has-text("Eintrag bearbeiten")'), `${tag} Aufgaben: Eintrag lässt sich nicht öffnen`);
  await page.click('dialog[open] button:has-text("Abbrechen")');
  await page.click('[data-role="nexus-link"]');

  // ADR-0089: Kalender über alle Apps – Monatsraster, Tagesliste, Monat wechseln, eigene Kalenderquellen
  await page.click('[data-role="calendar-link"]');
  check(await appears(page, '[data-role="calendar-page"] .cal-day.today .calx-dots') && await appears(page, '[data-role="calendar-day-panel"] [data-role="calendar-item"]:has-text("E2E heute fällig")'), `${tag} Kalender: heute fälliger Eintrag fehlt im Raster oder in der Tagesliste`);
  check(await appears(page, '[data-role="calendar-link"].active') && await appears(page, '[data-role="calendar-page"] .calx-hint'), `${tag} Kalender: Seitenleiste oder Hinweis auf Aufgabenquellen fehlt`);
  if (!(await page.$(`.cal-day[data-day="${later}"]`))) await page.click('[data-role="calendar-next"]');
  await page.click(`.cal-day[data-day="${later}"] [data-role="calendar-day"]`);
  check(await appears(page, `[data-role="calendar-day-panel"][data-day="${later}"] [data-role="calendar-item"]:has-text("E2E Aufgabe später")`), `${tag} Kalender: Eintrag in 30 Tagen fehlt nach Monatswechsel`);
  await page.click('[data-role="calendar-today"]');
  await page.click('[data-role="calendar-item"]:has-text("E2E heute fällig") button.recent');
  check(await appears(page, 'dialog[open] h2:has-text("Eintrag bearbeiten")'), `${tag} Kalender: Eintrag lässt sich nicht öffnen`);
  await page.click('dialog[open] button:has-text("Abbrechen")');
  await page.click('[data-role="calendar-link"]');
  await page.click('[data-role="calendar-customize"]');
  check(await appears(page, '[data-role="calendar-customize-dialog"] [data-role="calendar-reset"][disabled]') && (await page.locator('[data-role="calendar-customize-dialog"] [data-role="calendar-source"]:checked').count()) > 0, `${tag} Kalender: Dialog zeigt die Aufgabenquellen nicht als Vorauswahl`);
  await page.click('[data-role="calendar-customize-save"]');
  check(await appears(page, '.toast:has-text("Kalender angepasst")') && await page.waitForSelector('[data-role="calendar-page"] .calx-hint', { state: 'detached', timeout: 3000 }).then(() => true, () => false), `${tag} Kalender: eigene Kalenderquellen werden nicht gespeichert`);
  await toastGone();
  await page.click('[data-role="calendar-customize"]');
  await page.click('[data-role="calendar-reset"]');
  check(await appears(page, '.toast:has-text("Kalender folgt den Aufgabenquellen")') && await appears(page, '[data-role="calendar-page"] .calx-hint'), `${tag} Kalender: Zurücksetzen auf Aufgabenquellen wirkt nicht`);
  await toastGone();
  await page.click('[data-role="nexus-link"]');

  // ADR-0096: Planung – Tag mit Fokus, Einplanen ohne Datum, „Morgen“ mit Rückgängig, Woche, Tag aus der Woche öffnen
  await page.click('[data-role="planning-link"]');
  check(await appears(page, '[data-role="plan-day"] [data-role="plan-tasks"] [data-role="plan-task"]:has-text("E2E heute fällig")'), `${tag} Planung: heute fällige Aufgabe fehlt in der Tagesansicht`);
  check(await appears(page, '[data-role="plan-unplanned"] [data-role="plan-task"]:has-text("E2E neue Zeile")') && await appears(page, '[data-role="planning-link"].active'), `${tag} Planung: Aufgabe ohne Datum oder Seitenleiste fehlt`);
  // ADR-0111: Die Aufgabe aus „Mein Tag“ steht im selben Fokus; danach beginnt die Prüfung mit leerem Fokus
  check(await appears(page, '[data-role="plan-focus"] [data-role="plan-focus-item"]:has-text("Angebot fertigstellen")'), `${tag} Mein Tag und Planung zeigen nicht denselben Fokus`);
  await page.click('[data-role="plan-focus-item"]:has-text("Angebot fertigstellen") [data-role="plan-focus-remove"]');
  check(await appears(page, '[data-role="plan-focus"] h2:has-text("0 von 3")'), `${tag} Planung: Aufgabe aus „Mein Tag“ lässt sich nicht aus dem Fokus nehmen`);
  await page.click('[data-role="plan-tasks"] [data-role="plan-task"]:has-text("E2E heute fällig") [data-role="plan-focus-toggle"]');
  check(await appears(page, '[data-role="plan-focus"] [data-role="plan-focus-item"]:has-text("E2E heute fällig")') && await appears(page, '[data-role="plan-focus"] h2:has-text("1 von 3")'), `${tag} Planung: Stern nimmt die Aufgabe nicht in den Fokus`);
  await page.click('[data-role="plan-unplanned"] [data-role="plan-task"]:has-text("E2E neue Zeile") [data-role="plan-here"]');
  check(await appears(page, '.toast:has-text("„E2E neue Zeile“ auf")') && await appears(page, '[data-role="plan-tasks"] [data-role="plan-task"]:has-text("E2E neue Zeile")'), `${tag} Planung: Einplanen auf heute wirkt nicht`);
  await page.click('.toast.show .toast-action');
  check(await appears(page, '[data-role="plan-unplanned"] [data-role="plan-task"]:has-text("E2E neue Zeile")'), `${tag} Planung: Rückgängig nach dem Einplanen wirkt nicht`);
  await toastGone();
  await page.click('[data-role="plan-tasks"] [data-role="plan-task"]:has-text("E2E heute fällig") [data-role="plan-tomorrow"]');
  check(await appears(page, '.toast:has-text("„E2E heute fällig“ auf")') && await page.waitForSelector('[data-role="plan-tasks"] [data-role="plan-task"]:has-text("E2E heute fällig")', { state: 'detached', timeout: 3000 }).then(() => true, () => false), `${tag} Planung: „Morgen“ verschiebt die Aufgabe nicht`);
  await page.click('.toast.show .toast-action');
  check(await appears(page, '[data-role="plan-tasks"] [data-role="plan-task"]:has-text("E2E heute fällig")'), `${tag} Planung: Rückgängig nach „Morgen“ wirkt nicht`);
  await toastGone();
  // Datum tippen: Es gilt erst mit der Eingabetaste, nicht nach jeder Ziffer (02.02. gilt in jeder Reihenfolge von Tag und Monat)
  const planDate = page.locator('[data-role="plan-tasks"] [data-role="plan-task"]:has-text("E2E heute fällig") [data-role="plan-move"]');
  const planYear = new Date().getFullYear() + 1;
  const due = await planDate.inputValue();
  await planDate.focus();
  await page.keyboard.press('Backspace');
  await page.locator('[data-role="plan-range"]').click();
  await planDate.evaluate((e) => e.blur());
  check((await planDate.inputValue()) === due && !(await page.locator('.toast.show').count()), `${tag} Planung: ein halb gelöschtes Datum nimmt der Aufgabe ihre Fälligkeit`);
  await planDate.focus();
  await page.keyboard.type(`0202${planYear}`, { delay: 60 });
  check((await planDate.inputValue()) === `${planYear}-02-02` && (await planDate.evaluate((e) => e === document.activeElement)), `${tag} Planung: Beim Tippen eines Datums verschwindet das Feld`);
  await page.keyboard.press('Enter');
  check(await appears(page, '.toast:has-text("02.02. verschoben")') && await planDate.waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false), `${tag} Planung: Getipptes Datum verschiebt die Aufgabe nicht`);
  await page.click('.toast.show .toast-action');
  check(await planDate.waitFor({ timeout: 3000 }).then(() => true, () => false), `${tag} Planung: Rückgängig nach dem getippten Datum wirkt nicht`);
  await toastGone();
  // Im Kalender ausgewählt (ohne Tastatur) gilt es von selbst
  await planDate.fill(`${planYear}-02-02`);
  check(await appears(page, '.toast:has-text("02.02. verschoben")'), `${tag} Planung: Ausgewähltes Datum verschiebt die Aufgabe nicht`);
  await page.click('.toast.show .toast-action');
  await planDate.waitFor({ timeout: 3000 }).catch(() => {});
  await toastGone();
  await page.click('[data-role="plan-mode-week"]');
  check(await appears(page, '[data-role="plan-week"] .plan-col.today [data-role="plan-task"]:has-text("E2E heute fällig")') && await appears(page, '[data-role="plan-week"] .plan-col.today .plan-chip.focus:has-text("E2E heute fällig")'), `${tag} Planung: Woche zeigt Aufgabe oder Fokus von heute nicht`);
  check(await appears(page, '[data-role="plan-range"]:has-text("Woche")') && await appears(page, '[data-role="plan-progress"]'), `${tag} Planung: Wochenzeitraum oder Fortschritt fehlt`);
  await page.click('[data-role="plan-week"] .plan-col.today [data-role="plan-open-day"]');
  await page.click('[data-role="plan-focus"] [data-role="plan-focus-remove"]');
  check(await appears(page, '[data-role="plan-focus"] h2:has-text("0 von 3")'), `${tag} Planung: Eintrag lässt sich nicht aus dem Fokus nehmen`);
  // ADR-0097: Jahr – Zielquellen wählen (Meilensteine vorgeschlagen), Monatszahlen, Ziele nach Quartal, Monat öffnet die Woche
  await page.click('[data-role="plan-mode-year"]');
  check(await appears(page, '[data-role="plan-year"] [data-role="plan-quarter"][data-quarter="4"]'), `${tag} Jahresplanung: Quartale fehlen`);
  check(await appears(page, '[data-role="plan-month"].today:has-text("Aufgaben erledigt")'), `${tag} Jahresplanung: Aufgaben im laufenden Monat fehlen`);
  await page.click('[data-role="plan-goal-sources"]');
  check(await appears(page, 'dialog[data-role="goal-sources-dialog"] .customize-due:has-text("Meilensteine") [data-role="goal-source"]:checked'), `${tag} Jahresplanung: Meilensteine nicht als Zielquelle vorgeschlagen`);
  await page.click('[data-role="goal-sources-save"]');
  check(await appears(page, '.toast:has-text("Zielquellen gespeichert")'), `${tag} Jahresplanung: Zielquellen werden nicht gespeichert`);
  await toastGone();
  const yearSteps = await page.evaluate(() => 2027 - new Date().getFullYear());
  for (let i = 0; i < Math.abs(yearSteps); i++) {
    await page.click(yearSteps > 0 ? '[data-role="plan-next"]' : '[data-role="plan-prev"]');
    await page.waitForSelector(`[data-role="plan-range"]:text-is("${2027 - Math.sign(yearSteps) * (Math.abs(yearSteps) - i - 1)}")`, { timeout: 5000 }).catch(() => {});
  }
  check(await appears(page, '[data-role="plan-range"]:text-is("2027")') && await appears(page, '[data-role="plan-quarter"][data-quarter="1"] [data-role="plan-goal"]:has-text("Go-live Pilotkunden")'), `${tag} Jahresplanung: Meilenstein fehlt im ersten Quartal 2027`);
  await page.click('[data-role="plan-quarter"][data-quarter="1"] [data-role="plan-month"][data-month="2"]');
  check(await appears(page, '[data-role="plan-week"]') && await appears(page, '[data-role="plan-mode-week"][aria-pressed="true"]'), `${tag} Jahresplanung: Monat öffnet die Woche nicht`);
  await page.click('[data-role="plan-mode-day"]');
  await page.click('[data-role="plan-today"]');
  await page.click('[data-role="nexus-link"]');

  // ADR-0090: Dokumente zentral – alle Dateien aus allen Apps, Filter nach Art, Suche, Vorschau, Eintrag öffnen
  await page.click('[data-role="documents-link"]');
  check(await appears(page, '[data-role="documents-page"] [data-role="doc-item"]:has-text("mv-scan-2026.txt")') && await appears(page, '[data-role="doc-item"][data-kind="image"]:has-text("auto.png")'), `${tag} Dokumente: Dateien aus mehreren Apps fehlen`);
  check(await appears(page, '[data-role="documents-link"].active') && /\d+ Dateien/.test(await page.textContent('[data-role="docs-summary"]')), `${tag} Dokumente: Seitenleiste oder Zusammenfassung fehlt`);
  await page.click('[data-role="docs-kind"][data-kind="image"]');
  check(await appears(page, '[data-role="docs-kind"][data-kind="image"][aria-pressed="true"]') && await page.waitForSelector('[data-role="doc-item"]:has-text("mv-scan-2026.txt")', { state: 'detached', timeout: 3000 }).then(() => true, () => false) && await appears(page, '[data-role="doc-item"]:has-text("auto.png")'), `${tag} Dokumente: Filter nach Art wirkt nicht`);
  await page.click('[data-role="docs-kind"][data-kind="all"]');
  await page.fill('[data-role="docs-search"]', 'mietvertrag');
  check(await page.waitForSelector('[data-role="doc-item"]:has-text("auto.png")', { state: 'detached', timeout: 3000 }).then(() => true, () => false) && await appears(page, '[data-role="doc-item"]:has-text("mv-scan-2026.txt")'), `${tag} Dokumente: Suche nach Eintrag findet die Datei nicht`);
  await page.click('[data-role="doc-item"]:has-text("mv-scan-2026.txt") .doc-view');
  check(await appears(page, 'dialog.viewer .viewer-text:has-text("Fassung 1")'), `${tag} Dokumente: Vorschau fehlt`);
  await page.click('dialog.viewer button:has-text("Schließen")');
  await page.click('[data-role="doc-item"]:has-text("mv-scan-2026.txt") [data-role="doc-open-record"]');
  check(await appears(page, 'dialog[open] h2:has-text("Eintrag bearbeiten")'), `${tag} Dokumente: Eintrag lässt sich nicht öffnen`);
  await page.click('dialog[open] button:has-text("Abbrechen")');
  await page.click('[data-role="documents-link"]');
  await page.fill('[data-role="docs-search"]', '');
  await page.click('[data-role="nexus-link"]');

  // Stufe S1c: kurze Hilfe in der App – offline, aufklappbare Themen
  await page.click('[data-role="help-link"]');
  check(await appears(page, '[data-role="help"] details[open] summary:has-text("Wo liegen meine Daten?")'), `${tag} Hilfe fehlt oder erstes Thema nicht offen`);
  await page.click('[data-role="help"] summary:has-text("Import und Export")');
  check(await appears(page, '[data-role="help"] details[open] li:has-text("Dateien und Bilder gehen per CSV nicht mit")'), `${tag} Hilfethema lässt sich nicht aufklappen`);
  await page.click('[data-role="nexus-link"]');

  // ADR-0107: Bühne – Seitenköpfe randlos in Nachtblau, das Linienmotiv läuft nie durch Text; Werkzeugleiste mit „Neu“ vorn
  const phone = page.viewportSize();
  const stageProblems = [];
  for (const width of [1240, 1000, 800]) {
    await page.setViewportSize({ width, height: 860 });
    for (const role of ['tasks', 'planning', 'calendar', 'documents', 'assistant', 'timeline', 'mind', 'health', 'settings', 'integrations', 'help']) {
      await page.click(`[data-role="${role}-link"]`);
      await page.waitForSelector('.stage .page-title');
      stageProblems.push(...(await page.evaluate((where) => {
        const stage = document.querySelector('.stage'), box = stage.getBoundingClientRect(), out = [];
        if (Math.abs(box.right - document.documentElement.clientWidth) > 1 || Math.abs(box.left - document.querySelector('.sidebar').getBoundingClientRect().right) > 1) out.push(`${where}: nicht randlos`);
        if (getComputedStyle(stage).backgroundColor !== 'rgb(18, 31, 75)') out.push(`${where}: Farbe`);
        const lines = [...stage.querySelectorAll('.stage-motif path')].map((p) => p.getBoundingClientRect());
        if (!lines.length) out.push(`${where}: ohne Motiv`);
        for (const el of stage.querySelectorAll('.page-title, .muted, select, button')) {
          const range = document.createRange();
          range.selectNodeContents(el);
          for (const t of el.matches('select, button') ? [el.getBoundingClientRect()] : range.getClientRects()) if (lines.some((l) => l.left < t.right && l.right > t.left && l.top < t.bottom && l.bottom > t.top)) return [...out, `${where}: Motiv läuft durch Text`];
        }
        if (document.documentElement.scrollWidth > window.innerWidth) out.push(`${where}: scrollt seitlich`);
        return out;
      }, `${role} ${width}`)));
    }
  }
  if (stageProblems.length) console.error(`${tag} Bühne: ${stageProblems.join(', ')}`);
  check(!stageProblems.length, `${tag} Bühne: Seitenkopf nicht randlos oder Motiv läuft durch Text`);
  // ADR-0109: Ab 761 px brechen die Reiter um, keiner ist am Rand verborgen
  await page.setViewportSize({ width: 1000, height: 860 });
  await page.click('[data-role="app-link"]:has-text("Project Leadership OS")');
  await page.waitForSelector('.view > .tabs .tab');
  const tabsFit = await page.$eval('.view > .tabs', (t) => t.children.length > 8 && [...t.children].every((b) => b.getBoundingClientRect().right <= document.documentElement.clientWidth));
  check(tabsFit, `${tag} Reiter: am Rand verborgen`);
  await page.setViewportSize(phone);
  await page.click('.tabs button:has-text("Aufgaben")');
  await page.waitForSelector('.toolbar .tool-more');
  const tools = await page.evaluate(() => {
    const bar = document.querySelector('.toolbar'), more = bar.querySelector('.tool-more'), add = [...bar.children].find((b) => b.matches('button.primary'));
    return { first: !!add && add.getBoundingClientRect().bottom <= more.getBoundingClientRect().top, csv: more.textContent.includes('CSV'), fits: document.documentElement.scrollWidth <= window.innerWidth };
  });
  check(tools.first && tools.csv && tools.fits, `${tag} Werkzeugleiste: „Neu“ steht nicht vor den übrigen Aktionen oder die Seite scrollt seitlich`);
  await page.click('[data-role="nexus-link"]');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  check(!overflow, `${tag} horizontales Scrollen bei 390 px`);
  // Feste Meldungen (Nachweise im Feature-Katalog); Einzelheiten im Log
  if (foreign.length) console.error(`${tag} Netzwerkanfragen: ${foreign.join(', ')}`);
  check(!foreign.length, `${tag} Netzwerkanfragen nach außen`);
  if (consoleErrors.length) console.error(`${tag} Konsolenfehler: ${consoleErrors.join(' | ')}`);
  check(!consoleErrors.length, `${tag} Konsolenfehler aufgetreten`);
  const a11yOk = (k) => {
    if (a11y[k].size) console.error(`${tag} ${A11Y[k]} (${a11y[k].size}):\n${[...a11y[k]].map(([f, after]) => `  ${f}\n    nach Klick auf ${after}`).join('\n')}`);
    return !a11y[k].size;
  };
  check(a11yOk('name'), `${tag} Barrierefreiheit: Bedienelement ohne zugänglichen Namen`);
  check(a11yOk('dialog'), `${tag} Barrierefreiheit: Dialog ohne Namen`);
  check(a11yOk('img'), `${tag} Barrierefreiheit: Bild ohne Alternativtext`);
  check(a11yOk('ids'), `${tag} Barrierefreiheit: doppelte IDs`);
  check(a11yOk('lang'), `${tag} Barrierefreiheit: Dokumentsprache passt nicht zur gewählten Sprache`);
  check(a11yOk('target'), `${tag} Barrierefreiheit: Bedienelement kleiner als 24 × 24 px`);
  console.log(`${tag} durchlaufen`);
  await ctx.close();
}
// ADR-0082: Synchronisation zwischen zwei Geräten (zwei getrennte Browser-Kontexte) über den echten Sync-Server
if (runs('rest')) {
  const SYNC_TOKEN = 'e2e-sync-token-0123456789';
  const syncServer = createSyncServer({ token: SYNC_TOKEN, dataDir: mkdtempSync(join(tmpdir(), 'forge-e2e-sync-')) }).listen(0, '127.0.0.1');
  await new Promise((r) => syncServer.once('listening', r));
  const SYNC_URL = `http://127.0.0.1:${syncServer.address().port}`;
  const tag = '[sync]';
  const syncErrors = [];
  const device = async () => {
    const c = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await c.newPage();
    p.on('pageerror', (e) => syncErrors.push(String(e)));
    p.on('console', (m) => m.type() === 'error' && syncErrors.push(m.text()));
    await p.goto(url);
    await p.waitForSelector('body[data-ready="true"]');
    return { c, p };
  };
  const setup = async (p) => {
    await p.click('[data-role="settings-link"]');
    const sp = '[data-role="sync-panel"]';
    await p.fill(`${sp} input[aria-label="Adresse des Sync-Servers"]`, SYNC_URL);
    await p.fill(`${sp} input[aria-label="Raum"]`, 'familie');
    await p.fill(`${sp} input[aria-label="Zugangsschlüssel"]`, SYNC_TOKEN);
    await p.check(`${sp} input[aria-label="Synchronisation eingeschaltet"]`);
    await p.click(`${sp} [data-role="sync-save"]`);
    await p.waitForSelector('.toast:has-text("Synchronisation gespeichert")');
  };
  const syncNow = async (p) => {
    await p.click('[data-role="settings-link"]');
    await p.click('[data-role="sync-panel"] [data-role="sync-now"]');
    await p.waitForSelector('.toast:has-text("Synchronisiert")');
  };
  const a = await device();
  await a.p.click('[data-role="new-app"]');
  const [picker] = await Promise.all([a.p.waitForEvent('filechooser'), a.p.click('[data-role="template-file"]')]);
  await picker.setFiles({ name: 'fahrzeuge.forgetemplate.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'forge.template', formatVersion: 1, template: { name: 'Fahrzeugverwaltung', createdAt: '2026-12-06T00:00:00.000Z' }, definition: fahrzeugverwaltungTemplate() })) });
  await a.p.waitForSelector('.tabs button:has-text("Fahrzeuge")');
  await a.p.click('.toolbar button:has-text("+ Neu")');
  await a.p.fill('dialog >> label:has-text("Kennzeichen") >> xpath=following-sibling::input', 'HH-SY 1');
  await a.p.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Synchron');
  await a.p.click('dialog button[type="submit"]');
  await a.p.waitForSelector('dialog', { state: 'hidden' });
  await setup(a.p);
  await syncNow(a.p);
  check(await appears(a.p, '[data-role="sync-status"]:has-text("Noch hochzuladen: 0")'), `${tag} Gerät A: Änderungen nicht hochgeladen`);

  // Gerät B: neue, leere Datenbank tritt dem Raum bei – App und Eintrag kommen an, zeitgesteuerte Automationen bleiben aus
  const b = await device();
  await setup(b.p);
  check(!(await b.p.isChecked('[data-role="sync-panel"] input[aria-label="Zeitgesteuerte Automationen auf diesem Gerät ausführen"]')), `${tag} Gerät B: zeitgesteuerte Automationen beim Beitreten nicht ausgeschaltet`);
  await syncNow(b.p);
  check(await appears(b.p, '[data-role="app-link"]:has-text("Fahrzeugverwaltung")'), `${tag} Gerät B: App nicht übernommen`);
  await b.p.click('[data-role="app-link"]:has-text("Fahrzeugverwaltung")');
  check(await appears(b.p, '.grid tbody tr:has-text("HH-SY 1")'), `${tag} Gerät B: Eintrag nicht übernommen`);

  // Änderung auf B kommt auf A an
  await b.p.click('.grid tbody tr:has-text("HH-SY 1")');
  await b.p.fill('dialog >> label:has-text("Hersteller") >> xpath=following-sibling::input', 'Von Gerät B');
  await b.p.click('dialog button[type="submit"]');
  await b.p.waitForSelector('dialog', { state: 'hidden' });
  await syncNow(b.p);
  await syncNow(a.p);
  await a.p.click('[data-role="app-link"]:has-text("Fahrzeugverwaltung")');
  check(await appears(a.p, '.grid tbody tr:has-text("Von Gerät B")'), `${tag} Gerät A: Änderung von Gerät B nicht übernommen`);

  // Endet ein Durchgang, während jemand im Formular arbeitet, bleiben die Eingaben stehen (der Server antwortet hier erst danach)
  await a.p.click('[data-role="settings-link"]');
  const syncOn = '[data-role="sync-panel"] input[aria-label="Synchronisation eingeschaltet"]';
  const [handle] = syncServer.listeners('request');
  let answer;
  const held = new Promise((r) => (answer = r));
  syncServer.removeAllListeners('request').on('request', async (req, res) => (await held, handle(req, res)));
  await a.p.click('[data-role="sync-panel"] [data-role="sync-now"]');
  await a.p.waitForSelector('[data-role="sync-status"]:has-text("Synchronisiere …")');
  await a.p.uncheck(syncOn);
  answer();
  await a.p.waitForSelector('[data-role="sync-status"]:has-text("Zuletzt synchronisiert")');
  check(!(await a.p.isChecked(syncOn)), `${tag} Durchgang verwirft Eingaben im Formular`);
  await a.p.click('[data-role="sync-panel"] [data-role="sync-save"]');
  check(await appears(a.p, '.toast:has-text("Synchronisation ausgeschaltet")') && await appears(a.p, '[data-role="sync-now"][disabled]'), `${tag} Synchronisation lässt sich nicht ausschalten`);
  if (syncErrors.length) console.error(`${tag} Fehler: ${syncErrors.join(' | ')}`);
  check(!syncErrors.length, `${tag} Konsolen- oder Seitenfehler`);
  await a.c.close();
  await b.c.close();
  syncServer.close();
}
// ADR-0098: Offline-Start – eigener Server (eigene Herkunft) mit cuong-os-sw.js; „Netz weg“ = Server trennt jede Verbindung
if (runs('rest')) {
  const state = { down: false, page: html };
  const offSrv = createServer((req, res) => {
    if (state.down) return void req.socket.destroy();
    const path = req.url.split('?')[0];
    if (path === '/app/cuong-os.html') res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(state.page);
    else if (path === '/app/cuong-os-sw.js') res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }).end(swFile);
    else res.writeHead(404).end();
  });
  await new Promise((r) => offSrv.listen(0, '127.0.0.1', r));
  const offUrl = `http://localhost:${offSrv.address().port}/app/cuong-os.html`;
  const tag = '[offline]';
  const offErrors = [];
  const octx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const op = await octx.newPage();
  op.on('pageerror', (e) => offErrors.push(String(e)));
  op.on('console', (m) => m.type() === 'error' && !/ERR_EMPTY_RESPONSE|ERR_CONNECTION|Failed to load resource/.test(m.text()) && offErrors.push(m.text()));
  await op.goto(offUrl);
  await op.waitForSelector('body[data-ready="true"]');
  const cached = await op.evaluate(async () => {
    await navigator.serviceWorker.ready;
    for (let i = 0; i < 50; i++) {
      if (await caches.match(location.href.split('#')[0])) return true;
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  });
  check(cached, `${tag} Offline-Start: Seite wird nicht im Browser vorgehalten`);
  await op.click('[data-role="health-link"]');
  check(await appears(op, '.health-item[data-health-id="offline"].s-ok'), `${tag} Offline-Start: Systemzustand meldet ihn nicht als bereit`);
  // Eintrag anlegen, dann „Netz weg“: Seite startet aus der Kopie, Daten aus dem OPFS sind da
  await op.click('[data-role="new-app"]');
  const [opicker] = await Promise.all([op.waitForEvent('filechooser'), op.click('[data-role="template-file"]')]);
  await opicker.setFiles({ name: 'fahrzeuge.forgetemplate.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'forge.template', formatVersion: 1, template: { name: 'Fahrzeugverwaltung', createdAt: '2026-12-06T00:00:00.000Z' }, definition: fahrzeugverwaltungTemplate() })) });
  await op.waitForSelector('.tabs button:has-text("Fahrzeuge")');
  state.down = true;
  await op.reload();
  const started = await op.waitForSelector('body[data-ready="true"]', { timeout: 15000 }).then(() => true, () => false);
  check(started && (await appears(op, '[data-role="app-link"]:has-text("Fahrzeugverwaltung")')), `${tag} Offline-Start: startet ohne Netz nicht`);
  // Netz wieder da: eine neue Datei ersetzt die Kopie beim nächsten Start (Updates wie bisher)
  state.down = false;
  state.page = Buffer.concat([html, Buffer.from('\n<!-- e2e-neue-version -->\n')]);
  await op.reload();
  await op.waitForSelector('body[data-ready="true"]');
  const fresh = await op.evaluate(() => [...document.childNodes, ...document.documentElement.childNodes, ...document.body.childNodes].some((n) => n.nodeType === 8 && n.data.includes('e2e-neue-version')));
  check(fresh, `${tag} Offline-Start: neue Version kommt mit Netz nicht an`);
  if (offErrors.length) console.error(`${tag} Fehler: ${offErrors.join(' | ')}`);
  check(!offErrors.length, `${tag} Offline-Start: Konsolen- oder Seitenfehler`);
  await octx.close();
  offSrv.close();
}
// ADR-0061: ohne dauerhaften Speicher (per Doppelklick geöffnet, file://) lässt sich die Datenbank trotzdem umbenennen – mit Hinweis
if (runs('rest')) {
  const dir = mkdtempSync(join(tmpdir(), 'forge-e2e-file-'));
  const file = join(dir, 'cuong-os.html');
  writeFileSync(file, html);
  const fctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const fp = await fctx.newPage();
  const tag = '[file]';
  const fileErrors = [];
  fp.on('pageerror', (e) => fileErrors.push(String(e)));
  await fp.goto(`file://${file}`);
  await fp.waitForSelector('body[data-ready="true"]');
  await fp.click('[data-role="db-switch"]');
  await fp.click('[data-role="databases"] li.db-item.active [data-role="db-rename"]');
  await fp.fill('dialog input[aria-label="Name der Datenbank"]', 'Privat');
  await fp.click('dialog button:has-text("Umbenennen")');
  if (fileErrors.length) console.error(`${tag} Seitenfehler: ${fileErrors.join(' | ')}`);
  check((await appears(fp, '[data-role="db-switch"]:has-text("Privat")')) && (await appears(fp, '.toast:has-text("nur bis zum Schließen")')) && !fileErrors.length, `${tag} Datenbank ohne dauerhaften Speicher nicht umbenannt`);
  await fctx.close();
}
await browser.close();
server.close();
api.close();
relay.close();
lmStudio.close();
if (failures.length) {
  console.error('E2E FEHLGESCHLAGEN:\n- ' + failures.join('\n- '));
  process.exit(1);
}
console.log('E2E bestanden.');
