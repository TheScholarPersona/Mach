/**
 * Fachliche Prüfung von Automationen (ADR-0051) – ohne Bedingung (die prüft `semantics` mit dem Filter-Prüfer).
 * Rein; genutzt von der semantischen Validierung und vom Studio.
 */
import { fieldType, type FieldSpec } from '@forge/field-types';
import type { AppDefinition, AutomationAssignment, AutomationDef, FieldDef, TableDef } from './types.ts';

export interface AutomationProblem {
  code: string;
  severity: 'error' | 'warning';
  /** Pfad relativ zur Automation, z. B. "/actions/0/values/1/fieldId". */
  at: string;
  message: string;
}

/** Höchstwerte (Sicherheitskonzept T4). */
export const AUTOMATION_LIMITS = { automations: 100, actions: 10, assignments: 100 } as const;
/** Feldtypen, die eine Automation nicht setzen kann (brauchen je Eintrag eigene Dateien). */
const NO_ASSIGN = new Set(['file', 'image']);

const specOf = (f: FieldDef): FieldSpec => ({ type: f.type, options: f.options as FieldSpec['options'], validation: f.validation });
const isInverse = (def: AppDefinition, f: FieldDef) => (def.relations ?? []).some((r) => r.to.inverseFieldId === f.id);

/** Kann eine Automation dieses Feld schreiben? */
export function automationWritable(def: AppDefinition, f: FieldDef): boolean {
  const m = fieldType(f.type);
  return m.supported && !m.system && !f.archived && f.type !== 'formula' && f.type !== 'rollup' && !NO_ASSIGN.has(f.type) && !isInverse(def, f);
}

/** Zieltabelle einer Verknüpfung (nur Vorwärtsseite). */
export function referenceTarget(def: AppDefinition, f: FieldDef): string | undefined {
  return (def.relations ?? []).find((r) => r.from.fieldId === f.id)?.to.tableId;
}

/** Passt der Wert von `from` (Feld des auslösenden Eintrags) in das Feld `to`? Gleicher Typ, oder Text als Ziel. */
export function assignableFrom(from: FieldDef, to: FieldDef): boolean {
  const resultType = from.type === 'formula' ? ((from.options as { resultType?: string } | undefined)?.resultType ?? 'text') : from.type;
  if (to.type === 'text' || to.type === 'long_text') return !NO_ASSIGN.has(from.type);
  if (resultType === to.type) return true;
  // Zeitstempel des Systems sind Zeitpunkte
  return to.type === 'datetime' && (from.type === 'created_at' || from.type === 'updated_at');
}

function assignmentProblems(def: AppDefinition, trigger: TableDef, target: TableDef, list: readonly AutomationAssignment[], at: string): AutomationProblem[] {
  const out: AutomationProblem[] = [];
  const err = (code: string, path: string, message: string) => out.push({ code, severity: 'error', at: path, message });
  if (!list.length) err('automation.values_empty', at, 'Bitte mindestens ein Feld angeben');
  if (list.length > AUTOMATION_LIMITS.assignments) err('automation.values_limit', at, `Höchstens ${AUTOMATION_LIMITS.assignments} Felder je Aktion`);
  const seen = new Set<string>();
  list.forEach((a, i) => {
    const p = `${at}/${i}`;
    const f = target.fields.find((x) => x.id === a.fieldId);
    if (!f) return err('automation.field_missing', `${p}/fieldId`, `Feld ${a.fieldId} gibt es in „${target.name}“ nicht`);
    if (seen.has(f.id)) err('automation.field_twice', `${p}/fieldId`, `„${f.label}“ ist doppelt angegeben`);
    seen.add(f.id);
    if (!automationWritable(def, f)) return err('automation.field_readonly', `${p}/fieldId`, `„${f.label}“ kann eine Automation nicht setzen`);
    if ('value' in a) {
      if (a.value === null) {
        if (f.required) err('automation.required', `${p}/value`, `„${f.label}“ ist Pflicht und kann nicht geleert werden`);
        return;
      }
      const m = fieldType(f.type);
      const r = m.fromJson(a.value, specOf(f));
      if (!r.ok || r.value === null) return err('automation.value', `${p}/value`, `Ungültiger Wert für „${f.label}“`);
      const issues = m.validate(r.value, specOf(f));
      if (issues.length) err('automation.value', `${p}/value`, `„${f.label}“: ${issues[0]!.message}`);
    } else if (a.fromField !== undefined) {
      const src = trigger.fields.find((x) => x.id === a.fromField);
      if (!src) return err('automation.source_missing', `${p}/fromField`, `Feld ${a.fromField} gibt es in „${trigger.name}“ nicht`);
      if (!assignableFrom(src, f)) err('automation.source_type', `${p}/fromField`, `„${src.label}“ passt nicht in „${f.label}“ (anderer Feldtyp)`);
    } else if (a.special === 'today') {
      if (f.type !== 'date') err('automation.special_type', `${p}/special`, `„Heute“ geht nur in ein Datumsfeld, nicht in „${f.label}“`);
    } else if (a.special === 'now') {
      if (f.type !== 'datetime') err('automation.special_type', `${p}/special`, `„Jetzt“ geht nur in ein Feld für Datum und Uhrzeit, nicht in „${f.label}“`);
    } else if (a.special === 'trigger') {
      if (f.type !== 'reference' || referenceTarget(def, f) !== trigger.id) err('automation.special_type', `${p}/special`, `„${f.label}“ verweist nicht auf „${trigger.name}“`);
    }
  });
  return out;
}

/** http(s)-Adresse ohne Zugangsdaten. */
export function validWebhookUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** Prüft eine Automation gegen die Definition (Verweise, schreibbare Felder, Werte, Pflichtfelder beim Anlegen). */
export function automationProblems(def: AppDefinition, a: AutomationDef): AutomationProblem[] {
  const out: AutomationProblem[] = [];
  const err = (code: string, at: string, message: string) => out.push({ code, severity: 'error', at, message });
  const t = def.tables.find((x) => x.id === a.tableId);
  if (!t) {
    err('automation.table_missing', '/tableId', `Tabelle ${a.tableId} existiert nicht`);
    return out;
  }
  if (t.archived) out.push({ code: 'automation.table_archived', severity: 'warning', at: '/tableId', message: `Tabelle „${t.name}“ ist archiviert – die Automation löst nicht mehr aus` });
  if (!a.name.trim()) err('automation.name', '/name', 'Bitte einen Namen angeben');
  if (a.trigger.kind === 'record_updated') {
    (a.trigger.fields ?? []).forEach((id, i) => {
      if (!t.fields.some((f) => f.id === id)) err('automation.trigger_field', `/trigger/fields/${i}`, `Feld ${id} gibt es in „${t.name}“ nicht`);
    });
  }
  if (a.trigger.kind === 'schedule') {
    // Ohne Bedingung träfe eine Zeitsteuerung jedes Mal alle Einträge
    if (!a.condition) err('automation.schedule_condition', '/condition', 'Zeitgesteuerte Automationen brauchen eine Bedingung (welche Einträge?)');
    if (a.trigger.every === 'hour' && a.trigger.at) err('automation.schedule_at', '/trigger/at', 'Eine Uhrzeit gibt es nur bei „täglich“');
  }
  if (!a.actions.length) err('automation.actions_empty', '/actions', 'Bitte mindestens eine Aktion angeben');
  if (a.actions.length > AUTOMATION_LIMITS.actions) err('automation.actions_limit', '/actions', `Höchstens ${AUTOMATION_LIMITS.actions} Aktionen`);
  a.actions.forEach((act, i) => {
    const p = `/actions/${i}`;
    if (act.kind === 'set_fields') out.push(...assignmentProblems(def, t, t, act.values, `${p}/values`));
    else if (act.kind === 'create_record') {
      const target = def.tables.find((x) => x.id === act.tableId);
      if (!target) return err('automation.table_missing', `${p}/tableId`, `Tabelle ${act.tableId} existiert nicht`);
      if (target.archived) err('automation.table_archived', `${p}/tableId`, `In die archivierte Tabelle „${target.name}“ kann nichts angelegt werden`);
      out.push(...assignmentProblems(def, t, target, act.values, `${p}/values`));
      for (const f of target.fields) {
        if (f.required && f.default === undefined && automationWritable(def, f) && !act.values.some((v) => v.fieldId === f.id)) err('automation.required_missing', `${p}/values`, `Pflichtfeld „${f.label}“ von „${target.name}“ fehlt`);
      }
    } else if (act.kind === 'webhook') {
      if (!validWebhookUrl(act.url)) err('automation.webhook_url', `${p}/url`, 'Bitte eine gültige http(s)-Adresse ohne Zugangsdaten angeben, z. B. http://localhost:1880/forge');
    }
  });
  return out;
}

/** Kurzbeschreibung des Auslösers für Listen und Protokoll. */
export function triggerLabel(a: AutomationDef, t: TableDef | undefined): string {
  const name = t ? `„${t.name}“` : 'Eintrag';
  if (a.trigger.kind === 'record_created') return `Neuer Eintrag in ${name}`;
  if (a.trigger.kind === 'record_updated') {
    const fields = (a.trigger.fields ?? []).map((id) => t?.fields.find((f) => f.id === id)?.label ?? id);
    return fields.length ? `${fields.map((x) => `„${x}“`).join(', ')} in ${name} geändert` : `Eintrag in ${name} geändert`;
  }
  return a.trigger.every === 'hour' ? `Stündlich (${name})` : `Täglich um ${a.trigger.at ?? '07:00'} (${name})`;
}
