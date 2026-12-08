import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { instantiateTemplate, loadDefinition, triggerLabel, validateDefinition, type AppDefinition, type AutomationDef } from '../src/index.ts';

const fixture = (): AppDefinition => JSON.parse(readFileSync(new URL('./fixtures/v1/automationen.forge.json', import.meta.url), 'utf8'));
const errors = (d: AppDefinition) => validateDefinition(d).issues.filter((i) => i.severity === 'error').map((i) => `${i.code}@${i.path}`);
const withAutomation = (patch: (a: AutomationDef) => void): AppDefinition => {
  const d = fixture();
  patch(d.automations![0]!);
  return d;
};

describe('Automationen in der Definition (ADR-0051)', () => {
  it('Beispiel mit Änderung, Zeitsteuerung und Anlage ist gültig (Schema und Semantik)', () => {
    const r = loadDefinition(fixture());
    expect(r.issues.filter((i) => i.severity === 'error')).toEqual([]);
    expect(r.definition?.automations).toHaveLength(3);
  });

  it('Schema lehnt Unbekanntes ab: falscher Auslöser, Wertquelle doppelt, unbekannte Aktion', () => {
    const bad = (patch: (a: AutomationDef) => void) => loadDefinition(withAutomation(patch)).issues.filter((i) => i.severity === 'error').length;
    expect(bad((a) => ((a.trigger as { kind: string }).kind = 'record_deleted'))).toBeGreaterThan(0);
    expect(bad((a) => ((a.actions[0] as { values: object[] }).values[0] = { fieldId: 'fld_erledigt001', special: 'today', value: '2026-01-01' }))).toBeGreaterThan(0);
    expect(bad((a) => a.actions.push({ kind: 'email', to: 'x' } as never))).toBeGreaterThan(0);
    expect(bad((a) => (a.actions = []))).toBeGreaterThan(0);
  });

  it('Semantik: Verweise, schreibbare Felder, Werte, Typen, Pflichtfelder, Zeitsteuerung, Adresse', () => {
    expect(errors(withAutomation((a) => (a.tableId = 'tbl_gibtsnicht0'))).some((e) => e.startsWith('automation.table_missing@/automations/0/tableId'))).toBe(true);
    expect(errors(withAutomation((a) => ((a.trigger as { fields: string[] }).fields = ['fld_eintrag0001'])))).toContain('automation.trigger_field@/automations/0/trigger/fields/0');
    expect(errors(withAutomation((a) => ((a.actions[0] as { values: object[] }).values = [{ fieldId: 'fld_status00001', value: 'opt_gibtsnicht0' }])))).toContain('automation.value@/automations/0/actions/0/values/0/value');
    expect(errors(withAutomation((a) => ((a.actions[0] as { values: object[] }).values = [{ fieldId: 'fld_titel000001', value: null }])))).toContain('automation.required@/automations/0/actions/0/values/0/value');
    expect(errors(withAutomation((a) => ((a.actions[0] as { values: object[] }).values = [{ fieldId: 'fld_erledigt001', special: 'now' }])))).toContain('automation.special_type@/automations/0/actions/0/values/0/special');
    expect(errors(withAutomation((a) => ((a.actions[0] as { values: object[] }).values = [{ fieldId: 'fld_erledigt001', fromField: 'fld_titel000001' }])))).toContain('automation.source_type@/automations/0/actions/0/values/0/fromField');
    expect(errors(withAutomation((a) => ((a.actions[1] as { values: { fieldId: string }[] }).values = (a.actions[1] as { values: { fieldId: string }[] }).values.filter((v) => v.fieldId !== 'fld_eintrag0001'))))).toContain('automation.required_missing@/automations/0/actions/1/values');
    expect(errors(withAutomation((a) => ((a.actions[2] as { url: string }).url = 'http://user:pw@localhost/x')))).toContain('automation.webhook_url@/automations/0/actions/2/url');
    expect(errors(withAutomation((a) => ((a.condition = { op: 'eq', field: 'fld_eintrag0001', value: 'x' }))))).toContain('ref.field_wrong_table@/automations/0/condition/field');
    const d = fixture();
    delete d.automations![1]!.condition;
    expect(errors(d)).toContain('automation.schedule_condition@/automations/1/condition');
    const dup = fixture();
    dup.automations![2]!.id = dup.automations![0]!.id;
    expect(errors(dup).some((e) => e.startsWith('id.duplicate@/automations/2/id'))).toBe(true);
  });

  it('Vorlagen vergeben auch Automationen und ihre Verweise neu', () => {
    const t = instantiateTemplate({ format: 'forge.template', formatVersion: 1, template: { name: 'A', createdAt: '2026-12-02T00:00:00.000Z' }, definition: fixture() });
    const a = t.definition.automations![0]!;
    expect(a.id).not.toBe('aut_erledigt001');
    expect(a.tableId).toBe(t.idMap.get('tbl_aufgaben0001'));
    expect((a.actions[0] as { values: { fieldId: string }[] }).values[0]!.fieldId).toBe(t.idMap.get('fld_erledigt001'));
    expect(errors(t.definition)).toEqual([]);
  });

  it('Kurzbeschreibung des Auslösers', () => {
    const d = fixture();
    const t = d.tables[0];
    expect(d.automations!.map((a) => triggerLabel(a, t))).toEqual(['„Status“ in „Aufgaben“ geändert', 'Täglich um 06:30 („Aufgaben“)', 'Neuer Eintrag in „Aufgaben“']);
  });

  describe('Datum erreicht, Werte rechnen, Hinweis (ADR-0071)', () => {
    const F = { titel: 'fld_titel000001', status: 'fld_status00001', faellig: 'fld_faellig0001', erledigt: 'fld_erledigt001' };
    const frist = (patch?: (a: AutomationDef) => void): AppDefinition => {
      const d = fixture();
      const a: AutomationDef = {
        id: 'aut_frist000001',
        name: 'Frist naht',
        tableId: 'tbl_aufgaben0001',
        trigger: { kind: 'date_reached', fieldId: F.faellig, offsetDays: -3, at: '08:00' },
        actions: [
          { kind: 'notify', message: 'Frist in 3 Tagen' },
          { kind: 'set_fields', values: [{ fieldId: F.erledigt, formula: { source: 'DATEADD([Fällig]; 7)', ast: { fn: 'DATEADD', args: [{ field: F.faellig }, { lit: 7 }] } } }] },
        ],
      };
      patch?.(a);
      d.automations!.push(a);
      return d;
    };
    const at = (d: AppDefinition) => errors(d).filter((e) => e.includes('/automations/3'));

    it('gültig: Schema und Semantik', () => {
      expect(loadDefinition(frist()).issues.filter((i) => i.severity === 'error')).toEqual([]);
    });

    it('Schema lehnt ab: Versatz über 365, Hinweis ohne Text, Formel neben Wert', () => {
      const bad = (patch: (a: AutomationDef) => void) => loadDefinition(frist(patch)).issues.filter((i) => i.severity === 'error').length;
      expect(bad((a) => ((a.trigger as { offsetDays: number }).offsetDays = 400))).toBeGreaterThan(0);
      expect(bad((a) => (a.actions[0] = { kind: 'notify', message: '' }))).toBeGreaterThan(0);
      expect(bad((a) => ((a.actions[1] as { values: object[] }).values[0] = { fieldId: F.erledigt, value: '2026-01-01', formula: { source: '1', ast: { lit: 1 } } }))).toBeGreaterThan(0);
    });

    it('[regel] Semantik: nur Datumsfelder, nur Felder des Eintrags, Zielfeld muss Rechenergebnis aufnehmen, Hinweistext', () => {
      expect(at(frist((a) => ((a.trigger as { fieldId: string }).fieldId = F.titel)))).toContain('automation.trigger_date@/automations/3/trigger/fieldId');
      expect(at(frist((a) => ((a.trigger as { fieldId: string }).fieldId = 'fld_gibtsnicht01')))).toContain('automation.trigger_field@/automations/3/trigger/fieldId');
      const formula = (ast: object, fieldId = F.erledigt) => frist((a) => (a.actions[1] = { kind: 'set_fields', values: [{ fieldId, formula: { source: 'x', ast: ast as never } }] }));
      expect(at(formula({ field: F.faellig, via: 'rel_irgendwas001' }))).toContain('automation.formula_via@/automations/3/actions/1/values/0/formula');
      expect(at(formula({ field: 'fld_eintrag0001' }))).toContain('automation.formula_field@/automations/3/actions/1/values/0/formula');
      expect(at(formula({ lit: 'x' }, F.status))).toContain('automation.formula_target@/automations/3/actions/1/values/0/formula');
      expect(at(frist((a) => (a.actions[0] = { kind: 'notify', message: '   ' })))).toContain('automation.notify_message@/automations/3/actions/0/message');
    });

    it('Kurzbeschreibung', () => {
      const d = frist();
      const t = d.tables[0];
      const label = (trigger: AutomationDef['trigger']) => triggerLabel({ ...d.automations![3]!, trigger }, t);
      expect(label({ kind: 'date_reached', fieldId: F.faellig, offsetDays: -3, at: '08:00' })).toBe('3 Tage vor „Fällig“ („Aufgaben“, ab 08:00)');
      expect(label({ kind: 'date_reached', fieldId: F.faellig })).toBe('„Fällig“ ist heute („Aufgaben“, ab 07:00)');
      expect(label({ kind: 'date_reached', fieldId: F.faellig, offsetDays: 1 })).toBe('1 Tag nach „Fällig“ („Aufgaben“, ab 07:00)');
    });
  });
});
