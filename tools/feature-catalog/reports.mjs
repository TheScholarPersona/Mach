// JUnit-XML lesen (Vitest-Bericht, E2E-Bericht): Ergebnis je Testfall.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENT[e] ?? m)));
const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? decode(m[1]) : null;
};

/** Liest alle *.xml unter `dir`: Map Datei → Map Testname → 'passed' | 'failed' | 'skipped'. */
export function readReports(dir) {
  const results = new Map();
  if (!dir || !existsSync(dir)) return null;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.xml'))) {
    const xml = readFileSync(join(dir, f), 'utf8');
    for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const file = attr(m[1], 'classname');
      const name = attr(m[1], 'name');
      if (!file || !name) continue;
      const inner = m[3] ?? '';
      const status = /<(failure|error)\b/.test(inner) ? 'failed' : /<skipped\b/.test(inner) ? 'skipped' : 'passed';
      const byFile = results.get(file) ?? new Map();
      // Mehrfach (z. B. E2E hell/dunkel, parametrisiert): schlechtestes Ergebnis zählt
      const prev = byFile.get(name);
      byFile.set(name, prev === 'failed' || status === 'failed' ? 'failed' : prev === 'skipped' || status === 'skipped' ? 'skipped' : 'passed');
      results.set(file, byFile);
    }
  }
  return results;
}

/** Ergebnis eines Nachweises: exakter Name oder „… > Titel“ (Vitest verschachtelt describe-Titel). */
export function resultOf(results, file, test) {
  const byFile = results?.get(file);
  if (!byFile) return 'not-run';
  const hits = [...byFile].filter(([name]) => name === test || name.endsWith(` > ${test}`) || name.replace(/ \[[^\]]*\]$/, '') === test);
  if (!hits.length) return 'not-run';
  return hits.some(([, s]) => s === 'failed') ? 'failed' : hits.some(([, s]) => s === 'skipped') ? 'skipped' : 'passed';
}
