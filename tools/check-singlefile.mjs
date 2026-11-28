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
const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1];
if (!csp) errors.push('CSP fehlt');
else if (/unsafe-inline|'unsafe-eval'/.test(csp)) errors.push(`unsichere CSP-Quelle: ${csp}`);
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
