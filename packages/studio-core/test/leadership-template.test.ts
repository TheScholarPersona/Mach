import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { checkDefinitionFormulas } from '@forge/formula';
import { instantiateTemplate, parseTemplate, validateDefinition } from '@forge/definition';
import { buildLeadershipTemplate } from './templates/leadership.ts';

const FILE = new URL('../../../schema/templates/leadership.forgetemplate.json', import.meta.url);

describe('Vorlage „Project Leadership OS“ (Stufe J)', () => {
  const t = buildLeadershipTemplate();
  const text = `${JSON.stringify(t, null, 2)}\n`;

  it('Datei entspricht der Quelle (Neu erzeugen: FORGE_WRITE_TEMPLATES=1)', () => {
    if (process.env.FORGE_WRITE_TEMPLATES === '1') writeFileSync(FILE, text);
    expect(readFileSync(FILE, 'utf8')).toBe(text);
  });

  it('gültige Definition ohne Warnungen, Formeln geprüft, Vorlage instanziierbar', () => {
    const parsed = parseTemplate(JSON.parse(text), Buffer.byteLength(text));
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(validateDefinition(parsed.value.definition).issues).toEqual([]);
    expect(checkDefinitionFormulas(parsed.value.definition)).toEqual([]);
    const inst = instantiateTemplate(parsed.value);
    expect(validateDefinition(inst.definition).issues).toEqual([]);
    expect(parsed.value.definition.tables.map((x) => x.name)).toEqual(['Portfolios', 'Projekte', 'Meilensteine', 'Meetings', 'Aufgaben', 'RAID', 'Entscheidungen', 'Stakeholder', 'Management Attention', 'Statusberichte', 'Notizen']);
  });
});
