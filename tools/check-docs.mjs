#!/usr/bin/env node
/**
 * Prüft Dokumentation und Auslieferung (ADR-0074, Feedback F-008) – was bisher nur als Regel in den Stage-Contracts stand:
 *  1. Jede ADR-Datei hat eine Zeile in docs/adr/README.md, und jeder Verweis dort führt zu einer vorhandenen ADR.
 *  2. release/SHA256SUMS nennt cuong-os.html, feature-katalog.html, cuong-os-relay.mjs und cuong-os-sw.js mit den richtigen Prüfsummen.
 *  3. Links und Pfadangaben in Einstieg, Workflows und Feedback (AGENTS.md, docs/CONTEXT.md, docs/workflows/, docs/feedback/)
 *     führen zu vorhandenen Dateien; Verweise in allen übrigen Markdown-Dateien unter docs/ ebenso.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';

const ADR_FILE = /^(\d{4})-[\w-]+\.md$/;

/** ADR-Dateien ohne Eintrag in der README und README-Verweise ohne Datei. */
export function checkAdrIndex(files, readme) {
  const errors = [];
  const linked = new Set([...readme.matchAll(/\]\((\d{4}-[\w-]+\.md)\)/g)].map((m) => m[1]));
  for (const f of files) {
    if (!ADR_FILE.test(f) || f.startsWith('0000-')) continue;
    if (!linked.has(f)) errors.push(`docs/adr/README.md: Zeile für ${f} fehlt`);
  }
  const present = new Set(files);
  for (const l of linked) if (!present.has(l)) errors.push(`docs/adr/README.md: verweist auf fehlende Datei ${l}`);
  const numbers = new Map();
  for (const f of files) {
    const n = ADR_FILE.exec(f)?.[1];
    if (!n) continue;
    if (numbers.has(n)) errors.push(`docs/adr: Nummer ${n} doppelt (${numbers.get(n)}, ${f})`);
    numbers.set(n, f);
  }
  return errors;
}

export const RELEASE_FILES = ['cuong-os.html', 'feature-katalog.html', 'cuong-os-relay.mjs', 'cuong-os-sw.js', 'cuong-os-apple.mjs', 'cuong-os-server.mjs'];

/** Prüfsummendatei gegen die Dateien: `read(name)` liefert den Inhalt oder null. */
export function checkChecksums(sums, read, expected = RELEASE_FILES) {
  const errors = [];
  const listed = new Map();
  for (const [i, line] of sums.split('\n').entries()) {
    if (!line.trim()) continue;
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (!m) {
      errors.push(`release/SHA256SUMS:${i + 1}: Zeile nicht im Format „<sha256>  <datei>“`);
      continue;
    }
    listed.set(m[2], m[1]);
  }
  for (const name of expected) if (!listed.has(name)) errors.push(`release/SHA256SUMS: ${name} fehlt`);
  for (const [name, hash] of listed) {
    const data = read(name);
    if (data === null) errors.push(`release/SHA256SUMS: Datei ${name} fehlt in release/`);
    else if (createHash('sha256').update(data).digest('hex') !== hash) {
      errors.push(`release/SHA256SUMS: Prüfsumme von ${name} stimmt nicht – Stage 05, Schritt 1 erneut ausführen`);
    }
  }
  return errors;
}

/** Ziele von Markdown-Links `[x](ziel)`, ohne Netzadressen, Anker und Code-Blöcke. */
export function markdownLinks(text) {
  const out = [];
  const lines = stripCode(text).split('\n');
  for (const [i, line] of lines.entries()) {
    for (const m of line.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const target = m[1].split('#')[0];
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      out.push({ line: i + 1, target: decodeURI(target) });
    }
  }
  return out;
}

const ROOTS = ['apps', 'packages', 'tools', 'tests', 'schema', 'catalog', 'release', 'docs'];

/** Pfadangaben in `…` (relativ zur Wurzel des Repositorys); Platzhalter wie <name>, NN, * oder {x} werden übersprungen. */
export function codePaths(text) {
  const out = [];
  const lines = stripCode(text, false).split('\n');
  for (const [i, line] of lines.entries()) {
    for (const m of line.matchAll(/`([^`\s]+)`/g)) {
      const p = m[1].replace(/[.,;:]$/, '');
      if (!ROOTS.some((r) => p.startsWith(`${r}/`))) continue;
      if (/[<>{}*]|\bNN/.test(p)) continue;
      // Build-Ausgaben (dist/) entstehen erst nach `pnpm build`; lint läuft in der CI vorher.
      if (/(^|\/)dist(\/|$)/.test(p)) continue;
      out.push({ line: i + 1, path: p.replace(/\/$/, '') });
    }
  }
  return out;
}

/** Code-Blöcke durch Leerzeilen ersetzen (Zeilennummern bleiben); optional auch Inline-Code. */
function stripCode(text, inline = true) {
  let inBlock = false;
  return text
    .split('\n')
    .map((l) => {
      if (/^\s*```/.test(l)) {
        inBlock = !inBlock;
        return '';
      }
      if (inBlock) return '';
      return inline ? l.replace(/`[^`]*`/g, '') : l;
    })
    .join('\n');
}

/** Links (relativ zur Datei) und – wenn `paths` – Pfadangaben (relativ zur Wurzel) prüfen. */
export function checkReferences(file, text, exists, paths) {
  const errors = [];
  for (const { line, target } of markdownLinks(text)) {
    const p = normalize(join(dirname(file), target));
    if (!exists(p)) errors.push(`${file}:${line}: Link auf fehlende Datei ${target}`);
  }
  if (paths) {
    for (const { line, path } of codePaths(text)) if (!exists(path)) errors.push(`${file}:${line}: Pfad ${path} gibt es nicht`);
  }
  return errors;
}

function walk(dir, ext) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p, ext) : p.endsWith(ext) ? [p] : [];
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = new URL('..', import.meta.url).pathname;
  const at = (p) => join(root, p);
  const errors = [];

  errors.push(...checkAdrIndex(readdirSync(at('docs/adr')), readFileSync(at('docs/adr/README.md'), 'utf8')));

  const read = (name) => (existsSync(at(`release/${name}`)) ? readFileSync(at(`release/${name}`)) : null);
  errors.push(...checkChecksums(readFileSync(at('release/SHA256SUMS'), 'utf8'), read));

  const strict = (f) => f === 'AGENTS.md' || f === 'docs/CONTEXT.md' || f.startsWith('docs/workflows/') || f.startsWith('docs/feedback/');
  const files = ['AGENTS.md', ...walk(at('docs'), '.md').map((f) => relative(root, f))];
  const exists = (p) => existsSync(at(p));
  for (const f of files) errors.push(...checkReferences(f, readFileSync(at(f), 'utf8'), exists, strict(f)));

  if (errors.length) {
    for (const e of errors.slice(0, 50)) console.error(e);
    console.error(`${errors.length} Fehler in Dokumentation oder Auslieferung`);
    process.exit(1);
  }
  console.log(`Dokumentation stimmig (${files.length} Markdown-Dateien, ADR-Index, release/SHA256SUMS).`);
}
