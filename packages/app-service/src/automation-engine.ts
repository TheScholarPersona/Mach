/**
 * Automationen (ADR-0051): reine Hilfen für den Ablauf – Auslöser erkennen, Bedingung prüfen, Werte bilden, Fälligkeit.
 * Die Ausführung (Commands, Journal, Protokoll) liegt im Dienst; hier gibt es keinen Speicherzugriff.
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';
import { fieldType, type CanonicalValue, type FieldSpec } from '@forge/field-types';
import { evaluateFilter, type AppDefinition, type AutomationAssignment, type AutomationDef, type FieldDef, type Filter, type TableDef } from '@forge/definition';
import { evaluateFormula, fromFieldValue, resultSpec, toFieldValue, type FVal } from '@forge/formula';
import type { RecordData } from '@forge/data-engine';

/** Herkünfte, deren Änderungen Automationen auslösen. Automationen selbst, Importe, Migrationen und Sync lösen nichts aus. */
export const AUTOMATION_ORIGINS: ReadonlySet<string> = new Set(['ui', 'integration']);
/** Höchstens so viele Einträge je zeitgesteuertem Lauf. */
export const SCHEDULE_BATCH = 500;
/** Probelauf (ADR-0092): so viele letzte Einträge werden bei angelegt/geändert geprüft, so viele werden gezeigt. */
export const PREVIEW_SAMPLE = 20;
export const PREVIEW_SHOW = 20;
/** So viele Läufe bleiben im Protokoll. */
export const RUN_LOG_SIZE = 200;
/** So viele Hinweise (ADR-0071) bleiben gespeichert. */
export const NOTICE_LOG_SIZE = 200;
/** Freigaben (ADR-0093): höchstens so viele warten gleichzeitig; ältere fallen weg und stehen als verworfen im Protokoll. */
export const APPROVAL_LIMIT = 100;

/** Hinweis einer Automation in CUONG OS (Aktion „Hinweis“, ADR-0071). */
export interface AutomationNotice {
  id: string;
  at: string;
  appId: string;
  automationId: string;
  /** Name der Automation zum Zeitpunkt des Laufs. */
  name: string;
  tableId: string;
  recordId?: string;
  /** Anzeigename des auslösenden Eintrags. */
  label?: string;
  message: string;
  read: boolean;
}

/** „Datum erreicht“ holt höchstens so viele verpasste Tage nach (CUONG OS war geschlossen). */
export const DATE_CATCH_UP_DAYS = 31;

/** Lauf, der auf Freigabe wartet (ADR-0093). Gespeichert in den Arbeitsbereich-Einstellungen, nicht im Journal. */
export interface AutomationApproval {
  id: string;
  at: string;
  appId: string;
  automationId: string;
  /** Name der Automation zum Zeitpunkt des Auslösens. */
  name: string;
  trigger: AutomationDef['trigger']['kind'];
  tableId: string;
  /** Betroffene Einträge (zeitgesteuert: alle passenden, höchstens SCHEDULE_BATCH). */
  recordIds: string[];
  /** Anzeigename bei genau einem Eintrag. */
  label?: string;
}

export interface AutomationRun {
  id: string;
  at: string;
  appId: string;
  automationId: string;
  name: string;
  trigger: AutomationDef['trigger']['kind'] | 'manual';
  /** Anzahl bearbeiteter Einträge (zeitgesteuert: alle passenden). */
  records: number;
  label?: string;
  ok: boolean;
  message: string;
  /** Transaktionen der Aktionen in Ausführungsreihenfolge – Rückgängig in umgekehrter Reihenfolge. */
  txIds: string[];
  /** Transaktion, auf die der Lauf reagiert hat (angelegt, geändert). */
  causeTxId?: string;
}

const specOf = (f: FieldDef): FieldSpec => ({ type: f.type, options: f.options as FieldSpec['options'], validation: f.validation });

export const enabledAutomations = (def: AppDefinition): AutomationDef[] => (def.automations ?? []).filter((a) => a.enabled !== false && !def.tables.find((t) => t.id === a.tableId)?.archived);

/** Trifft die Bedingung auf die Werte zu? Ohne Bedingung: ja. Unbekannte Felder (archiviert) → nein. */
export function conditionMatches(a: AutomationDef, t: TableDef, values: Readonly<Record<string, unknown>>, today: string): boolean {
  if (!a.condition) return true;
  try {
    return evaluateFilter(a.condition, {
      valueOf: (id) => (values[id] ?? null) as CanonicalValue | null,
      specOf: (id) => {
        const f = t.fields.find((x) => x.id === id);
        return f ? specOf(f) : undefined;
      },
      today,
    });
  } catch {
    return false;
  }
}

/**
 * Soll eine Änderung die Automation auslösen? Bei „geändert“ mit Bedingung nur beim Übergang (vorher nicht erfüllt, jetzt erfüllt),
 * damit jede weitere Änderung desselben Eintrags nicht erneut auslöst.
 */
export function shouldFire(a: AutomationDef, t: TableDef, kind: 'record.insert' | 'record.update', after: RecordData, before: Readonly<Record<string, unknown>> | null, changed: readonly string[], today: string): boolean {
  if (kind === 'record.insert') return a.trigger.kind === 'record_created' && conditionMatches(a, t, after.values, today);
  if (a.trigger.kind !== 'record_updated') return false;
  const watched = a.trigger.fields ?? [];
  if (watched.length && !watched.some((f) => changed.includes(f))) return false;
  if (!conditionMatches(a, t, after.values, today)) return false;
  return !a.condition || !before || !conditionMatches(a, t, before, today);
}

/** Werte des Eintrags vor der Änderung: aktuelle Werte, überschrieben mit den alten Werten aus dem Journal (JSON-Form). */
export function valuesBefore(t: TableDef, after: RecordData, beforeJson: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...after.values };
  for (const [id, json] of Object.entries(beforeJson)) {
    const f = t.fields.find((x) => x.id === id);
    if (!f) continue;
    const r = fieldType(f.type).fromJson(json, specOf(f));
    out[id] = r.ok ? r.value : null;
  }
  return out;
}

/** Bildet die Feldwerte einer Aktion aus festen Werten, Feldern des auslösenden Eintrags und besonderen Werten. */
export function resolveAssignments(target: TableDef, source: TableDef, list: readonly AutomationAssignment[], trigger: RecordData | null, clock: { nowIso: string; today: string }, locale = 'de-DE'): Result<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const a of list) {
    const f = target.fields.find((x) => x.id === a.fieldId);
    if (!f) return err(forgeError('automation.field_missing', `Feld ${a.fieldId} gibt es nicht mehr`));
    const m = fieldType(f.type);
    if ('value' in a) {
      if (a.value === null) out[f.id] = null;
      else {
        const r = m.fromJson(a.value, specOf(f));
        if (!r.ok) return err(forgeError('automation.value', `Ungültiger Wert für „${f.label}“`));
        out[f.id] = r.value;
      }
    } else if (a.special === 'today') out[f.id] = clock.today;
    else if (a.special === 'now') out[f.id] = clock.nowIso;
    else if (a.special === 'trigger') {
      if (!trigger) return err(forgeError('automation.no_record', `„${f.label}“: kein auslösender Eintrag`));
      out[f.id] = trigger.id;
    } else if (a.formula) {
      // Werte rechnen (ADR-0071): Formel über die Felder des auslösenden Eintrags, Ergebnis im Typ des Zielfelds
      if (!trigger) return err(forgeError('automation.no_record', `„${f.label}“: kein auslösender Eintrag`));
      const r = computeFormula(a.formula.ast, source, trigger, clock.today);
      if (!r.ok) return err(forgeError('automation.formula', `„${f.label}“: ${r.message}`));
      const v = toFieldValue(r.value, specOf(f));
      if (!v.ok) return err(forgeError('automation.formula', `„${f.label}“: ${v.error.message}`));
      out[f.id] = v.value;
    } else if (a.fromField !== undefined) {
      const src = source.fields.find((x) => x.id === a.fromField);
      if (!src) return err(forgeError('automation.source_missing', `Quellfeld ${a.fromField} gibt es nicht mehr`));
      if (!trigger) return err(forgeError('automation.no_record', `„${f.label}“: kein auslösender Eintrag`));
      const v = (trigger.values[src.id] ?? null) as CanonicalValue | null;
      if (v === null) out[f.id] = null;
      else if ((f.type === 'text' || f.type === 'long_text') && src.type !== f.type) {
        const spec = src.type === 'formula' ? ({ type: ((src.options as { resultType?: string } | undefined)?.resultType ?? 'text') as FieldSpec['type'], options: src.options as FieldSpec['options'] } as FieldSpec) : specOf(src);
        out[f.id] = fieldType(spec.type).format(v, spec, { locale });
      } else out[f.id] = v;
    }
  }
  return ok(out);
}

/** Formel über die Werte eines Eintrags auswerten (ohne Verknüpfungen – die schließt die Prüfung aus). */
export function computeFormula(ast: NonNullable<AutomationAssignment['formula']>['ast'], t: TableDef, rec: RecordData, today: string): { ok: true; value: FVal } | { ok: false; message: string } {
  const r = evaluateFormula(ast, {
    value: (id) => {
      const f = t.fields.find((x) => x.id === id);
      if (!f) return null;
      const spec = f.type === 'formula' ? resultSpec(f.options) : specOf(f);
      return fromFieldValue((rec.values[id] ?? null) as CanonicalValue | null, spec);
    },
    lookup: () => null,
    aggregate: () => [],
    direction: () => undefined,
    today,
  });
  return r.ok ? r : { ok: false, message: r.message };
}

/** Tag (JJJJ-MM-TT) plus/minus Tage, kalendarisch (UTC-Rechnung ohne Zeitzoneneinfluss). */
export function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * „Datum erreicht“ (ADR-0071): Bedingung für die Einträge, deren Datum plus Versatz in (letzter Lauf, heute] liegt.
 * Erster Lauf: nur heute. Verpasste Tage werden bis DATE_CATCH_UP_DAYS nachgeholt; jeder Eintrag kommt so je Datum genau einmal.
 */
export function dateReachedWhere(a: AutomationDef, today: string, lastRunDay: string | null): Filter | null {
  if (a.trigger.kind !== 'date_reached') return null;
  const off = a.trigger.offsetDays ?? 0;
  let from = lastRunDay ? addDays(lastRunDay, 1) : today;
  const earliest = addDays(today, -(DATE_CATCH_UP_DAYS - 1));
  if (from < earliest) from = earliest;
  if (from > today) return null;
  const field = a.trigger.fieldId;
  const range: Filter = { op: 'and', args: [{ op: 'gte', field, value: addDays(from, -off) }, { op: 'lte', field, value: addDays(today, -off) }] };
  return a.condition ? { op: 'and', args: [range, a.condition] } : range;
}

/** Lokale Minute des Tages und Datum (JJJJ-MM-TT) eines Zeitpunkts – in der Zeitzone der Laufzeit. */
export function local(ms: number): { day: string; minute: number; hour: string } {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  const day = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return { day, minute: d.getHours() * 60 + d.getMinutes(), hour: `${day}T${p(d.getHours())}` };
}

/**
 * Ist eine zeitgesteuerte Automation fällig? Stündlich: einmal je angefangener Stunde. Täglich: einmal am Tag, sobald die Uhrzeit erreicht ist.
 * Verpasste Läufe (CUONG OS war geschlossen) werden beim nächsten Öffnen einmal nachgeholt, nicht mehrfach.
 */
export function isDue(trigger: AutomationDef['trigger'], lastRunMs: number | null, nowMs: number): boolean {
  if (trigger.kind !== 'schedule' && trigger.kind !== 'date_reached') return false;
  const now = local(nowMs);
  const last = lastRunMs === null ? null : local(lastRunMs);
  if (trigger.kind === 'schedule' && trigger.every === 'hour') return !last || last.hour !== now.hour;
  const [h, m] = (trigger.at ?? '07:00').split(':').map(Number) as [number, number];
  if (now.minute < h * 60 + m) return false;
  return !last || last.day !== now.day || last.minute < h * 60 + m;
}
