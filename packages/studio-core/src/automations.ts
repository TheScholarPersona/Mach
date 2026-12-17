/**
 * Automationen im Studio (ADR-0051). Rein: liefern einen neuen Entwurf oder einen Fehler.
 * Geprüft wird mit denselben Regeln wie in der Definition (automationProblems); die Bedingung prüft die Validierung des Entwurfs.
 */
import { err, forgeError, newId, ok, type RandomSource, type Result } from '@forge/foundation';
import { AUTOMATION_LIMITS, automationProblems, formulaTargetType, type AppDefinition, type AutomationDef, type FormulaExpression } from '@forge/definition';
import { checkFormula, parseFormula, printFormula } from '@forge/formula';

const fail = (code: string, message: string): Result<never> => err(forgeError(`studio.${code}`, message));

export type AutomationInput = Omit<AutomationDef, 'id'>;

function normalize(a: AutomationInput): AutomationInput {
  const out: AutomationInput = { name: a.name.trim(), tableId: a.tableId, trigger: a.trigger, actions: a.actions };
  if (a.description?.trim()) out.description = a.description.trim();
  if (a.enabled === false) out.enabled = false;
  if (a.condition) out.condition = a.condition;
  if (a.approval) out.approval = true;
  if (out.trigger.kind === 'record_updated' && !out.trigger.fields?.length) out.trigger = { kind: 'record_updated' };
  if (out.trigger.kind === 'schedule' && out.trigger.every === 'day' && !out.trigger.at) out.trigger = { ...out.trigger, at: '07:00' };
  if (out.trigger.kind === 'date_reached') {
    const { fieldId, offsetDays, at } = out.trigger;
    out.trigger = { kind: 'date_reached', fieldId, ...(offsetDays ? { offsetDays } : {}), at: at || '07:00' };
  }
  return out;
}

function check(def: AppDefinition, a: AutomationDef): Result<true> {
  const p = automationProblems(def, a).find((x) => x.severity === 'error');
  if (p) return fail('automation_invalid', p.message);
  // Werte rechnen (ADR-0071): Typprüfung der Formeln wie bei Formelfeldern
  const source = def.tables.find((t) => t.id === a.tableId)!;
  for (const act of a.actions) {
    if (act.kind !== 'set_fields' && act.kind !== 'create_record') continue;
    const target = def.tables.find((t) => t.id === (act.kind === 'create_record' ? act.tableId : a.tableId));
    for (const v of act.values) {
      if (!v.formula) continue;
      const f = target?.fields.find((x) => x.id === v.fieldId);
      const issue = checkFormula(v.formula.ast, def, source, f ? formulaTargetType(f) : undefined, '')[0];
      if (issue) return fail('automation_invalid', `„${f?.label ?? v.fieldId}“: ${issue.message}`);
    }
  }
  return ok(true);
}

/** Formeltext für „Werte rechnen“ (ADR-0071) übersetzen: Feldnamen der auslösenden Tabelle werden zu IDs; angezeigt wird der normalisierte Text. */
export function compileAutomationFormula(def: AppDefinition, tableId: string, source: string): Result<FormulaExpression> {
  const table = def.tables.find((t) => t.id === tableId);
  if (!table) return fail('automation_invalid', 'Tabelle nicht gefunden');
  if (!source.trim()) return fail('automation_formula', 'Bitte eine Formel angeben, z. B. [Betrag] * 2');
  const parsed = parseFormula(source, { def, table });
  if (!parsed.ok) return fail('automation_formula', parsed.error.message);
  return ok({ languageVersion: 1, source: printFormula(parsed.value, { def, table }), ast: parsed.value });
}

export function addAutomation(def: AppDefinition, input: AutomationInput, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; automationId: string }> {
  if ((def.automations ?? []).length >= AUTOMATION_LIMITS.automations) return fail('automation_limit', `Höchstens ${AUTOMATION_LIMITS.automations} Automationen je App`);
  const a: AutomationDef = { id: newId('aut', ctx.random), ...normalize(input) };
  const c = check(def, a);
  if (!c.ok) return c;
  const d = structuredClone(def);
  d.automations = [...(d.automations ?? []), a];
  return ok({ def: d, automationId: a.id });
}

export function updateAutomation(def: AppDefinition, automationId: string, input: AutomationInput): Result<AppDefinition> {
  const i = (def.automations ?? []).findIndex((x) => x.id === automationId);
  if (i < 0) return fail('automation_missing', 'Automation nicht gefunden');
  const a: AutomationDef = { id: automationId, ...normalize(input) };
  const c = check(def, a);
  if (!c.ok) return c;
  const d = structuredClone(def);
  d.automations![i] = a;
  return ok(d);
}

export function setAutomationEnabled(def: AppDefinition, automationId: string, enabled: boolean): Result<AppDefinition> {
  const d = structuredClone(def);
  const a = d.automations?.find((x) => x.id === automationId);
  if (!a) return fail('automation_missing', 'Automation nicht gefunden');
  if (enabled) delete a.enabled;
  else a.enabled = false;
  return ok(d);
}

export function removeAutomation(def: AppDefinition, automationId: string): Result<AppDefinition> {
  if (!(def.automations ?? []).some((x) => x.id === automationId)) return fail('automation_missing', 'Automation nicht gefunden');
  const d = structuredClone(def);
  d.automations = d.automations!.filter((x) => x.id !== automationId);
  if (!d.automations.length) delete d.automations;
  return ok(d);
}
