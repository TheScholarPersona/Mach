/**
 * Vorlagen für AI Handover im Studio (ADR-0062). Rein: liefern einen neuen Entwurf oder einen Fehler.
 * Geprüft werden Verweise und Grenzen; was die Validierung der Definition ohnehin prüft, wird hier früh und verständlich gemeldet.
 */
import { err, forgeError, newId, ok, type RandomSource, type Result } from '@forge/foundation';
import type { AppDefinition, HandoverDef, HandoverSection } from '@forge/definition';

const fail = (code: string, message: string): Result<never> => err(forgeError(`studio.${code}`, message));

export const HANDOVER_LIMITS = { handovers: 50, name: 120, description: 2000, task: 8000, answerFormat: 4000, limit: 2000, tables: 50 } as const;
export const HANDOVER_DEFAULT_LIMIT = 200;
export const HANDOVER_SECTIONS: readonly HandoverSection[] = ['context', 'model', 'rules', 'data'];

export type HandoverInput = Omit<HandoverDef, 'id'>;

/** Leere Angaben weglassen, Standardwerte nicht speichern – so bleibt die Definition knapp. */
export function normalizeHandover(h: HandoverInput): HandoverInput {
  const out: HandoverInput = { name: h.name.trim().replace(/\s+/g, ' ') };
  if (h.description?.trim()) out.description = h.description.trim();
  if (h.tables?.length) out.tables = h.tables.map((t) => (t.viewId ? { tableId: t.tableId, viewId: t.viewId } : { tableId: t.tableId }));
  if (h.task?.trim()) out.task = h.task.trim();
  if (h.answerFormat?.trim()) out.answerFormat = h.answerFormat.trim();
  const off = HANDOVER_SECTIONS.filter((s) => h.sections?.[s] === false);
  if (off.length) out.sections = Object.fromEntries(off.map((s) => [s, false]));
  if (h.limit !== undefined && h.limit !== HANDOVER_DEFAULT_LIMIT) out.limit = h.limit;
  if (h.layout === 'sections') out.layout = 'sections';
  if (h.excludeFieldIds?.length) out.excludeFieldIds = [...new Set(h.excludeFieldIds)];
  return out;
}

function check(def: AppDefinition, h: HandoverInput, exceptId?: string): Result<true> {
  if (!h.name) return fail('name_required', 'Bitte einen Namen für die Vorlage angeben');
  if (h.name.length > HANDOVER_LIMITS.name) return fail('handover_invalid', `Der Name ist zu lang (höchstens ${HANDOVER_LIMITS.name} Zeichen)`);
  if ((h.description?.length ?? 0) > HANDOVER_LIMITS.description) return fail('handover_invalid', `Die Beschreibung ist zu lang (höchstens ${HANDOVER_LIMITS.description} Zeichen)`);
  if ((h.task?.length ?? 0) > HANDOVER_LIMITS.task) return fail('handover_invalid', `Der Auftrag ist zu lang (höchstens ${HANDOVER_LIMITS.task} Zeichen)`);
  if ((h.answerFormat?.length ?? 0) > HANDOVER_LIMITS.answerFormat) return fail('handover_invalid', `Das Antwortformat ist zu lang (höchstens ${HANDOVER_LIMITS.answerFormat} Zeichen)`);
  if (h.limit !== undefined && (!Number.isInteger(h.limit) || h.limit < 0 || h.limit > HANDOVER_LIMITS.limit)) return fail('handover_invalid', `Höchstzahl der Einträge: 0 bis ${HANDOVER_LIMITS.limit}`);
  if ((h.tables?.length ?? 0) > HANDOVER_LIMITS.tables) return fail('handover_invalid', `Höchstens ${HANDOVER_LIMITS.tables} Tabellen je Vorlage`);
  const seen = new Set<string>();
  for (const t of h.tables ?? []) {
    const table = def.tables.find((x) => x.id === t.tableId);
    if (!table) return fail('handover_invalid', 'Eine gewählte Tabelle existiert nicht');
    if (seen.has(t.tableId)) return fail('handover_invalid', `Tabelle „${table.name}“ ist doppelt gewählt`);
    seen.add(t.tableId);
    if (t.viewId && !(def.views ?? []).some((v) => v.id === t.viewId && v.tableId === t.tableId)) return fail('handover_invalid', `Die Ansicht gehört nicht zur Tabelle „${table.name}“`);
  }
  const fieldIds = new Set(def.tables.flatMap((t) => t.fields.map((f) => f.id)));
  if (h.excludeFieldIds?.some((id) => !fieldIds.has(id))) return fail('handover_invalid', 'Ein ausgeschlossenes Feld existiert nicht');
  const lower = h.name.toLocaleLowerCase('de-DE');
  if ((def.handovers ?? []).some((x) => x.id !== exceptId && x.name.toLocaleLowerCase('de-DE') === lower)) return fail('handover_name_taken', `Es gibt schon eine Vorlage „${h.name}“`);
  return ok(true);
}

export function addHandover(def: AppDefinition, input: HandoverInput, ctx: { random?: RandomSource } = {}): Result<{ def: AppDefinition; handoverId: string }> {
  if ((def.handovers ?? []).length >= HANDOVER_LIMITS.handovers) return fail('handover_limit', `Höchstens ${HANDOVER_LIMITS.handovers} Vorlagen je App`);
  const n = normalizeHandover(input);
  const c = check(def, n);
  if (!c.ok) return c;
  const h: HandoverDef = { id: newId('hnd', ctx.random), ...n };
  const d = structuredClone(def);
  d.handovers = [...(d.handovers ?? []), h];
  return ok({ def: d, handoverId: h.id });
}

export function updateHandover(def: AppDefinition, handoverId: string, input: HandoverInput): Result<AppDefinition> {
  const i = (def.handovers ?? []).findIndex((x) => x.id === handoverId);
  if (i < 0) return fail('handover_missing', 'Vorlage nicht gefunden');
  const n = normalizeHandover(input);
  const c = check(def, n, handoverId);
  if (!c.ok) return c;
  const d = structuredClone(def);
  d.handovers![i] = { id: handoverId, ...n };
  return ok(d);
}

export function removeHandover(def: AppDefinition, handoverId: string): Result<AppDefinition> {
  if (!(def.handovers ?? []).some((x) => x.id === handoverId)) return fail('handover_missing', 'Vorlage nicht gefunden');
  const d = structuredClone(def);
  d.handovers = d.handovers!.filter((x) => x.id !== handoverId);
  if (!d.handovers.length) delete d.handovers;
  return ok(d);
}

/**
 * Verweise auf entfernte Tabellen, Ansichten und Felder aus den Vorlagen streichen (verändert `d`).
 * Eine Vorlage, deren Tabellen alle entfernt wurden, bleibt erhalten und gilt dann für die ganze App.
 */
export function pruneHandoverRefs(d: AppDefinition): void {
  if (!d.handovers) return;
  const tables = new Set(d.tables.map((t) => t.id));
  const views = new Map((d.views ?? []).map((v) => [v.id, v.tableId] as const));
  const fields = new Set(d.tables.flatMap((t) => t.fields.map((f) => f.id)));
  for (const h of d.handovers) {
    if (h.tables) {
      h.tables = h.tables.filter((t) => tables.has(t.tableId)).map((t) => (t.viewId && views.get(t.viewId) !== t.tableId ? { tableId: t.tableId } : t));
      if (!h.tables.length) delete h.tables;
    }
    if (h.excludeFieldIds) {
      h.excludeFieldIds = h.excludeFieldIds.filter((id) => fields.has(id));
      if (!h.excludeFieldIds.length) delete h.excludeFieldIds;
    }
  }
}
