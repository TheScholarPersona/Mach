// Tests des Katalog-Werkzeugs – zugleich Nachweise für den Bereich „katalog“ (docs/feature-katalog.md).
import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { run, viewData } from '../cli.mjs';
import { renderView } from '../view.mjs';
import { readReports, resultOf } from '../reports.mjs';
import { findTest } from '../testbody.mjs';

const ROOT = resolve(new URL('../../..', import.meta.url).pathname);

/** Kleines Beispielprojekt: Schnittstelle mit zwei Methoden, ein Command, ein Ereignis, eine Seite, Tests und Katalog. */
function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'katalog-'));
  const base = {
    'apps/forge-web/src/worker/protocol.ts': 'export interface ForgeApi {\n  notizAnlegen(t: string): Promise<void>;\n  notizenLesen(): Promise<string[]>;\n}\n',
    'packages/app-service/src/types.ts': "export type Command = { type: 'notiz.create' };\nexport type DomainEvent = { type: 'notiz.created' };\n",
    'apps/forge-web/src/main.ts': "type Route = { kind: 'notizen' };\n",
    'packages/notiz/src/notiz.ts': 'export function notizAnlegen(t: string) { return t; }\n',
    'packages/notiz/test/notiz.test.ts': [
      "it('legt eine Notiz an und liest sie wieder', () => { expect(notizAnlegen('a')).toEqual('a'); });",
      "it('nur Status', () => { expect(r.ok).toBe(true); });",
      "it('ohne Zusicherung', () => { notizAnlegen('a'); });",
      "it('ohne Bezug', () => { expect(1 + 1).toEqual(2); });",
      "it('lehnt leere Notiz ab', () => { expect(fehler.code).toBe('notiz.leer'); notizAnlegen(''); });",
    ].join('\n'),
    'catalog/catalog.yaml': `schemaVersion: 1
areas:
  - id: notizen
    title: Notizen
    summary: Notizen erfassen.
    status: katalogisiert
    owns: { api: [notizAnlegen, notizenLesen], commands: [notiz], events: [notiz], routes: [notizen] }
    groups: [{ id: notizen.erfassen, title: Erfassen }]
`,
    'catalog/features/notizen.yaml': `area: notizen
features:
  - id: notizen.anlegen
    title: Notiz anlegen
    group: notizen.erfassen
    summary: Legt eine Notiz an.
    usage: [{ channel: api, text: notizAnlegen }]
    technical: { components: [packages/notiz/src/notiz.ts], api: [notizAnlegen, notizenLesen], commands: [notiz.create], events: [notiz.created], routes: [notizen] }
    acceptance: [{ id: angelegt, kind: effekt, text: Die Notiz ist danach lesbar. }]
    evidence: [{ kind: unit, file: packages/notiz/test/notiz.test.ts, test: legt eine Notiz an und liest sie wieder, covers: [angelegt] }]
`,
    ...files,
  };
  for (const [p, c] of Object.entries(base)) {
    if (c === null) continue;
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), c);
  }
  return root;
}
const codes = (r, level) => r.issues.filter((i) => !level || i.level === level).map((i) => i.code);

// Die beiden ersten Tests lesen das ganze Repository (Katalog, Quellen, alle Testdateien). Auf langsamen CI-Rechnern dauert der erste,
// kalte Durchlauf länger als die Vorgabe von 5 s – daher eine eigene, großzügige Zeitgrenze statt einer Wiederholung.
const WHOLE_REPO_MS = 60_000;

describe('Feature-Katalog (Werkzeug)', () => {
  it('hat keine Fehler: der echte CUONG-OS-Katalog besteht die statische Prüfung', () => {
    const r = run(ROOT);
    expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(r.loaded.features.length).toBeGreaterThan(0);
  }, WHOLE_REPO_MS);

  it('ordnet jeden erkannten Bestandteil genau einem Bereich zu', () => {
    const r = run(ROOT);
    expect(codes(r).filter((c) => c === 'UNOWNED')).toEqual([]);
    expect(Object.values(r.discovered).flat().length).toBeGreaterThan(80);
    const ok = run(fixture({}));
    expect(codes(ok, 'error')).toEqual([]);
    const missing = run(fixture({ 'apps/forge-web/src/worker/protocol.ts': 'export interface ForgeApi {\n  notizAnlegen(): void;\n  notizenLesen(): void;\n  fremd(): void;\n}\n' }));
    expect(missing.issues.find((i) => i.code === 'UNOWNED')?.where).toBe('api:fremd');
  }, WHOLE_REPO_MS);

  it('erzeugt eine eigenständige Ansicht', () => {
    const html = renderView(viewData(run(fixture({}))));
    expect(html).toContain('Content-Security-Policy');
    expect(html).not.toMatch(/<(script|link|img)[^>]+(src|href)=["']https?:/);
    expect(html).not.toContain("'unsafe-inline'");
    expect(html).toContain('"notizen.anlegen"');
    expect(html).not.toMatch(/innerHTML/);
  });

  it('verlangt mindestens einen Nachweis und ein Effekt-Kriterium', () => {
    const r = run(fixture({ 'catalog/features/notizen.yaml': 'area: notizen\nfeatures:\n  - { id: notizen.anlegen, title: A, group: notizen.erfassen, summary: S, technical: { api: [notizAnlegen, notizenLesen], commands: [notiz.create], events: [notiz.created], routes: [notizen] } }\n' }));
    expect(codes(r, 'error')).toEqual(expect.arrayContaining(['EVIDENCE_MISSING', 'ACCEPTANCE_MISSING']));
  });

  it('legt nie selbst Features an', () => {
    const root = fixture({ 'catalog/features/notizen.yaml': 'area: notizen\nfeatures: []\n' });
    const r = run(root);
    expect(r.loaded.features).toEqual([]);
    expect(codes(r, 'error').filter((c) => c === 'UNASSIGNED').length).toBe(5);
    expect(readdirSync(join(root, 'catalog/features'))).toEqual(['notizen.yaml']);
  });

  it('meldet Verweise auf Entferntes', () => {
    const r = run(fixture({
      'catalog/features/notizen.yaml': `area: notizen
features:
  - id: notizen.anlegen
    title: A
    group: notizen.erfassen
    summary: S
    dependsOn: [notizen.gibtsnicht]
    technical: { components: [packages/weg.ts], api: [notizAnlegen, notizenLesen, entfernt], commands: [notiz.create], events: [notiz.created], routes: [notizen] }
    acceptance: [{ id: a, kind: effekt, text: T }]
    evidence: [{ kind: unit, file: packages/notiz/test/notiz.test.ts, test: umbenannter Test, covers: [a] }]
`,
    }));
    expect(codes(r, 'error')).toEqual(expect.arrayContaining(['UNKNOWN_API', 'UNKNOWN_COMPONENT', 'UNKNOWN_TEST', 'UNKNOWN_DEPENDENCY']));
  });

  it('kennzeichnet fehlgeschlagene, übersprungene und fehlende Nachweise', () => {
    const report = (status) => `<testsuites><testsuite><testcase classname="packages/notiz/test/notiz.test.ts" name="Notizen &gt; legt eine Notiz an und liest sie wieder">${status}</testcase></testsuite></testsuites>`;
    for (const [inner, code] of [['<failure message="x"/>', 'EVIDENCE_FAILED'], ['<skipped/>', 'EVIDENCE_SKIPPED']]) {
      const root = fixture({ 'reports/junit.xml': report(inner) });
      expect(codes(run(root, { reports: join(root, 'reports') }), 'error')).toContain(code);
    }
    const empty = fixture({ 'reports/junit.xml': '<testsuites></testsuites>' });
    expect(codes(run(empty, { reports: join(empty, 'reports') }), 'error')).toEqual(expect.arrayContaining(['EVIDENCE_NOT_RUN', 'ACCEPTANCE_UNCOVERED']));
    const passed = fixture({ 'reports/junit.xml': report('') });
    const r = run(passed, { reports: join(passed, 'reports') });
    expect([codes(r, 'error'), r.status.get('notizen.anlegen').proven]).toEqual([[], 'nachgewiesen']);
  });

  it('verlangt für jedes Akzeptanzkriterium einen bestandenen Nachweis', () => {
    const r = run(fixture({
      'catalog/features/notizen.yaml': `area: notizen
features:
  - id: notizen.anlegen
    title: A
    group: notizen.erfassen
    summary: S
    technical: { components: [packages/notiz/src/notiz.ts], api: [notizAnlegen, notizenLesen], commands: [notiz.create], events: [notiz.created], routes: [notizen] }
    acceptance: [{ id: a, kind: effekt, text: T }, { id: b, kind: effekt, text: U }]
    evidence: [{ kind: unit, file: packages/notiz/test/notiz.test.ts, test: legt eine Notiz an und liest sie wieder, covers: [a] }, { kind: unit, file: packages/notiz/test/notiz.test.ts, test: legt eine Notiz an und liest sie wieder }]
`,
    }));
    expect(codes(r, 'error')).toEqual(expect.arrayContaining(['ACCEPTANCE_UNCOVERED', 'EVIDENCE_UNLINKED']));
    expect(r.status.get('notizen.anlegen').proven).toBe('teilweise');
  });

  it('erkennt Nachweise ohne Zusicherung, mit reiner Statusprüfung oder ohne Bezug zum Feature', () => {
    const ev = (test) => `{ kind: unit, file: packages/notiz/test/notiz.test.ts, test: ${test}, covers: [a] }`;
    const r = run(fixture({
      'catalog/features/notizen.yaml': `area: notizen
features:
  - id: notizen.anlegen
    title: A
    group: notizen.erfassen
    summary: S
    technical: { components: [packages/notiz/src/notiz.ts], api: [notizAnlegen, notizenLesen], commands: [notiz.create], events: [notiz.created], routes: [notizen] }
    acceptance: [{ id: a, kind: effekt, text: T }]
    evidence: [${ev('nur Status')}, ${ev('ohne Zusicherung')}, ${ev('ohne Bezug')}]
`,
    }));
    expect(codes(r)).toEqual(expect.arrayContaining(['EVIDENCE_STATUS_ONLY', 'EVIDENCE_NO_ASSERTION', 'EVIDENCE_UNRELATED']));
  });

  it('verlangt den Fehlercode einer Regel als Zusicherung', () => {
    const feature = (test) => `area: notizen
features:
  - id: notizen.anlegen
    title: A
    group: notizen.erfassen
    summary: S
    rules: [{ text: Leere Notizen werden abgelehnt., code: notiz.leer }]
    technical: { components: [packages/notiz/src/notiz.ts], api: [notizAnlegen, notizenLesen], commands: [notiz.create], events: [notiz.created], routes: [notizen] }
    acceptance: [{ id: a, kind: effekt, text: T }, { id: leer, kind: regel, text: Leer wird abgelehnt., code: notiz.leer }]
    evidence: [{ kind: unit, file: packages/notiz/test/notiz.test.ts, test: legt eine Notiz an und liest sie wieder, covers: [a] }, { kind: unit, file: packages/notiz/test/notiz.test.ts, test: ${test}, covers: [leer] }]
`;
    expect(codes(run(fixture({ 'catalog/features/notizen.yaml': feature('legt eine Notiz an und liest sie wieder') })), 'error')).toContain('RULE_CODE_NOT_ASSERTED');
    expect(codes(run(fixture({ 'catalog/features/notizen.yaml': feature('lehnt leere Notiz ab') })), 'error')).toEqual([]);
    const noRule = feature('lehnt leere Notiz ab').replace(/, \{ id: leer[^}]*\}\]\n {4}evidence/, ']\n    evidence').replace(/, \{ kind: unit[^}]*covers: \[leer\] \}/, '');
    expect(codes(run(fixture({ 'catalog/features/notizen.yaml': noRule })), 'error')).toContain('RULE_WITHOUT_ACCEPTANCE');
  });

  it('erkennt E2E-Prüfungen samt der Schritte davor', () => {
    const root = fixture({ 'tests/e2e/x.e2e.mjs': "await page.click('#a');\ncheck(await appears(page, '#b'), `${tag} erste Prüfung`);\nawait page.fill('#c', 'x');\nawait page.click('#d');\ncheck(await appears(page, '#e'), `${tag} zweite Prüfung`);\n" });
    const t = findTest(root, 'tests/e2e/x.e2e.mjs', 'zweite Prüfung');
    expect(t.found).toBe(true);
    expect(t.body).toContain("page.fill('#c'");
    expect(t.body).not.toContain("'#a'");
    expect(findTest(root, 'tests/e2e/x.e2e.mjs', 'dritte Prüfung').found).toBe(false);
  });

  it('Bezug über Hilfsfunktionen der Testdatei – auch verschachtelt, aber nur verwendete', () => {
    const root = fixture({
      'packages/notiz/test/helfer.test.ts': [
        "const anlegen = (t: string) => notizAnlegen(t);",
        "function run(t: string) { return anlegen(t); }",
        "const fremd = () => notizenLesen();",
        "it('über Helfer', () => { expect(run('a')).toEqual('a'); });",
      ].join('\n'),
    });
    const t = findTest(root, 'packages/notiz/test/helfer.test.ts', 'über Helfer');
    expect(t.helpers).toContain('notizAnlegen(t)');
    expect(t.helpers).not.toContain('notizenLesen');
    // Konstanten im umgebenden describe und Verweise ohne Aufruf zählen ebenfalls
    const root2 = fixture({ 'packages/notiz/test/d.test.ts': "const DATEI = 'notiz.ts';\ndescribe('x', () => {\n  const text = notizAnlegen('a');\n  it('liest', () => { expect(text + DATEI).toEqual('anotiz.ts'); });\n});\n" });
    const t2 = findTest(root2, 'packages/notiz/test/d.test.ts', 'liest');
    expect(t2.helpers).toContain("notizAnlegen('a')");
    expect(t2.helpers).toContain("DATEI = 'notiz.ts'");
    const helperFeature = (test) => `area: notizen
features:
  - id: notizen.anlegen
    title: Notiz anlegen
    technical: { components: [packages/notiz/src/notiz.ts], api: [notizAnlegen, notizenLesen], commands: [notiz.create], events: [notiz.created], routes: [notizen] }
    acceptance: [{ id: a, kind: effekt, text: T }]
    evidence: [{ kind: unit, file: packages/notiz/test/helfer.test.ts, test: ${test}, covers: [a] }]
`;
    const files = { 'packages/notiz/test/helfer.test.ts': "const run = (t: string) => notizAnlegen(t);\nit('über Helfer', () => { expect(run('a')).toEqual('a'); });\nit('ohne Bezug', () => { expect(1 + 1).toEqual(2); });\n" };
    expect(codes(run(fixture({ ...files, 'catalog/features/notizen.yaml': helperFeature('über Helfer') })), 'warning')).not.toContain('EVIDENCE_UNRELATED');
    expect(codes(run(fixture({ ...files, 'catalog/features/notizen.yaml': helperFeature('ohne Bezug') })), 'warning')).toContain('EVIDENCE_UNRELATED');
  });

  it('liest Vitest- und E2E-Berichte; mehrere Durchläufe: das schlechteste Ergebnis zählt', () => {
    const root = fixture({
      'reports/a.xml': '<testsuites><testsuite><testcase classname="f.ts" name="Gruppe &gt; Test &amp; mehr"></testcase><testcase classname="e.mjs" name="Prüfung"/></testsuite></testsuites>',
      'reports/b.xml': '<testsuites><testsuite><testcase classname="e.mjs" name="Prüfung"><failure/></testcase></testsuite></testsuites>',
    });
    const res = readReports(join(root, 'reports'));
    expect(resultOf(res, 'f.ts', 'Test & mehr')).toBe('passed');
    expect(resultOf(res, 'e.mjs', 'Prüfung')).toBe('failed');
    expect(resultOf(res, 'f.ts', 'fehlt')).toBe('not-run');
  });
});
