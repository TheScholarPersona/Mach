// Feature-Katalog für CUONG OS: node tools/feature-catalog/cli.mjs check|build|discover [--reports DIR] [--out DIR]
// YAML unter catalog/ ist die einzige Quelle; Ansicht und JSON werden erzeugt. Siehe docs/feature-katalog.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { discover } from './discover.mjs';
import { loadCatalog } from './schema.mjs';
import { readReports } from './reports.mjs';
import { analyze } from './analyze.mjs';
import { renderView } from './view.mjs';

/** Prüft und liefert alles, was Ansicht und Ausgabe brauchen. */
export function run(root, { reports } = {}) {
  const loaded = loadCatalog(join(root, 'catalog'));
  const discovered = discover(root);
  const results = reports ? readReports(resolve(root, reports)) : null;
  const { issues, status } = analyze(root, loaded, discovered, results);
  return { loaded, discovered, results, issues, status };
}

export function viewData(r) {
  const { loaded, issues, status } = r;
  const decorate = (f) => {
    const s = status.get(f.id);
    return { ...f, proven: s?.proven ?? 'offen', criteria: (s?.criteria ?? []).map((c) => ({ ...c, evidence: c.evidence.map(({ body: _b, ...e }) => e) })) };
  };
  const features = loaded.features.map(decorate);
  const review = loaded.review.map(decorate);
  const proven = features.filter((f) => f.proven === 'nachgewiesen').length;
  const areas = (loaded.catalog.areas ?? []).map((a) => ({ id: a.id, title: a.title, summary: a.summary, status: a.status, groups: a.groups ?? [], count: features.filter((f) => f.area === a.id).length }));
  const comparisons = (loaded.catalog.comparisons ?? []).map((c) => ({ id: c.id, title: c.title, gaps: loaded.comparisons[c.id]?.gaps ?? [] }));
  const errs = issues.filter((i) => i.level === 'error').length;
  return {
    title: 'CUONG OS – Feature-Katalog',
    subtitle: `${r.results ? 'Mit Testergebnissen' : 'Nur statisch geprüft (ohne Testberichte)'} · ${errs} Fehler, ${issues.filter((i) => i.level === 'warning').length} Warnungen, ${issues.filter((i) => i.level === 'hint').length} Hinweise`,
    stats: [
      ['Bereiche', areas.length],
      ['katalogisiert', areas.filter((a) => a.status === 'katalogisiert').length],
      ['Features', features.length],
      ['nachgewiesen', proven],
      ['im Prüfbestand', review.length],
      ['Lücken ggü. Studio 3.0', comparisons.reduce((n, c) => n + c.gaps.filter((g) => g.status !== 'bewusst-anders').length, 0)],
    ],
    areas,
    features,
    review,
    comparisons,
    issues,
  };
}

function main(argv) {
  const [cmd = 'check', ...rest] = argv;
  const opt = (name) => {
    const i = rest.indexOf(name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const root = resolve(new URL('../..', import.meta.url).pathname);
  if (cmd === 'discover') {
    console.log(JSON.stringify(discover(root), null, 2));
    return 0;
  }
  const r = run(root, { reports: opt('--reports') });
  const levels = { error: 'FEHLER', warning: 'WARNUNG', hint: 'Hinweis' };
  const showHints = rest.includes('--hints');
  for (const i of r.issues) if (i.level !== 'hint' || showHints) console.log(`${levels[i.level]} [${i.code}] ${i.where}: ${i.message}`);
  const errs = r.issues.filter((i) => i.level === 'error').length;
  const features = r.loaded.features.length;
  const proven = [...r.status.values()].filter((s) => s.proven === 'nachgewiesen').length;
  console.log(`Feature-Katalog: ${features} Features, ${proven} nachgewiesen, ${r.loaded.review.length} im Prüfbestand · ${errs} Fehler, ${r.issues.filter((i) => i.level === 'warning').length} Warnungen, ${r.issues.filter((i) => i.level === 'hint').length} Hinweise${r.results ? '' : ' (nur statisch – ohne --reports)'}`);
  if (cmd === 'build') {
    const out = resolve(root, opt('--out') ?? 'catalog/dist');
    mkdirSync(out, { recursive: true });
    const data = viewData(r);
    writeFileSync(join(out, 'catalog.json'), `${JSON.stringify(data, null, 2)}\n`);
    writeFileSync(join(out, 'feature-katalog.html'), renderView(data));
    console.log(`Ansicht: ${join(out, 'feature-katalog.html')}`);
  }
  return errs ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) process.exitCode = main(process.argv.slice(2));
