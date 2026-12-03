// Erkennung der Bestandteile von CUONG OS (statisch über den TypeScript-AST, ohne die App zu verändern):
// - api:      Methoden der Dienst-Schnittstelle ForgeApi (apps/forge-web/src/worker/protocol.ts)
// - commands: Command-Arten (packages/app-service/src/types.ts, type Command)
// - events:   Ereignisarten (packages/app-service/src/types.ts, type DomainEvent)
// - routes:   Seiten der Oberfläche (apps/forge-web/src/main.ts, type Route; App-Modi als app:data / app:studio)
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const SOURCES = {
  api: 'apps/forge-web/src/worker/protocol.ts',
  types: 'packages/app-service/src/types.ts',
  routes: 'apps/forge-web/src/main.ts',
};

const parse = (root, file) => ts.createSourceFile(file, readFileSync(join(root, file), 'utf8'), ts.ScriptTarget.Latest, true);

/** Alle String-Literal-Typen der Eigenschaft `prop` unterhalb von `node`. */
function literalsOf(node, prop, sf) {
  const out = [];
  const visit = (n) => {
    if (ts.isPropertySignature(n) && n.name?.getText(sf) === prop && n.type) {
      const lits = (t) => (ts.isUnionTypeNode(t) ? t.types.flatMap(lits) : ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal) ? [t.literal.text] : []);
      out.push(...lits(n.type));
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return out;
}

function typeAlias(sf, name) {
  let found = null;
  sf.forEachChild((n) => {
    if (ts.isTypeAliasDeclaration(n) && n.name.text === name) found = n;
  });
  return found;
}

export function discover(root) {
  const p = parse(root, SOURCES.api);
  const api = [];
  p.forEachChild((n) => {
    if (ts.isInterfaceDeclaration(n) && n.name.text === 'ForgeApi') for (const m of n.members) if (m.name) api.push(m.name.getText(p));
  });
  const t = parse(root, SOURCES.types);
  const cmd = typeAlias(t, 'Command');
  const ev = typeAlias(t, 'DomainEvent');
  const r = parse(root, SOURCES.routes);
  const route = typeAlias(r, 'Route');
  const routes = [];
  if (route) {
    for (const member of ts.isUnionTypeNode(route.type) ? route.type.types : [route.type]) {
      const kinds = literalsOf(member, 'kind', r);
      const modes = literalsOf(member, 'mode', r);
      for (const k of kinds) if (modes.length) routes.push(...modes.map((m) => `${k}:${m}`));
      else routes.push(k);
    }
  }
  const uniq = (xs) => [...new Set(xs)].sort();
  return {
    api: uniq(api),
    commands: uniq(cmd ? literalsOf(cmd, 'type', t) : []),
    events: uniq(ev ? literalsOf(ev, 'type', t) : []),
    routes: uniq(routes),
  };
}

export const KINDS = ['api', 'commands', 'events', 'routes'];

/** Präfix-Regel: „record“ passt auf „record“ und „record.created“, nicht auf „records“. Methodennamen exakt. */
export function owns(prefix, item) {
  return item === prefix || item.startsWith(`${prefix}.`) || item.startsWith(`${prefix}:`);
}
