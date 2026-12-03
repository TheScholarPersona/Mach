// Prüfregeln (Leitfaden Abschnitt 5.1, auf CUONG OS übertragen). Die Prüfung legt nie selbst Features an – sie meldet nur.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { KINDS, owns } from './discover.mjs';
import { analyzeBody, exportedNames, findTest } from './testbody.mjs';
import { resultOf } from './reports.mjs';

const KIND_CODE = { api: 'UNKNOWN_API', commands: 'UNKNOWN_COMMAND', events: 'UNKNOWN_EVENT', routes: 'UNKNOWN_ROUTE' };
const KIND_LABEL = { api: 'Schnittstellen-Methode', commands: 'Command', events: 'Ereignis', routes: 'Seite' };

/**
 * @returns {{ issues: object[], status: Map<string, object> }}
 *   status je Feature: { proven: 'nachgewiesen' | 'teilweise' | 'offen', criteria: [{ id, evidence: [{…, result, static }] }] }
 */
export function analyze(root, loaded, discovered, results) {
  const { catalog, features, review, comparisons } = loaded;
  const issues = [...loaded.errors];
  const add = (code, level, where, message) => issues.push({ code, level, where, message });
  const areas = new Map((catalog.areas ?? []).map((a) => [a.id, a]));
  const groups = new Map((catalog.areas ?? []).flatMap((a) => (a.groups ?? []).map((g) => [g.id, a.id])));
  const all = [...features, ...review];
  const ids = new Set();
  for (const f of all) {
    if (ids.has(f.id)) add('DUPLICATE_ID', 'error', f.file, `Feature-ID „${f.id}“ doppelt`);
    ids.add(f.id);
  }

  // Zuordnung: jeder Bestandteil gehört genau einem Bereich und ist einem Feature, dem Prüfbestand oder einer Ausnahme zugeordnet
  const excluded = (kind, item) => (catalog.exclusions?.[kind] ?? []).some((x) => x.item === item);
  for (const kind of KINDS) {
    for (const item of discovered[kind]) {
      if (excluded(kind, item)) continue;
      const owners = (catalog.areas ?? []).filter((a) => (a.owns?.[kind] ?? []).some((p) => owns(p, item)));
      if (!owners.length) {
        add('UNOWNED', 'error', `${kind}:${item}`, `${KIND_LABEL[kind]} „${item}“ gehört keinem Bereich`);
        continue;
      }
      if (owners.length > 1) add('UNOWNED', 'error', `${kind}:${item}`, `${KIND_LABEL[kind]} „${item}“ wird von mehreren Bereichen beansprucht (${owners.map((o) => o.id).join(', ')})`);
      const used = all.some((f) => (f.technical?.[kind] ?? []).includes(item));
      if (!used) {
        const cat = owners.some((o) => o.status === 'katalogisiert');
        add('UNASSIGNED', cat ? 'error' : 'hint', `${kind}:${item}`, `${KIND_LABEL[kind]} „${item}“ (Bereich ${owners[0].id}) ist keinem Feature zugeordnet`);
      }
    }
  }

  const status = new Map();
  for (const f of all) {
    const inReview = f.file === 'review.yaml';
    const where = `${f.file} › ${f.id}`;
    if (!inReview) {
      if (!areas.has(f.area)) add('UNKNOWN_AREA', 'error', where, `Bereich „${f.area}“ unbekannt`);
      if (groups.get(f.group) !== f.area) add('UNKNOWN_GROUP', 'error', where, `Gruppe „${f.group}“ gehört nicht zum Bereich „${f.area}“`);
    }
    for (const kind of KINDS) for (const item of f.technical?.[kind] ?? []) if (!discovered[kind].includes(item)) add(KIND_CODE[kind], 'error', where, `${KIND_LABEL[kind]} „${item}“ existiert nicht (mehr)`);
    for (const c of f.technical?.components ?? []) if (!existsSync(join(root, c))) add('UNKNOWN_COMPONENT', 'error', where, `Quelldatei „${c}“ fehlt`);
    for (const d of f.dependsOn ?? []) if (!ids.has(d)) add('UNKNOWN_DEPENDENCY', 'error', where, `dependsOn „${d}“ ins Leere`);

    const acceptance = f.acceptance ?? [];
    const evidence = f.evidence ?? [];
    const level = inReview ? 'hint' : 'error';
    if (!evidence.length) add('EVIDENCE_MISSING', level, where, 'kein Nachweis');
    if (!acceptance.some((a) => a.kind === 'effekt')) add('ACCEPTANCE_MISSING', level, where, 'kein Akzeptanzkriterium der Art „effekt“ (N1)');
    for (const r of f.rules ?? []) {
      const code = typeof r === 'object' ? r.code : null;
      if (code && !acceptance.some((a) => a.kind === 'regel' && a.code === code)) add('RULE_WITHOUT_ACCEPTANCE', level, where, `Regel mit Code „${code}“ ohne Kriterium der Art „regel“ (N1)`);
    }
    const accIds = new Set(acceptance.map((a) => a.id));
    // Bezug: Bestandteile, Dateinamen und exportierte Namen der Komponenten
    const components = f.technical?.components ?? [];
    const related = [...KINDS.flatMap((k) => f.technical?.[k] ?? []), ...components.map((c) => c.split('/').pop()), ...components.flatMap((c) => exportedNames(root, c))];
    const evStatus = evidence.map((e) => {
      const ew = `${where} › ${e.file} › ${e.test}`;
      if (!e.covers?.length || e.covers.some((c) => !accIds.has(c))) add('EVIDENCE_UNLINKED', level, ew, 'Nachweis ohne „covers“ oder mit unbekanntem Kriterium (N2)');
      const t = findTest(root, e.file, e.test);
      if (!t.found) add('UNKNOWN_TEST', level, ew, 'Test nicht (mehr) in der Datei');
      const body = t.found ? analyzeBody(t.body, e.kind === 'e2e' ? [] : related, null, t.helpers) : null;
      if (body && !body.hasAssertion) add('EVIDENCE_NO_ASSERTION', level, ew, 'Testkörper ohne Zusicherung (N4)');
      if (body?.statusOnly) add('EVIDENCE_STATUS_ONLY', 'warning', ew, 'Testkörper sichert nur Status/Existenz zu (N4) – Review nötig');
      if (body && !body.touches) add('EVIDENCE_UNRELATED', 'warning', ew, 'Testkörper berührt keinen Bestandteil des Features (N4) – Review nötig');
      const result = results ? resultOf(results, e.file, e.test) : 'static';
      if (result === 'failed') add('EVIDENCE_FAILED', level, ew, 'im Testlauf fehlgeschlagen');
      if (result === 'skipped') add('EVIDENCE_SKIPPED', level, ew, 'übersprungen – zählt nie als bestanden');
      if (result === 'not-run') add('EVIDENCE_NOT_RUN', level, ew, 'kam im Testlauf nicht vor');
      return { ...e, result, found: t.found, body: t.found ? t.body : '' };
    });
    // Regel-Kriterien mit Code: mindestens ein abdeckender Test enthält den Code (N6)
    for (const a of acceptance.filter((x) => x.kind === 'regel' && x.code)) {
      const cover = evStatus.filter((e) => e.covers?.includes(a.id));
      if (cover.length && !cover.some((e) => e.body.includes(a.code))) add('RULE_CODE_NOT_ASSERTED', level, `${where} › ${a.id}`, `Fehlercode „${a.code}“ kommt in keinem abdeckenden Test vor (N6)`);
    }
    const ok = (e) => e.found && (e.result === 'passed' || e.result === 'static');
    const criteria = acceptance.map((a) => ({ ...a, evidence: evStatus.filter((e) => e.covers?.includes(a.id)) }));
    for (const c of criteria) if (!c.evidence.some(ok)) add('ACCEPTANCE_UNCOVERED', level, `${where} › ${c.id}`, results ? 'Kriterium ohne bestandenen Nachweis (N3)' : 'Kriterium ohne Nachweis (N3)');
    const proven = criteria.length && criteria.every((c) => c.evidence.some(ok)) ? 'nachgewiesen' : criteria.some((c) => c.evidence.some(ok)) ? 'teilweise' : 'offen';
    status.set(f.id, { proven, criteria, evidence: evStatus });
    for (const cmp of catalog.comparisons ?? []) if (cmp.complete && !inReview && !f.comparisons?.[cmp.id]) add('COMPARISON_MISSING', 'error', where, `Einstufung für „${cmp.id}“ fehlt`);
  }
  for (const [id, doc] of Object.entries(comparisons)) for (const g of doc.gaps ?? []) if (g.area && !areas.has(g.area)) add('UNKNOWN_AREA', 'error', `comparisons/${id}.yaml › ${g.id}`, `Bereich „${g.area}“ unbekannt`);
  return { issues, status };
}
