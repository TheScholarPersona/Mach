// Prüft die Single-File-Regeln (ADR-0021) für einen Build-Ordner:
// genau die erwartete Datei, Größenbudget, keine externen Verweise, CSP ohne unsichere Quellen, reproduzierbarer Build.
// Aufruf: node tools/check-singlefile.mjs <dist-ordner> <dateiname> [--no-rebuild]
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [dirArg, fileName] = process.argv.slice(2);
const dist = resolve(dirArg);
const BUDGET = 3 * 1024 * 1024;
const errors = [];
const sha = () => createHash('sha256').update(readFileSync(join(dist, fileName))).digest('hex');

const files = readdirSync(dist);
if (files.length !== 1 || files[0] !== fileName) errors.push(`Erwartet genau ${fileName}, gefunden: ${files.join(', ')}`);
const html = readFileSync(join(dist, fileName), 'utf8');
const size = statSync(join(dist, fileName)).size;
if (size > BUDGET) errors.push(`${fileName}: ${size} Bytes > Budget ${BUDGET}`);
const external = [...html.matchAll(/<(?:script|link|img|iframe|source)\b[^>]*\b(?:src|href)\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]).filter((u) => !/^(data:|blob:|#)/.test(u));
if (external.length) errors.push(`externe Verweise: ${external.join(', ')}`);
// CSP kommt aus dem Boot-Skript (erstes Element im <head>, ADR-0035): strikt für FORGE, eigene für den HTML-App-Runner
const head = html.slice(0, html.indexOf('</head>'));
const boot = /<head>\s*<script>([\s\S]*?)<\/script>/.exec(head)?.[1] ?? '';
const pol = /var S=("(?:[^"\\]|\\.)*"),R=("(?:[^"\\]|\\.)*")[,;]/.exec(boot);
if (!boot || !pol) errors.push('Boot-Skript mit CSP fehlt (muss erstes Element im <head> sein)');
else {
  const strict = JSON.parse(pol[1]);
  const runner = JSON.parse(pol[2]);
  if (/unsafe-inline|'unsafe-eval'/.test(strict)) errors.push(`unsichere CSP-Quelle: ${strict}`);
  if (!/frame-src 'self'/.test(strict)) errors.push('strikte CSP: frame-src muss auf \'self\' begrenzt sein');
  for (const d of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "worker-src 'none'", "form-action 'none'", "base-uri 'none'"]) if (!runner.includes(d)) errors.push(`Runner-CSP ohne ${d}`);
  if (/https?:|\*|'self'/.test(runner)) errors.push(`Runner-CSP erlaubt Netzwerk/Herkunft: ${runner}`);
  if (!boot.includes("self.origin==='null'") || !boot.includes('window.parent!==window')) errors.push('Boot-Skript prüft die opake Sandbox nicht');
  // Netz-Freigaben (ADR-0046): Standard ist „connect-src 'none'“; das Boot-Skript ersetzt es nur durch geprüfte Einträge und nie im Runner
  if (!strict.includes("connect-src 'none'")) errors.push("strikte CSP muss standardmäßig connect-src 'none' enthalten");
  if (!/if\(!r\)\{var a=D;/.test(boot) || !boot.includes('P.test(a[i])')) errors.push('Boot-Skript übernimmt Netz-Freigaben ungeprüft oder auch im Runner');
  // Offline-Start (ADR-0098): worker-src wird nur außerhalb des Runners und nur um die eine Worker-Datei erweitert
  if (!strict.includes('worker-src blob:')) errors.push('strikte CSP: worker-src muss standardmäßig auf blob: begrenzt sein');
  const ext = boot.indexOf("S.replace('worker-src blob:'");
  if (ext >= 0 && (ext < boot.indexOf('if(!r){') || !boot.includes('"cuong-os-sw.js"'))) errors.push('Boot-Skript erweitert worker-src im Runner oder um mehr als cuong-os-sw.js');
  if (/<meta[^>]+http-equiv="Content-Security-Policy"/i.test(html)) errors.push('zusätzliche statische CSP gefunden – nur das Boot-Skript setzt sie');
  // Jeder echte <script>/<style>-Block (wie der Parser ihn liest) muss mit seinem Hash in der strikten CSP stehen
  const hash = (t) => `'sha256-${createHash('sha256').update(t, 'utf8').digest('base64')}'`;
  const lower = html.toLowerCase();
  const re = /<(script|style)\b[^>]*>/gi;
  let m;
  let first = true;
  while ((m = re.exec(html))) {
    const tag = m[1].toLowerCase();
    const end = lower.indexOf(`</${tag}`, m.index + m[0].length);
    if (end < 0) break;
    const body = html.slice(m.index + m[0].length, end);
    re.lastIndex = end + tag.length + 2;
    if (tag === 'script' && first) {
      first = false; // Boot-Skript selbst (setzt die CSP)
      continue;
    }
    if (!strict.includes(hash(body))) errors.push(`${tag}-Block (${body.length} Zeichen) fehlt in der CSP – würde blockiert`);
  }
}
console.log(`${fileName}: ${(size / 1024).toFixed(0)} KB, sha256 ${sha().slice(0, 16)}…`);

if (!process.argv.includes('--no-rebuild') && !errors.length) {
  const before = sha();
  execSync('pnpm --filter @forge/web run build', { stdio: 'ignore' });
  if (sha() !== before) errors.push('Build nicht reproduzierbar (zweiter Build weicht ab)');
}

if (errors.length) {
  console.error('Single-File-Prüfung FEHLGESCHLAGEN:\n- ' + errors.join('\n- '));
  process.exit(1);
}
console.log('Single-File-Prüfung bestanden.');
