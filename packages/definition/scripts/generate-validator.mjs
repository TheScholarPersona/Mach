// Erzeugt aus dem normativen JSON-Schema (schema/) einen vorkompilierten Validator OHNE Laufzeit-Codegenerierung.
// Grund: ajv nutzt zur Laufzeit `new Function` – verboten durch CSP (ADR-0021) und Projektregel 4.
// Aufruf: pnpm gen  ·  Prüfung in CI: pnpm gen:check (bricht ab, wenn die Datei veraltet ist)
import Ajv2020 from 'ajv/dist/2020.js';
import standaloneCode from 'ajv/dist/standalone/index.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../../', import.meta.url);
const schemaPath = new URL('schema/forge-app-definition.v1.schema.json', root);
const outPath = new URL('../src/generated/validate-app-definition-v1.js', import.meta.url);

const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
// allowUnionTypes: das Formel-Literal ist bewusst string | number | boolean | null.
const ajv = new Ajv2020({ strict: true, allowUnionTypes: true, allErrors: true, code: { source: true, esm: true, lines: false } });
const validate = ajv.compile(schema);
let code = standaloneCode(ajv, validate);

// ajv erzeugt auch im ESM-Modus ein require() für ucs2length (Länge in Unicode-Codepunkten).
// Ersetzt durch eine gleichwertige Inline-Funktion; jedes andere require() bricht den Build ab.
code = code.replaceAll('require("ajv/dist/runtime/ucs2length").default', '((s) => [...s].length)');

if (/\brequire\(/.test(code)) throw new Error('Generierter Validator enthält require() – ESM-Ausgabe prüfen');
if (/new Function|\beval\(/.test(code)) throw new Error('Generierter Validator enthält eval/new Function');

const header = `// @ts-nocheck\n// GENERIERT von packages/definition/scripts/generate-validator.mjs aus schema/forge-app-definition.v1.schema.json – nicht bearbeiten.\n`;
code = header + code + '\n';

if (process.argv.includes('--check')) {
  const current = readFileSync(outPath, 'utf8');
  if (current !== code) {
    console.error('Validator ist veraltet. Bitte `pnpm gen` ausführen und committen.');
    process.exit(1);
  }
  console.log('Validator aktuell.');
} else {
  writeFileSync(outPath, code);
  console.log(`geschrieben: ${fileURLToPath(outPath)} (${(code.length / 1024).toFixed(1)} KB)`);
}
