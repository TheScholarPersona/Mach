// Statische Prüfung eines Nachweises (Heuristik, ergänzt das Review): Test existiert, enthält Zusicherungen,
// prüft nicht nur Status und berührt einen Bestandteil des Features.
//  - Vitest: Aufruf it('Titel', …) bzw. test('Titel', …); Körper = Funktionsargument.
//  - E2E-Skript: Prüfung check(bedingung, `${tag} Meldung`); Körper = Schritte seit der vorigen Prüfung bis zu dieser.
import ts from 'typescript';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const cache = new Map();
function source(root, file) {
  const key = join(root, file);
  if (!cache.has(key)) cache.set(key, existsSync(key) ? ts.createSourceFile(file, readFileSync(key, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('.mjs') || file.endsWith('.js') ? ts.ScriptKind.JS : ts.ScriptKind.TS) : null);
  return cache.get(key);
}

const textOf = (node) => (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) ? node.text : null);

/** Meldungstext einer E2E-Prüfung ohne das vorangestellte `${tag} `. */
function checkMessage(node, sf) {
  if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isStringLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    const parts = [node.head.text, ...node.templateSpans.map((s) => `\${${s.expression.getText(sf)}}${s.literal.text}`)];
    return parts.join('').replace(/^\$\{tag\}\s*/, '');
  }
  return null;
}

/** Sucht den Test und liefert { found, body } (body = Quelltext des Testkörpers). */
export function findTest(root, file, test) {
  const sf = source(root, file);
  if (!sf) return { found: false, body: '' };
  const title = test.split(' > ').pop();
  let hit = null;
  const isE2e = file.startsWith('tests/e2e/');
  const visit = (n) => {
    if (hit) return;
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const fn = n.expression.text;
      if (!isE2e && (fn === 'it' || fn === 'test') && n.arguments[0] && textOf(n.arguments[0]) === title) hit = { node: n.arguments[1] ?? n };
      if (isE2e && fn === 'check' && n.arguments[1] && checkMessage(n.arguments[1], sf) === title) hit = { node: n, e2e: true };
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  if (!hit) return { found: false, body: '' };
  if (!hit.e2e) {
    const body = hit.node.getText(sf);
    return { found: true, body, helpers: helpersOf(sf, body, hit.node) };
  }
  // E2E: Schritte seit der vorigen Prüfung im selben Block
  let stmt = hit.node;
  while (stmt.parent && !ts.isBlock(stmt.parent) && !ts.isSourceFile(stmt.parent)) stmt = stmt.parent;
  const siblings = stmt.parent.statements ?? [];
  const idx = siblings.indexOf(stmt);
  let from = idx;
  while (from > 0 && !/\bcheck\s*\(/.test(siblings[from - 1].getText(sf))) from--;
  return { found: true, body: siblings.slice(from, idx + 1).map((s) => s.getText(sf)).join('\n') };
}

/**
 * Quelltext der Hilfsfunktionen und -konstanten der Testdatei (oberste Ebene, auch im umgebenden describe), die der
 * Testkörper – direkt oder über andere Helfer – verwendet. Nur für den Bezug zum Feature, nicht für Zusicherungen.
 */
function helpersOf(sf, body, testNode) {
  const decls = new Map();
  const scopes = [sf.statements];
  for (let n = testNode?.parent; n; n = n.parent) if (ts.isBlock(n)) scopes.push(n.statements);
  for (const st of scopes.flat()) {
    if (ts.isFunctionDeclaration(st) && st.name) decls.set(st.name.text, st.getText(sf));
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) decls.set(d.name.text, st.getText(sf));
  }
  const used = new Set();
  let frontier = [body];
  while (frontier.length) {
    const next = [];
    for (const text of frontier) for (const [name, src] of decls) {
      if (!used.has(name) && new RegExp(`(?<![\\w$.])${name.replace(/[$]/g, '\\$')}(?![\\w$])`).test(text)) { used.add(name); next.push(src); }
    }
    frontier = next;
  }
  return [...used].map((n) => decls.get(n)).join('\n');
}

const ASSERT = /\bexpect\s*\(|\bassert\s*[.(]|\bcheck\s*\(|\.toThrow\(/;
const STATUS = /\.ok\)\.toBe\((true|false)\)|\.toBeTruthy\(\)|\.toBeFalsy\(\)|\.toBeDefined\(\)|\.not\.toBeNull\(\)|\.not\.toBeUndefined\(\)/;
const VALUE = /\.(toEqual|toStrictEqual|toContain|toMatch|toMatchObject|toHaveLength|toBeGreaterThan|toBeLessThan|toBeCloseTo|toThrow)\(|\.toBe\((?!true\)|false\))/;

export function analyzeBody(body, related, code, helpers = '') {
  const lines = body.split('\n').filter((l) => /\bexpect\s*\(/.test(l));
  const hasAssertion = ASSERT.test(body);
  const statusOnly = lines.length > 0 && !/\bcheck\s*\(/.test(body) && lines.every((l) => STATUS.test(l) && !VALUE.test(l));
  const touches = related.length === 0 || related.some((r) => r && (body.includes(r) || helpers.includes(r)));
  const hasCode = !code || body.includes(code);
  return { hasAssertion, statusOnly, touches, hasCode };
}

/** Exportierte Namen einer Quelldatei (Funktionen, Klassen, Konstanten) – Bezug zwischen Test und Feature. */
export function exportedNames(root, file) {
  const sf = source(root, file);
  if (!sf) return [];
  const out = [];
  sf.forEachChild((n) => {
    const exported = ts.canHaveModifiers(n) && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) return;
    if ((ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) && n.name) out.push(n.name.text);
    if (ts.isVariableStatement(n)) for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name)) out.push(d.name.text);
  });
  return out;
}
