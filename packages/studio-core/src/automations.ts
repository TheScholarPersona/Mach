/**
 * Automationen im Studio (ADR-0051). Rein: liefern einen neuen Entwurf oder einen Fehler.
 * Geprüft wird mit denselben Regeln wie in der Definition (automationProblems); die Bedingung prüft die Validierung des Entwurfs.
 */
import { err, forgeError, newId, ok, type RandomSource, type Result } from '@forge/foundation';
import { AUTOMATION_LIMITS, automationProblems, type AppDefinition, type AutomationDef } from '@forge/definition';

const fail = (code: string, message: string): Result<never> => err(forgeError(`studio.${code}`, message));

export type AutomationInput = Omit<AutomationDef, 'id'>;

function normalize(a: AutomationInput): AutomationInput {
  const out: AutomationInput = { name: a.name.trim(), tableId: a.tableId, trigger: a.trigger, actions: a.actions };
  if (a.description?.trim()) out.description = a.description.trim();
  if (a.enabled === false) out.enabled = false;
  if (a.condition) out.condition = a.condition;
  if (out.trigger.kind === 'record_updated' && !out.trigger.fields?.length) out.trigger = { kind: 'record_updated' };
  if (out.trigger.kind === 'schedule' && out.trigger.every === 'day' && !out.trigger.at) out.trigger = { ...out.trigger, at: '07:00' };
  return out;
}

function check(def: AppDefinition, a: AutomationDef): Result<true> {
  const p = automationProblems(def, a).find((x) => x.severity === 'error');
  return p ? fail('automation_invalid', p.message) : ok(true);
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
