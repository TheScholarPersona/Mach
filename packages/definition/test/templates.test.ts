import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { instantiateTemplate, parseTemplate, validateDefinition } from '../src/index.ts';

const dir = new URL('../../../schema/templates/', import.meta.url);

describe('Eingebaute Vorlagen (schema/templates)', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.forgetemplate.json'));
  it('es gibt Vorlagen', () => expect(files.length).toBeGreaterThanOrEqual(2));
  for (const f of files) {
    it(`${f}: Form, Definition ohne Fehler und Warnungen, Neuvergabe der IDs gültig`, () => {
      const raw = readFileSync(new URL(f, dir), 'utf8');
      const t = parseTemplate(JSON.parse(raw), Buffer.byteLength(raw));
      if (!t.ok) throw new Error(t.error.message);
      expect(validateDefinition(t.value.definition).issues).toEqual([]);
      const inst = instantiateTemplate(t.value);
      expect(validateDefinition(inst.definition).issues).toEqual([]);
    });
  }
});
