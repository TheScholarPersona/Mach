import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import type { AppDefinition } from '@forge/definition';
import { fromBridgeValues, parseBridgeCall, toBridgeRecord } from '../src/html-bridge.ts';

const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const fz = def.tables[0]!;

describe('Datenbrücke: Werte und Aufrufe (Stufe K2b)', () => {
  it('Eigenschaft: Beträge laufen exakt hin und zurück – als Text, nie als Gleitkomma', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -(10n ** 15n), max: 10n ** 15n }), (cents) => {
        const neg = cents < 0n;
        const abs = neg ? -cents : cents;
        const text = `${neg ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
        const v = fromBridgeValues(fz, { kaufpreis: text, kraftstoff: 'elektro' });
        if (!v.ok) return false;
        const rec = toBridgeRecord(fz, { id: 'r', version: 1, createdAt: '', updatedAt: '', deletedAt: null, hlc: '', values: v.value });
        return rec.values.kaufpreis === text && rec.values.kraftstoff === 'Elektro';
      }),
    );
  });

  it('Aufrufe werden auf Form und Grenzen geprüft', () => {
    expect(parseBridgeCall({ method: 'list', table: 'fahrzeuge', options: { limit: 10, filter: { kraftstoff: 'Diesel' } } }).ok).toBe(true);
    for (const bad of [undefined, 'list', { method: 'eval' }, { method: 'list' }, { method: 'update', table: 't', values: {} }, { method: 'list', table: 'x'.repeat(201) }, { method: 'list', table: 't', options: { limit: 1.5 } }, { method: 'create', table: 't', values: null }]) {
      const r = parseBridgeCall(bad);
      expect(!r.ok && r.error.code).toBe('bridge.invalid');
    }
  });
});
