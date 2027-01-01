// ESLint-Regeln setzen die Projektregeln aus AGENTS.md durch (Sicherheit, Schichtung).
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const forbiddenDomSinks = [
  { selector: "AssignmentExpression[left.property.name=/^(innerHTML|outerHTML)$/]", message: 'innerHTML/outerHTML verboten (Sicherheitskonzept T1) – textContent oder DOM-APIs verwenden.' },
  { selector: "CallExpression[callee.property.name='insertAdjacentHTML']", message: 'insertAdjacentHTML verboten (T1).' },
  { selector: "CallExpression[callee.object.name='document'][callee.property.name=/^(write|writeln)$/]", message: 'document.write verboten (T1).' },
];

/** Kernpakete laufen auch im Worker, in Node und nativ: keine Browser-Globals (AGENTS.md Regel 3). */
const CORE = ['packages/foundation/src/**', 'packages/ports/src/**', 'packages/field-types/src/**', 'packages/definition/src/**', 'packages/formula/src/**', 'packages/data-engine/src/**', 'packages/adapter-sqlite-wasm/src/**', 'packages/vault/src/**', 'packages/app-service/src/**', 'packages/studio-core/src/**', 'packages/view-model/src/**', 'packages/rpc/src/**'];
const browserGlobals = ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'indexedDB', 'location', 'alert', 'confirm'].map((name) => ({
  name,
  message: 'Browser-API im Kern verboten – über einen Port injizieren.',
}));

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/generated/**', 'spikes/**', '**/release/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-restricted-syntax': ['error', ...forbiddenDomSinks],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  { files: CORE, rules: { 'no-restricted-globals': ['error', ...browserGlobals] } },
  {
    files: ['**/*.mjs', '**/*.js'],
    languageOptions: { globals: { process: 'readonly', console: 'readonly', URL: 'readonly' } },
  },
  {
    // REST-Relay (Stufe R2): Node-Programm mit den üblichen Node-Globalen
    files: ['tools/forge-relay/**/*.mjs', 'tools/forge-sync/**/*.mjs', 'tools/forge-apple/**/*.mjs'],
    languageOptions: { globals: { Buffer: 'readonly', setTimeout: 'readonly', clearTimeout: 'readonly', fetch: 'readonly' } },
  },
  {
    files: ['**/test/**', 'tests/**', 'tools/**'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
);
