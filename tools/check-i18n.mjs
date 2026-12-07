#!/usr/bin/env node
/**
 * Prüft die Übersetzungen der Oberfläche (ADR-0068): Jeder Text in `__('…')` (deutsche Quelle als Schlüssel) braucht einen
 * Eintrag in apps/forge-web/src/i18n/en.json mit denselben Platzhaltern `{name}`; Einträge ohne Verwendung sind Fehler.
 * Erlaubt sind nur Zeichenketten in einfachen oder doppelten Anführungszeichen (keine Template-Strings) – sonst wäre der
 * Schlüssel zur Laufzeit ein anderer als hier geprüft.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export function extract(source) {
  const keys = [];
  const bad = [];
  const re = /(?<![\w$.])__\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|(`|[^)'"\s]))/g;
  for (const m of source.matchAll(re)) {
    if (m[3] !== undefined) {
      bad.push(source.slice(0, m.index).split('\n').length);
      continue;
    }
    const raw = m[1] ?? m[2];
    keys.push(raw.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c)));
  }
  return { keys, bad };
}

const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

export function check(files, dict) {
  const errors = [];
  const used = new Set();
  for (const [file, src] of files) {
    const { keys, bad } = extract(src);
    for (const line of bad) errors.push(`${file}:${line}: __() braucht eine Zeichenkette in '…' oder "…"`);
    for (const k of keys) {
      used.add(k);
      if (!(k in dict)) errors.push(`${file}: keine englische Übersetzung für „${k}“`);
      else if (placeholders(k) !== placeholders(dict[k])) errors.push(`${file}: Platzhalter passen nicht für „${k}“`);
      else if (!dict[k].trim()) errors.push(`${file}: leere Übersetzung für „${k}“`);
    }
  }
  for (const k of Object.keys(dict)) if (!used.has(k)) errors.push(`en.json: „${k}“ wird nicht verwendet`);
  return { errors, keys: used.size };
}

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = new URL('..', import.meta.url).pathname;
  const src = join(root, 'apps/forge-web/src');
  const files = walk(src).filter((f) => !f.endsWith('i18n.ts')).map((f) => [relative(root, f), readFileSync(f, 'utf8')]);
  const dict = JSON.parse(readFileSync(join(src, 'i18n/en.json'), 'utf8'));
  const { errors, keys } = check(files, dict);
  if (errors.length) {
    for (const e of errors.slice(0, 50)) console.error(e);
    console.error(`${errors.length} Fehler in den Übersetzungen`);
    process.exit(1);
  }
  console.log(`Übersetzungen vollständig (${keys} Texte, Englisch).`);
}
