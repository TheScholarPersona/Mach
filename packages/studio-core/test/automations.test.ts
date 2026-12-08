import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateDefinition, type AppDefinition } from '@forge/definition';
import { unwrap } from '@forge/foundation';
import { addAutomation, compileAutomationFormula, removeAutomation, setAutomationEnabled, updateAutomation, type AutomationInput } from '../src/index.ts';

const def = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
const FZ = 'tbl_8k2m4q7x1p';
const F = { aktiv: 'fld_8u0i2o4p6a', kraft: 'fld_5t7y9u1i3o', modell: 'fld_6h8j0k2l4z', km: 'fld_0q4w6e8r1t' };
const input = (over: Partial<AutomationInput> = {}): AutomationInput => ({ name: ' Elektro aktiv ', tableId: FZ, trigger: { kind: 'record_updated', fields: [] }, condition: { op: 'eq', field: F.kraft, value: 'opt_elektro001' }, actions: [{ kind: 'set_fields', values: [{ fieldId: F.aktiv, value: true }] }], ...over });

describe('Automationen im Studio (ADR-0051)', () => {
  it('anlegen, ändern, aus- und einschalten, entfernen – Entwurf bleibt gültig, Eingabe unverändert', () => {
    const d0 = def();
    const { def: d1, automationId } = unwrap(addAutomation(d0, input()));
    expect(d0.automations).toBeUndefined();
    expect(d1.automations![0]).toMatchObject({ id: automationId, name: 'Elektro aktiv', trigger: { kind: 'record_updated' } });
    expect(validateDefinition(d1).issues.filter((i) => i.severity === 'error')).toEqual([]);
    const d2 = unwrap(updateAutomation(d1, automationId, input({ name: 'Täglich', trigger: { kind: 'schedule', every: 'day' } })));
    expect(d2.automations![0]!.trigger).toEqual({ kind: 'schedule', every: 'day', at: '07:00' });
    const off = unwrap(setAutomationEnabled(d2, automationId, false));
    expect(off.automations![0]!.enabled).toBe(false);
    expect(unwrap(setAutomationEnabled(off, automationId, true)).automations![0]!.enabled).toBeUndefined();
    expect(unwrap(removeAutomation(off, automationId)).automations).toBeUndefined();
  });

  it('lehnt Ungültiges mit verständlicher Meldung ab', () => {
    const r1 = addAutomation(def(), input({ actions: [{ kind: 'set_fields', values: [{ fieldId: F.km, value: -1 }] }] }));
    expect(!r1.ok && r1.error.message).toMatch(/Kilometerstand/);
    const r2 = addAutomation(def(), input({ trigger: { kind: 'schedule', every: 'hour' }, condition: undefined } as never));
    expect(!r2.ok && r2.error.message).toMatch(/brauchen eine Bedingung/);
    expect(updateAutomation(def(), 'aut_gibtsnicht0', input()).ok).toBe(false);
  });

  it('Datum erreicht und Werte rechnen (ADR-0071): Formeltext übersetzen, Versatz 0 weglassen, Typfehler ablehnen', () => {
    const d = def();
    const km = unwrap(compileAutomationFormula(d, FZ, '[Kilometerstand] + 1000'));
    expect(km.ast).toEqual({ op: '+', args: [{ field: F.km }, { lit: '1000', kind: 'decimal' }] });
    expect(compileAutomationFormula(d, FZ, '[Gibtsnicht] + 1').ok).toBe(false);
    expect(compileAutomationFormula(d, FZ, '  ').ok).toBe(false);
    const trigger = { kind: 'date_reached', fieldId: 'fld_1w3e5r7t9y', offsetDays: 0 } as const;
    const r = unwrap(addAutomation(d, input({ trigger, condition: undefined, actions: [{ kind: 'set_fields', values: [{ fieldId: F.km, formula: km }] }, { kind: 'notify', message: 'Jahrestag' }] })));
    expect(r.def.automations!.at(-1)!.trigger).toEqual({ kind: 'date_reached', fieldId: 'fld_1w3e5r7t9y', at: '07:00' });
    expect(validateDefinition(r.def).issues.filter((i) => i.severity === 'error')).toEqual([]);
    const text = unwrap(compileAutomationFormula(d, FZ, '[Modell]'));
    const bad = addAutomation(d, input({ actions: [{ kind: 'set_fields', values: [{ fieldId: F.km, formula: text }] }] }));
    expect(!bad.ok && bad.error.message).toContain('„Kilometerstand“');
  });
});
