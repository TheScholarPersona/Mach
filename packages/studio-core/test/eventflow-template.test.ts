import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { checkDefinitionFormulas } from '@forge/formula';
import { instantiateTemplate, parseTemplate, validateDefinition } from '@forge/definition';
import { buildEventflowTemplate } from './templates/eventflow.ts';

const FILE = new URL('../../../schema/templates/eventflow.forgetemplate.json', import.meta.url);

describe('Vorlage „Eventflow“ (ADR-0101)', () => {
  const t = buildEventflowTemplate();
  const text = `${JSON.stringify(t, null, 2)}\n`;

  it('Datei entspricht der Quelle (Neu erzeugen: FORGE_WRITE_TEMPLATES=1)', () => {
    if (process.env.FORGE_WRITE_TEMPLATES === '1') writeFileSync(FILE, text);
    expect(readFileSync(FILE, 'utf8')).toBe(text);
  });

  it('gültige Definition ohne Warnungen, instanziierbar; Vorgänger als n:m auf dieselbe Tabelle', () => {
    const parsed = parseTemplate(JSON.parse(text), Buffer.byteLength(text));
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(validateDefinition(parsed.value.definition).issues).toEqual([]);
    expect(checkDefinitionFormulas(parsed.value.definition)).toEqual([]);
    expect(validateDefinition(instantiateTemplate(parsed.value).definition).issues).toEqual([]);
    expect(parsed.value.definition.tables.map((x) => x.key)).toEqual(['veranstaltung', 'ressourcen', 'programm', 'revisionen', 'anweisungen', 'vorschlaege', 'wege']);
    expect(parsed.value.definition['x-cuong-eventflow']).toBe(1);
  });
});
