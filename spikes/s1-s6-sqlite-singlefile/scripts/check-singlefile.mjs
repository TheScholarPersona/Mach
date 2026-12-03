// Prüft die Single-File-Regeln aus ADR-0021 für den Spike:
// genau die erwarteten HTML-Dateien, Größenbudget, keine externen Verweise, CSP vorhanden, reproduzierbarer Build.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dist = new URL('../dist/', import.meta.url).pathname;
const BUDGET_BYTES = 3 * 1024 * 1024;
const expected = ['forge-spike-nocsp.html', 'forge-spike.html'];
const errors = [];
const sha = (f) => createHash('sha256').update(readFileSync(join(dist, f))).digest('hex');

const files = readdirSync(dist).sort();
if (JSON.stringify(files) !== JSON.stringify(expected)) errors.push(`Unerwartete Dateien in dist/: ${files.join(', ')}`);

for (const f of files) {
  const html = readFileSync(join(dist, f), 'utf8');
  const size = statSync(join(dist, f)).size;
  if (size > BUDGET_BYTES) errors.push(`${f}: ${size} Bytes > Budget ${BUDGET_BYTES}`);
  const external = [...html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]).filter((u) => !/^(data:|blob:|#)/.test(u));
  if (external.length) errors.push(`${f}: externe Verweise ${external.join(', ')}`);
  if (f === 'forge-spike.html' && !html.includes('http-equiv="Content-Security-Policy"')) errors.push(`${f}: CSP fehlt`);
  if (/unsafe-inline|'unsafe-eval'/.test(html.match(/Content-Security-Policy" content="([^"]*)"/)?.[1] ?? '')) errors.push(`${f}: unsichere CSP-Quelle`);
  console.log(`${f}: ${(size / 1024).toFixed(0)} KB, sha256 ${sha(f).slice(0, 16)}…`);
}

const before = Object.fromEntries(files.map((f) => [f, sha(f)]));
execSync('node scripts/build-all.mjs', { stdio: 'ignore', cwd: new URL('..', import.meta.url).pathname });
for (const f of files) if (sha(f) !== before[f]) errors.push(`${f}: Build nicht reproduzierbar (Prüfsumme weicht ab)`);

if (errors.length) {
  console.error('FEHLER:\n- ' + errors.join('\n- '));
  process.exit(1);
}
console.log('Single-File-Prüfung bestanden (inkl. bytegleichem Zweit-Build).');
