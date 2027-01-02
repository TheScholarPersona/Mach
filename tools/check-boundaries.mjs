// Prüft die Paketgrenzen aus docs/architecture/05-module-und-schnittstellen.md §2:
// 1) Importe von @forge/* nur gemäß Matrix, 2) jeder @forge-Import ist in package.json deklariert,
// 3) keine tiefen Importe (@forge/x/src/...), 4) keine relativen Importe über Paketgrenzen.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/** Erlaubte @forge-Abhängigkeiten je Paket. Änderungen hier nur zusammen mit Dokument 05. */
const ALLOWED = {
  '@forge/foundation': [],
  '@forge/ports': ['@forge/foundation'],
  '@forge/field-types': ['@forge/foundation'],
  '@forge/definition': ['@forge/foundation', '@forge/field-types'],
  '@forge/adapter-sqlite-wasm': ['@forge/foundation', '@forge/ports'],
  '@forge/formula': ['@forge/foundation', '@forge/field-types', '@forge/definition'],
  '@forge/view-model': ['@forge/foundation', '@forge/field-types', '@forge/definition'],
  '@forge/data-engine': ['@forge/foundation', '@forge/ports', '@forge/field-types', '@forge/definition', '@forge/formula'],
  '@forge/vault': ['@forge/foundation', '@forge/ports', '@forge/field-types', '@forge/definition', '@forge/data-engine'],
  '@forge/app-service': ['@forge/foundation', '@forge/ports', '@forge/field-types', '@forge/definition', '@forge/formula', '@forge/data-engine', '@forge/vault', '@forge/view-model'],
  '@forge/studio-core': ['@forge/foundation', '@forge/field-types', '@forge/definition', '@forge/formula'],
  // RPC (ADR-0113): eine Verdrahtung des Kerns für Worker und Anwendungsserver; Speicher kommt über Ports
  '@forge/rpc': ['@forge/foundation', '@forge/ports', '@forge/definition', '@forge/data-engine', '@forge/vault', '@forge/app-service'],
  '@forge/adapter-node': ['@forge/foundation', '@forge/ports'],
  // Die Hülle setzt alles zusammen (docs/architecture/05 §2: forge-web → alle). Die UI-Dateien selbst schreiben kein SQL.
  '@forge/web': ['@forge/foundation', '@forge/ports', '@forge/field-types', '@forge/definition', '@forge/formula', '@forge/data-engine', '@forge/adapter-sqlite-wasm', '@forge/vault', '@forge/app-service', '@forge/studio-core', '@forge/view-model', '@forge/rpc'],
  '@forge/server': ['@forge/foundation', '@forge/ports', '@forge/vault', '@forge/app-service', '@forge/rpc', '@forge/adapter-node'],
};

/** Zusätzlich erlaubt, aber NUR in Testdateien (test/): konkrete Adapter für Integrationstests. */
const TEST_ONLY = {
  '@forge/data-engine': ['@forge/adapter-sqlite-wasm'],
  '@forge/vault': ['@forge/adapter-sqlite-wasm'],
  '@forge/app-service': ['@forge/adapter-sqlite-wasm', '@forge/studio-core'],
  '@forge/studio-core': ['@forge/data-engine', '@forge/adapter-sqlite-wasm'],
  '@forge/adapter-node': ['@forge/data-engine', '@forge/app-service', '@forge/adapter-sqlite-wasm'],
};

const root = resolve(new URL('..', import.meta.url).pathname);
const pkgDirs = ['packages', 'apps'].flatMap((d) => readdirSync(join(root, d)).map((x) => join(root, d, x))).filter((d) => statSync(d).isDirectory());
const errors = [];

const walk = (dir) =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules' || f === 'dist' || f === 'generated') return [];
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|mjs|js)$/.test(f) ? [p] : [];
  });

for (const dir of pkgDirs) {
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const allowed = ALLOWED[pkg.name];
  if (!allowed) {
    errors.push(`${pkg.name}: nicht in der Abhängigkeitsmatrix (tools/check-boundaries.mjs)`);
    continue;
  }
  const declared = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
  for (const file of walk(dir)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      const where = relative(root, file);
      if (spec.startsWith('@forge/')) {
        const name = spec.split('/').slice(0, 2).join('/');
        if (spec !== name) errors.push(`${where}: tiefer Import ${spec} – nur über den Paketeinstieg importieren`);
        const isTest = where.includes('/test/');
        const ok = allowed.includes(name) || name === pkg.name || (isTest && (TEST_ONLY[pkg.name] ?? []).includes(name));
        if (!ok) errors.push(`${where}: ${pkg.name} darf ${name} nicht importieren${(TEST_ONLY[pkg.name] ?? []).includes(name) ? ' (nur in Tests erlaubt)' : ''}`);
        if (!declared.has(name)) errors.push(`${where}: ${name} fehlt in package.json von ${pkg.name}`);
      } else if (spec.startsWith('.')) {
        const target = resolve(file, '..', spec);
        if (!target.startsWith(dir + '/') && !target.startsWith(join(root, 'schema') + '/') && !target.startsWith(join(root, 'tools') + '/')) errors.push(`${where}: relativer Import ${spec} verlässt das Paket`);
      }
    }
  }
}

if (errors.length) {
  console.error('Paketgrenzen verletzt:\n- ' + errors.join('\n- '));
  process.exit(1);
}
console.log(`Paketgrenzen eingehalten (${pkgDirs.length} Pakete).`);
