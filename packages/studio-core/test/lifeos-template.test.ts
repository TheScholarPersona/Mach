import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { checkDefinitionFormulas } from '@forge/formula';
import { instantiateTemplate, parseTemplate, validateDefinition } from '@forge/definition';
import { buildLifeOsTemplate, LIFEOS_AREAS } from './templates/lifeos.ts';

const FILE = new URL('../../../schema/templates/lifeos.forgetemplate.json', import.meta.url);

describe('Vorlage „Life OS“ (ADR-0058)', () => {
  const t = buildLifeOsTemplate();
  const text = `${JSON.stringify(t, null, 2)}\n`;

  it('Datei entspricht der Quelle (Neu erzeugen: FORGE_WRITE_TEMPLATES=1)', () => {
    if (process.env.FORGE_WRITE_TEMPLATES === '1') writeFileSync(FILE, text);
    expect(readFileSync(FILE, 'utf8')).toBe(text);
  });

  it('gültige Definition ohne Warnungen, Formeln geprüft, instanziierbar; zwölf Bereiche in vier Säulen', () => {
    const parsed = parseTemplate(JSON.parse(text), Buffer.byteLength(text));
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(validateDefinition(parsed.value.definition).issues).toEqual([]);
    expect(checkDefinitionFormulas(parsed.value.definition)).toEqual([]);
    expect(validateDefinition(instantiateTemplate(parsed.value).definition).issues).toEqual([]);
    expect(parsed.value.definition.tables.map((x) => x.name)).toEqual(['Lebensbereiche', 'Bewertungen', 'Visionen', 'Odyssey-Pläne', 'Journal', 'Experimente', 'Ziele', 'Projekte', 'Aufgaben', 'Gewohnheiten', 'Abhakliste', 'Reviews']);
    expect(LIFEOS_AREAS).toHaveLength(12);
    const perPillar = new Map<string, number>();
    for (const [, pillar] of LIFEOS_AREAS) perPillar.set(pillar, (perPillar.get(pillar) ?? 0) + 1);
    expect([...perPillar]).toEqual([['Gesundheit', 3], ['Arbeit', 3], ['Spiel', 3], ['Liebe', 3]]);
    // Mehrere Lebensbereiche je Vision, Ziel, Journal, Experiment, Odyssey-Plan und Review als n:m (ADR-0057)
    expect((parsed.value.definition.relations ?? []).filter((r) => r.kind === 'many_to_many')).toHaveLength(8);
  });
});
