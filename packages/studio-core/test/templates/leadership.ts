/**
 * Quelle der Vorlage „Project Leadership OS“ (Stufe J, ADR-0033).
 *
 * Die Vorlage liegt als offene Datei unter schema/templates/leadership.forgetemplate.json. Diese Datei beschreibt sie
 * lesbar (Formeln als Quelltext); test/leadership-template.test.ts prüft, dass die JSON-Datei exakt hieraus entsteht,
 * und schreibt sie mit FORGE_WRITE_TEMPLATES=1 neu. IDs sind fest (Regel 5) – bestehende nie umbenennen.
 */
import type { AppDefinition, AppTemplate, FieldDef, RelationDef, TableDef, ViewDef, WidgetDef, Filter, DashboardDef, FormDef } from '@forge/definition';
import { parseFormula } from '@forge/formula';

const id = (prefix: string, s: string) => {
  const body = `lo${s}`.toLowerCase().replace(/[^0-9a-z]/g, '');
  if (body.length > 26) throw new Error(`ID zu lang: ${s}`);
  return `${prefix}_${body.padEnd(10, '0')}`;
};

// ---------------- Auswahllisten ----------------
type Choice = { id: string; label: string; color?: string };
const choices = (code: string, items: [string, string, string?][]): Choice[] => items.map(([k, label, color]) => ({ id: id('opt', `${code}${k}`), label, ...(color ? { color } : {}) }));

const prio = (code: string) => choices(`${code}prio`, [['normal', 'Normal', 'slate'], ['hoch', 'Hoch', 'amber'], ['kritisch', 'Kritisch', 'red']]);
const PRIO = prio('pj');
const PRIO_TK = prio('tk');
const PRIO_AT = prio('at');
const ampel = (code: string) => choices(`${code}ampel`, [['gruen', 'Grün', 'green'], ['gelb', 'Gelb', 'amber'], ['rot', 'Rot', 'red']]);
const AMPEL = ampel('pj');
const AMPEL_SR = ampel('sr');
const PHASE = choices('phase', [['init', 'Initiierung', 'slate'], ['plan', 'Planung', 'blue'], ['umsetzung', 'Umsetzung', 'violet'], ['stabil', 'Stabilisierung', 'teal'], ['abgeschl', 'Abgeschlossen', 'green']]);
const STUFE = (code: string) => choices(code, [['niedrig', 'Niedrig', 'green'], ['mittel', 'Mittel', 'amber'], ['hoch', 'Hoch', 'red']]);
const WSK = STUFE('wsk');
const AUSW = STUFE('ausw');
const EINFL = STUFE('einfl');
const INTER = STUFE('inter');
const TASKST = choices('task', [['offen', 'Offen', 'slate'], ['arbeit', 'In Arbeit', 'blue'], ['blockiert', 'Blockiert', 'red'], ['erledigt', 'Erledigt', 'green']]);
const MSST = choices('ms', [['offen', 'Offen', 'slate'], ['plan', 'Im Plan', 'green'], ['gefaehrdet', 'Gefährdet', 'amber'], ['erreicht', 'Erreicht', 'teal'], ['verschoben', 'Verschoben', 'red']]);
const RAIDTYP = choices('raidtyp', [['risiko', 'Risiko', 'red'], ['annahme', 'Annahme', 'blue'], ['issue', 'Issue', 'amber'], ['abhaeng', 'Abhängigkeit', 'violet']]);
const RAIDST = choices('raidst', [['offen', 'Offen', 'slate'], ['bearb', 'In Bearbeitung', 'blue'], ['geschl', 'Geschlossen', 'green']]);
const DECST = choices('dec', [['offen', 'Offen', 'slate'], ['abstimm', 'In Abstimmung', 'amber'], ['entschied', 'Entschieden', 'green']]);
const HALTUNG = choices('halt', [['unterst', 'Unterstützend', 'green'], ['neutral', 'Neutral', 'slate'], ['kritisch', 'Kritisch', 'red']]);
const FORMAT = choices('fmt', [['steerco', 'SteerCo', 'violet'], ['jourfixe', 'Jour Fixe', 'blue'], ['workshop', 'Workshop', 'teal'], ['einszueins', '1:1', 'slate'], ['sonst', 'Sonstiges', 'slate']]);
const ATTST = choices('att', [['offen', 'Offen', 'slate'], ['klaerung', 'In Klärung', 'blue'], ['eskaliert', 'Eskaliert', 'red'], ['erledigt', 'Erledigt', 'green']]);
const NOTIZTYP = choices('notiz', [['quick', 'Notiz', 'slate'], ['tag', 'Tagesplanung', 'blue'], ['woche', 'Wochenrückblick', 'violet'], ['mgmt', 'Managementvorbereitung', 'amber'], ['erfolg', 'Erfolg', 'green']]);
const opt = (list: Choice[], label: string) => {
  const c = list.find((x) => x.label === label);
  if (!c) throw new Error(`Option ${label}`);
  return c.id;
};

// ---------------- Tabellen ----------------
interface FieldSpecIn {
  k: string;
  label: string;
  type: FieldDef['type'];
  required?: boolean;
  unique?: boolean;
  options?: Record<string, unknown>;
  default?: unknown;
  description?: string;
  /** Formelquelltext (wird zu AST übersetzt). */
  formula?: string;
  /** Verknüpfung: Schlüssel der Zieltabelle, Name der Rückwärtsseite. */
  ref?: { to: string; inverse: string; onDelete?: RelationDef['onDelete'] };
}

interface TableIn {
  code: string;
  key: string;
  name: string;
  description: string;
  fields: FieldSpecIn[];
}

const md = { options: { format: 'markdown' } };
const eur = { options: { currency: 'EUR', scale: 2 } };
const sel = (list: Choice[]) => ({ options: { choices: list } });

const TABLES: TableIn[] = [
  {
    code: 'pf', key: 'portfolios', name: 'Portfolios', description: 'Bündel von Projekten mit gemeinsamer Steuerung.',
    fields: [
      { k: 'name', label: 'Name', type: 'text', required: true, unique: true },
      { k: 'verantw', label: 'Verantwortlich', type: 'text' },
      { k: 'beschr', label: 'Beschreibung', type: 'long_text', ...md },
      { k: 'anzahl', label: 'Anzahl Projekte', type: 'formula', formula: 'COUNT([Projekte].[Projektname])', options: { resultType: 'integer' } },
      { k: 'budget', label: 'Budget gesamt', type: 'formula', formula: 'SUM([Projekte].[Budget])', options: { resultType: 'currency', currency: 'EUR', scale: 2 } },
      { k: 'forecast', label: 'Forecast gesamt', type: 'formula', formula: 'SUM([Projekte].[Forecast])', options: { resultType: 'currency', currency: 'EUR', scale: 2 } },
      { k: 'abwges', label: 'Budgetabweichung gesamt', type: 'formula', formula: 'SUM([Projekte].[Budgetabweichung])', options: { resultType: 'currency', currency: 'EUR', scale: 2 } },
      { k: 'rot', label: 'Projekte auf Rot', type: 'formula', formula: 'COUNTIF([Projekte].[Status]; "Rot")', options: { resultType: 'integer' } },
    ],
  },
  {
    code: 'pj', key: 'projekte', name: 'Projekte', description: 'Projekte mit Charter, Ampel, Baseline, Budget und Forecast.',
    fields: [
      { k: 'name', label: 'Projektname', type: 'text', required: true, unique: true },
      { k: 'portfolio', label: 'Portfolio', type: 'reference', ref: { to: 'pf', inverse: 'Projekte' } },
      { k: 'verantw', label: 'Projektleitung', type: 'text' },
      { k: 'sponsor', label: 'Sponsor', type: 'text' },
      { k: 'prio', label: 'Priorität', type: 'single_select', ...sel(PRIO), default: opt(PRIO, 'Normal') },
      { k: 'phase', label: 'Phase', type: 'single_select', ...sel(PHASE), default: opt(PHASE, 'Initiierung') },
      { k: 'ampel', label: 'Status', type: 'single_select', ...sel(AMPEL), required: true, default: opt(AMPEL, 'Grün') },
      { k: 'start', label: 'Start', type: 'date' },
      { k: 'ziel', label: 'Zieltermin', type: 'date' },
      { k: 'baseziel', label: 'Baseline-Endtermin', type: 'date', description: 'Freigegebener Endtermin – Abweichungen werden dagegen gemessen.' },
      { k: 'budget', label: 'Budget', type: 'currency', ...eur },
      { k: 'basebudget', label: 'Baseline-Budget', type: 'currency', ...eur },
      { k: 'forecast', label: 'Forecast', type: 'currency', ...eur },
      { k: 'istkosten', label: 'Ist-Kosten', type: 'currency', ...eur },
      { k: 'charter', label: 'Project Charter', type: 'long_text', ...md },
      { k: 'ziele', label: 'Ziele', type: 'long_text', ...md },
      { k: 'scope', label: 'Scope', type: 'long_text', ...md },
      { k: 'attention', label: 'Management Attention', type: 'long_text', description: 'Was das Management jetzt wissen oder entscheiden muss.' },
      { k: 'budgetabw', label: 'Budgetabweichung', type: 'formula', formula: 'IF(OR(ISBLANK([Forecast]); ISBLANK([Baseline-Budget])); BLANK(); [Forecast] - [Baseline-Budget])', options: { resultType: 'currency', currency: 'EUR', scale: 2 } },
      { k: 'verzug', label: 'Terminverzug (Tage)', type: 'formula', formula: 'IF(OR(ISBLANK([Zieltermin]); ISBLANK([Baseline-Endtermin])); BLANK(); DAYS([Zieltermin]; [Baseline-Endtermin]))', options: { resultType: 'integer' } },
      { k: 'nmeil', label: 'Meilensteine (Anzahl)', type: 'formula', formula: 'COUNT([Meilensteine].[Titel])', options: { resultType: 'integer' } },
      { k: 'naufg', label: 'Aufgaben (Anzahl)', type: 'formula', formula: 'COUNT([Aufgaben].[Titel])', options: { resultType: 'integer' } },
      { k: 'nraid', label: 'RAID-Einträge (Anzahl)', type: 'formula', formula: 'COUNT([RAID].[Titel])', options: { resultType: 'integer' } },
      { k: 'offenaufg', label: 'Offene Aufgaben', type: 'formula', formula: 'COUNTIF([Aufgaben].[Status]; "<>Erledigt")', options: { resultType: 'integer' } },
      { k: 'ueberfaufg', label: 'Überfällige Aufgaben', type: 'formula', formula: 'COUNTIF([Aufgaben].[Überfällig]; TRUE)', options: { resultType: 'integer' } },
      { k: 'offenraid', label: 'Offene RAID-Einträge', type: 'formula', formula: 'COUNTIF([RAID].[Status]; "<>Geschlossen")', options: { resultType: 'integer' } },
      { k: 'maxrisk', label: 'Höchster Risikowert', type: 'formula', formula: 'MAX([RAID].[Risikowert])', options: { resultType: 'integer' } },
    ],
  },
  {
    code: 'ms', key: 'meilensteine', name: 'Meilensteine', description: 'Wesentliche Termine je Projekt.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'projekt', label: 'Projekt', type: 'reference', required: true, ref: { to: 'pj', inverse: 'Meilensteine', onDelete: 'cascade' } },
      { k: 'faellig', label: 'Fällig am', type: 'date', required: true },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(MSST), default: opt(MSST, 'Offen') },
      { k: 'verantw', label: 'Verantwortlich', type: 'text' },
      { k: 'beschr', label: 'Beschreibung', type: 'long_text', ...md },
    ],
  },
  {
    code: 'mt', key: 'meetings', name: 'Meetings', description: 'Steuerkreise, Jour Fixes und Workshops mit Agenda, Notizen und Follow-ups.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'projekt', label: 'Projekt', type: 'reference', ref: { to: 'pj', inverse: 'Meetings', onDelete: 'set_null' } },
      { k: 'datum', label: 'Datum', type: 'date', required: true },
      { k: 'format', label: 'Format', type: 'single_select', ...sel(FORMAT) },
      { k: 'agenda', label: 'Agenda', type: 'long_text', ...md },
      { k: 'notizen', label: 'Notizen', type: 'long_text', ...md },
      { k: 'followups', label: 'Follow-ups', type: 'long_text', ...md },
    ],
  },
  {
    code: 'tk', key: 'aufgaben', name: 'Aufgaben', description: 'Ausführung: wer macht was bis wann; „Top 3“ für den eigenen Tag.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'projekt', label: 'Projekt', type: 'reference', ref: { to: 'pj', inverse: 'Aufgaben', onDelete: 'set_null' } },
      { k: 'meeting', label: 'Aus Meeting', type: 'reference', ref: { to: 'mt', inverse: 'Aufgaben', onDelete: 'set_null' } },
      { k: 'verantw', label: 'Verantwortlich', type: 'text' },
      { k: 'faellig', label: 'Fällig am', type: 'date' },
      { k: 'prio', label: 'Priorität', type: 'single_select', ...sel(PRIO_TK), default: opt(PRIO_TK, 'Normal') },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(TASKST), required: true, default: opt(TASKST, 'Offen') },
      { k: 'top3', label: 'Top 3', type: 'boolean', default: false, description: 'Gehört zu meinen drei wichtigsten Aufgaben.' },
      { k: 'beschr', label: 'Beschreibung', type: 'long_text', ...md },
      { k: 'ueberf', label: 'Überfällig', type: 'formula', formula: 'IF(OR(ISBLANK([Fällig am]); [Status] = "Erledigt"); FALSE; [Fällig am] < TODAY())', options: { resultType: 'boolean' } },
    ],
  },
  {
    code: 'rd', key: 'raid', name: 'RAID', description: 'Risiken, Annahmen, Issues und Abhängigkeiten in einem Register.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'typ', label: 'Typ', type: 'single_select', ...sel(RAIDTYP), required: true, default: opt(RAIDTYP, 'Risiko') },
      { k: 'projekt', label: 'Projekt', type: 'reference', ref: { to: 'pj', inverse: 'RAID', onDelete: 'set_null' } },
      { k: 'wsk', label: 'Wahrscheinlichkeit', type: 'single_select', ...sel(WSK) },
      { k: 'ausw', label: 'Auswirkung', type: 'single_select', ...sel(AUSW) },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(RAIDST), required: true, default: opt(RAIDST, 'Offen') },
      { k: 'verantw', label: 'Verantwortlich', type: 'text' },
      { k: 'review', label: 'Review am', type: 'date' },
      { k: 'beschr', label: 'Beschreibung', type: 'long_text', ...md },
      { k: 'massnahme', label: 'Maßnahme', type: 'long_text', ...md },
      {
        k: 'wert', label: 'Risikowert', type: 'formula', description: 'Wahrscheinlichkeit × Auswirkung (Niedrig = 1, Mittel = 2, Hoch = 3); leer, solange eines fehlt.',
        formula: 'IF(OR(ISBLANK([Wahrscheinlichkeit]); ISBLANK([Auswirkung])); BLANK(); IF([Wahrscheinlichkeit] = "Hoch"; 3; IF([Wahrscheinlichkeit] = "Mittel"; 2; 1)) * IF([Auswirkung] = "Hoch"; 3; IF([Auswirkung] = "Mittel"; 2; 1)))',
        options: { resultType: 'integer' },
      },
      { k: 'stufe', label: 'Einstufung', type: 'formula', formula: 'IF(ISBLANK([Risikowert]); BLANK(); IF([Risikowert] >= 6; "Kritisch"; IF([Risikowert] >= 3; "Erhöht"; "Gering")))', options: { resultType: 'text' } },
    ],
  },
  {
    code: 'dc', key: 'entscheidungen', name: 'Entscheidungen', description: 'Decision Log: Kontext, Optionen, Empfehlung, Ergebnis.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'projekt', label: 'Projekt', type: 'reference', ref: { to: 'pj', inverse: 'Entscheidungen', onDelete: 'set_null' } },
      { k: 'meeting', label: 'Meeting', type: 'reference', ref: { to: 'mt', inverse: 'Entscheidungen', onDelete: 'set_null' } },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(DECST), required: true, default: opt(DECST, 'Offen') },
      { k: 'verantw', label: 'Entscheider', type: 'text' },
      { k: 'faellig', label: 'Benötigt bis', type: 'date' },
      { k: 'datum', label: 'Entschieden am', type: 'date' },
      { k: 'kontext', label: 'Kontext', type: 'long_text', ...md },
      { k: 'optionen', label: 'Optionen', type: 'long_text', ...md },
      { k: 'empfehlung', label: 'Empfehlung', type: 'long_text', ...md },
      { k: 'ergebnis', label: 'Ergebnis', type: 'long_text', ...md },
    ],
  },
  {
    code: 'sh', key: 'stakeholder', name: 'Stakeholder', description: 'Einfluss, Interesse, Haltung und Kommunikation.',
    fields: [
      { k: 'name', label: 'Name', type: 'text', required: true },
      { k: 'projekt', label: 'Projekt', type: 'reference', ref: { to: 'pj', inverse: 'Stakeholder', onDelete: 'set_null' } },
      { k: 'rolle', label: 'Rolle', type: 'text' },
      { k: 'org', label: 'Organisation', type: 'text' },
      { k: 'einfluss', label: 'Einfluss', type: 'single_select', ...sel(EINFL) },
      { k: 'interesse', label: 'Interesse', type: 'single_select', ...sel(INTER) },
      { k: 'haltung', label: 'Haltung', type: 'single_select', ...sel(HALTUNG), default: opt(HALTUNG, 'Neutral') },
      { k: 'letzter', label: 'Letzter Kontakt', type: 'date' },
      { k: 'naechster', label: 'Nächster Kontakt', type: 'date' },
      { k: 'komm', label: 'Kommunikation', type: 'long_text', ...md },
      {
        k: 'strategie', label: 'Strategie', type: 'formula', description: 'Einfluss/Interesse-Matrix.',
        formula: 'IF(AND([Einfluss] = "Hoch"; [Interesse] = "Hoch"); "Eng einbinden"; IF([Einfluss] = "Hoch"; "Zufriedenstellen"; IF([Interesse] = "Hoch"; "Informieren"; IF(AND(ISBLANK([Einfluss]); ISBLANK([Interesse])); BLANK(); "Beobachten"))))',
        options: { resultType: 'text' },
      },
    ],
  },
  {
    code: 'at', key: 'attention', name: 'Management Attention', description: 'Was das Management entscheiden oder unterstützen muss – mit nächstem Schritt.',
    fields: [
      { k: 'titel', label: 'Handlungsbedarf', type: 'text', required: true },
      { k: 'projekt', label: 'Projekt', type: 'reference', ref: { to: 'pj', inverse: 'Attention-Themen', onDelete: 'set_null' } },
      { k: 'prio', label: 'Priorität', type: 'single_select', ...sel(PRIO_AT), default: opt(PRIO_AT, 'Hoch') },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(ATTST), required: true, default: opt(ATTST, 'Offen') },
      { k: 'entscheider', label: 'Entscheider', type: 'text' },
      { k: 'faellig', label: 'Fällig am', type: 'date' },
      { k: 'entscheidung', label: 'Entscheidung', type: 'reference', ref: { to: 'dc', inverse: 'Attention-Themen', onDelete: 'set_null' } },
      { k: 'naechster', label: 'Nächster Schritt', type: 'long_text', ...md },
      { k: 'ergebnis', label: 'Ergebnis', type: 'long_text', ...md },
    ],
  },
  {
    code: 'sr', key: 'statusberichte', name: 'Statusberichte', description: 'Wochenstände je Projekt – die Historie für Managementberichte.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'projekt', label: 'Projekt', type: 'reference', required: true, ref: { to: 'pj', inverse: 'Statusberichte', onDelete: 'cascade' } },
      { k: 'woche', label: 'Woche ab', type: 'date', required: true },
      { k: 'ampel', label: 'Gesamtstatus', type: 'single_select', ...sel(AMPEL_SR), required: true },
      { k: 'erreicht', label: 'Erreicht', type: 'long_text', ...md },
      { k: 'naechste', label: 'Nächste Schritte', type: 'long_text', ...md },
      { k: 'probleme', label: 'Risiken und Probleme', type: 'long_text', ...md },
    ],
  },
  {
    code: 'nt', key: 'notizen', name: 'Notizen', description: 'Persönliches Leadership OS: Tagesplanung, Wochenrückblick, Vorbereitung, Erfolge. Verweise mit [[Titel]].',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true, unique: true },
      { k: 'typ', label: 'Typ', type: 'single_select', ...sel(NOTIZTYP), default: opt(NOTIZTYP, 'Notiz') },
      { k: 'datum', label: 'Datum', type: 'date' },
      { k: 'projekt', label: 'Projekt', type: 'reference', ref: { to: 'pj', inverse: 'Notizen', onDelete: 'set_null' } },
      { k: 'inhalt', label: 'Inhalt', type: 'long_text', ...md },
    ],
  },
];

const tableId = (code: string) => id('tbl', code);
const fieldId = (code: string, k: string) => id('fld', `${code}${k}`);
const relId = (code: string, k: string) => id('rel', `${code}${k}`);
const invKey = (label: string) => label.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

function buildDefinition(): AppDefinition {
  const tables: TableDef[] = TABLES.map((t) => ({ id: tableId(t.code), key: t.key, name: t.name, description: t.description, primaryFieldId: fieldId(t.code, t.fields[0]!.k), fields: [] }));
  const relations: RelationDef[] = [];
  const byCode = new Map(TABLES.map((t, i) => [t.code, tables[i]!] as const));
  for (const [i, t] of TABLES.entries()) {
    for (const f of t.fields) {
      const fd: FieldDef = { id: fieldId(t.code, f.k), key: f.k === 'name' || f.k === 'titel' ? f.k : invKey(f.label) || f.k, label: f.label, type: f.type };
      if (f.description) fd.description = f.description;
      if (f.required) fd.required = true;
      if (f.unique) fd.unique = true;
      if (f.default !== undefined) fd.default = f.default as never;
      if (f.options) fd.options = { ...(f.options as object) } as never;
      if (f.ref) {
        const target = byCode.get(f.ref.to)!;
        const rid = relId(t.code, f.k);
        const inv = id('fld', `${f.ref.to}inv${t.code}${f.k}`);
        fd.options = { relationId: rid } as never;
        relations.push({ id: rid, kind: 'many_to_one', from: { tableId: tables[i]!.id, fieldId: fd.id }, to: { tableId: target.id, inverseFieldId: inv }, onDelete: f.ref.onDelete ?? 'restrict' });
        target.fields.push({ id: inv, key: invKey(f.ref.inverse), label: f.ref.inverse, type: 'reference', description: `Rückwärtsseite von ${rid}. Wird nicht gespeichert, sondern abgefragt.`, options: { relationId: rid } as never });
      }
      tables[i]!.fields.push(fd);
    }
  }
  // Rückwärtsseiten stehen hinter den eigenen Feldern (Reihenfolge der Formulare/Listen)
  for (const tb of tables) tb.fields.sort((a, b) => Number(a.description?.startsWith('Rückwärtsseite') ?? false) - Number(b.description?.startsWith('Rückwärtsseite') ?? false));
  const def: AppDefinition = {
    format: 'forge.app',
    formatVersion: 1,
    app: { id: 'app_loleadership1', key: 'leadership', name: 'Project Leadership OS', description: 'Portfolio- und Projektsteuerung: Projekte mit Baseline, Aufgaben, RAID, Entscheidungen, Stakeholder, Meetings, Management Attention, Statusberichte und persönliche Planung.', revision: 1 },
    tables,
    relations,
  };
  // Formeln: Quelltext → AST (gleicher Parser wie im Studio)
  for (const [i, t] of TABLES.entries()) {
    for (const f of t.fields) {
      if (!f.formula) continue;
      const fd = tables[i]!.fields.find((x) => x.id === fieldId(t.code, f.k))!;
      const ast = parseFormula(f.formula, { def, table: tables[i]! });
      if (!ast.ok) throw new Error(`Formel ${t.name}/${f.label}: ${ast.error.message}`);
      fd.options = { ...(fd.options as object), expression: { languageVersion: 1, source: f.formula, ast: ast.value } } as never;
    }
  }
  def.views = views();
  def.forms = forms();
  def.dashboards = dashboards();
  def.navigation = {
    items: [
      { id: id('nav', 'cockpit'), label: 'Executive Cockpit', target: { type: 'dashboard', id: id('dsh', 'cockpit') } },
      { id: id('nav', 'projekte'), label: 'Projekte', target: { type: 'view', id: id('viw', 'pjalle') } },
      { id: id('nav', 'aufgaben'), label: 'Aufgaben', target: { type: 'view', id: id('viw', 'tkoffen') } },
      { id: id('nav', 'raid'), label: 'RAID', target: { type: 'view', id: id('viw', 'rdregister') } },
    ],
  };
  return def;
}

const F = fieldId;
const O = opt;
const eq = (field: string, value: unknown): Filter => ({ op: 'eq', field, value });
const neq = (field: string, value: unknown): Filter => ({ op: 'neq', field, value });
const and = (...args: Filter[]): Filter => ({ op: 'and', args });
const lt = (field: string, value: unknown): Filter => ({ op: 'lt', field, value });
const lte = (field: string, value: unknown): Filter => ({ op: 'lte', field, value });
const gte = (field: string, value: unknown): Filter => ({ op: 'gte', field, value });
/** Relatives Datum (ADR-0034): heute ± Tage – bleibt jeden Tag richtig. */
const today = (days: number) => (days ? { rel: 'today', days } : { rel: 'today' });
const view = (code: string, k: string, name: string, type: ViewDef['type'], config: ViewDef['config']): ViewDef => ({ id: id('viw', `${code}${k}`), tableId: tableId(code), name, type, ...(config ? { config } : {}) });
const cols = (code: string, ...ks: string[]) => ks.map((k) => ({ fieldId: F(code, k) }));

function views(): ViewDef[] {
  return [
    view('pf', 'alle', 'Alle Portfolios', 'table', { columns: cols('pf', 'name', 'verantw', 'anzahl', 'rot', 'budget', 'forecast', 'abwges') }),
    view('pj', 'alle', 'Alle Projekte', 'table', { columns: cols('pj', 'name', 'portfolio', 'ampel', 'phase', 'ziel', 'verzug', 'budgetabw', 'offenaufg', 'ueberfaufg', 'maxrisk'), sort: [{ fieldId: F('pj', 'name'), dir: 'asc' }] }),
    view('pj', 'ampel', 'Nach Status', 'kanban', { groupFieldId: F('pj', 'ampel'), columns: cols('pj', 'name', 'portfolio', 'phase', 'ziel') }),
    view('pj', 'phase', 'Nach Phase', 'kanban', { groupFieldId: F('pj', 'phase'), columns: cols('pj', 'name', 'ampel', 'ziel') }),
    view('pj', 'roadmap', 'Roadmap', 'timeline', { dateFieldId: F('pj', 'start'), endDateFieldId: F('pj', 'ziel'), columns: cols('pj', 'name', 'ampel') }),
    view('pj', 'rot', 'Rote Projekte', 'table', { filter: eq(F('pj', 'ampel'), O(AMPEL, 'Rot')), columns: cols('pj', 'name', 'verantw', 'attention', 'ziel') }),
    view('pj', 'baseline', 'Plan und Abweichungen', 'table', { columns: cols('pj', 'name', 'baseziel', 'ziel', 'verzug', 'basebudget', 'forecast', 'budgetabw', 'istkosten') }),
    view('ms', 'alle', 'Alle Meilensteine', 'table', { columns: cols('ms', 'titel', 'projekt', 'faellig', 'status', 'verantw'), sort: [{ fieldId: F('ms', 'faellig'), dir: 'asc' }] }),
    view('ms', 'kalender', 'Kalender', 'calendar', { dateFieldId: F('ms', 'faellig') }),
    view('ms', 'naechste', 'Nächste 30 Tage', 'table', { filter: and(gte(F('ms', 'faellig'), today(0)), lte(F('ms', 'faellig'), today(30))), columns: cols('ms', 'titel', 'projekt', 'faellig', 'status'), sort: [{ fieldId: F('ms', 'faellig'), dir: 'asc' }] }),
    view('tk', 'offen', 'Offene Aufgaben', 'table', { filter: neq(F('tk', 'status'), O(TASKST, 'Erledigt')), columns: cols('tk', 'titel', 'projekt', 'verantw', 'faellig', 'prio', 'status', 'ueberf'), sort: [{ fieldId: F('tk', 'faellig'), dir: 'asc' }] }),
    view('tk', 'ueberf', 'Überfällig', 'table', { filter: and(lt(F('tk', 'faellig'), today(0)), neq(F('tk', 'status'), O(TASKST, 'Erledigt'))), columns: cols('tk', 'titel', 'projekt', 'verantw', 'faellig', 'prio', 'status'), sort: [{ fieldId: F('tk', 'faellig'), dir: 'asc' }] }),
    view('tk', 'board', 'Board', 'kanban', { groupFieldId: F('tk', 'status'), columns: cols('tk', 'titel', 'projekt', 'faellig', 'prio') }),
    view('tk', 'top3', 'Mein Tag – Top 3', 'cards', { filter: and(eq(F('tk', 'top3'), true), neq(F('tk', 'status'), O(TASKST, 'Erledigt'))), columns: cols('tk', 'titel', 'projekt', 'faellig', 'status') }),
    view('tk', 'kalender', 'Kalender', 'calendar', { dateFieldId: F('tk', 'faellig') }),
    view('mt', 'alle', 'Alle Meetings', 'table', { columns: cols('mt', 'titel', 'projekt', 'datum', 'format'), sort: [{ fieldId: F('mt', 'datum'), dir: 'desc' }] }),
    view('mt', 'kalender', 'Kalender', 'calendar', { dateFieldId: F('mt', 'datum') }),
    view('rd', 'register', 'Register', 'table', { columns: cols('rd', 'titel', 'typ', 'projekt', 'wsk', 'ausw', 'wert', 'stufe', 'status', 'review'), sort: [{ fieldId: F('rd', 'review'), dir: 'asc' }] }),
    view('rd', 'typ', 'Nach Typ', 'kanban', { groupFieldId: F('rd', 'typ'), columns: cols('rd', 'titel', 'projekt', 'stufe', 'status') }),
    view('rd', 'offenrisk', 'Offene Risiken', 'table', { filter: and(eq(F('rd', 'typ'), O(RAIDTYP, 'Risiko')), neq(F('rd', 'status'), O(RAIDST, 'Geschlossen'))), columns: cols('rd', 'titel', 'projekt', 'wert', 'stufe', 'verantw', 'review') }),
    view('rd', 'review', 'Review fällig', 'table', { filter: and(lte(F('rd', 'review'), today(0)), neq(F('rd', 'status'), O(RAIDST, 'Geschlossen'))), columns: cols('rd', 'titel', 'typ', 'projekt', 'stufe', 'verantw', 'review'), sort: [{ fieldId: F('rd', 'review'), dir: 'asc' }] }),
    view('dc', 'log', 'Decision Log', 'table', { columns: cols('dc', 'titel', 'projekt', 'status', 'verantw', 'faellig', 'datum'), sort: [{ fieldId: F('dc', 'faellig'), dir: 'asc' }] }),
    view('dc', 'status', 'Nach Status', 'kanban', { groupFieldId: F('dc', 'status'), columns: cols('dc', 'titel', 'projekt', 'faellig') }),
    view('sh', 'alle', 'Alle Stakeholder', 'table', { columns: cols('sh', 'name', 'projekt', 'rolle', 'einfluss', 'interesse', 'strategie', 'haltung', 'naechster') }),
    view('sh', 'einfluss', 'Nach Einfluss', 'kanban', { groupFieldId: F('sh', 'einfluss'), columns: cols('sh', 'name', 'interesse', 'strategie', 'haltung') }),
    view('sh', 'kontakt', 'Kontakt fällig', 'table', { filter: lte(F('sh', 'naechster'), today(7)), columns: cols('sh', 'name', 'projekt', 'rolle', 'strategie', 'letzter', 'naechster'), sort: [{ fieldId: F('sh', 'naechster'), dir: 'asc' }] }),
    view('sh', 'haltung', 'Nach Haltung', 'kanban', { groupFieldId: F('sh', 'haltung'), columns: cols('sh', 'name', 'rolle', 'strategie') }),
    view('at', 'queue', 'Attention Queue', 'table', { filter: neq(F('at', 'status'), O(ATTST, 'Erledigt')), columns: cols('at', 'titel', 'projekt', 'prio', 'entscheider', 'faellig', 'status'), sort: [{ fieldId: F('at', 'faellig'), dir: 'asc' }] }),
    view('at', 'board', 'Board', 'kanban', { groupFieldId: F('at', 'status'), columns: cols('at', 'titel', 'projekt', 'prio', 'faellig') }),
    view('sr', 'alle', 'Wochenstände', 'table', { columns: cols('sr', 'titel', 'projekt', 'woche', 'ampel'), sort: [{ fieldId: F('sr', 'woche'), dir: 'desc' }] }),
    view('sr', 'ampel', 'Nach Ampel', 'kanban', { groupFieldId: F('sr', 'ampel'), columns: cols('sr', 'titel', 'projekt', 'woche') }),
    view('nt', 'alle', 'Alle Notizen', 'table', { columns: cols('nt', 'titel', 'typ', 'datum', 'projekt'), sort: [{ fieldId: F('nt', 'datum'), dir: 'desc' }] }),
    view('nt', 'typ', 'Nach Typ', 'kanban', { groupFieldId: F('nt', 'typ'), columns: cols('nt', 'titel', 'datum') }),
    view('nt', 'kalender', 'Kalender', 'calendar', { dateFieldId: F('nt', 'datum') }),
  ];
}

const section = (code: string, k: string, title: string, columns: number, items: [string, number?][]) => ({ id: id('sec', `${code}${k}`), title, columns, items: items.map(([f, span]) => ({ fieldId: F(code, f), ...(span && span > 1 ? { span } : {}) })) });
const form = (code: string, name: string, sections: ReturnType<typeof section>[]): FormDef => ({ id: id('frm', code), tableId: tableId(code), name, layout: { mode: 'sections', sections } });

function forms(): FormDef[] {
  return [
    form('pj', 'Projekt', [
      section('pj', 'kopf', 'Projekt', 2, [['name', 2], ['portfolio'], ['ampel'], ['phase'], ['prio'], ['verantw'], ['sponsor']]),
      section('pj', 'termine', 'Termine und Budget', 2, [['start'], ['ziel'], ['baseziel'], ['verzug'], ['budget'], ['basebudget'], ['forecast'], ['budgetabw'], ['istkosten']]),
      section('pj', 'charter', 'Charter', 1, [['charter'], ['ziele'], ['scope']]),
      section('pj', 'attn', 'Management', 1, [['attention']]),
    ]),
    form('rd', 'RAID-Eintrag', [
      section('rd', 'kopf', 'Eintrag', 2, [['titel', 2], ['typ'], ['status'], ['projekt'], ['verantw']]),
      section('rd', 'bewert', 'Bewertung', 2, [['wsk'], ['ausw'], ['wert'], ['stufe'], ['review']]),
      section('rd', 'text', 'Beschreibung und Maßnahme', 1, [['beschr'], ['massnahme']]),
    ]),
    form('dc', 'Entscheidung', [
      section('dc', 'kopf', 'Entscheidung', 2, [['titel', 2], ['projekt'], ['status'], ['verantw'], ['faellig'], ['meeting'], ['datum']]),
      section('dc', 'inhalt', 'Vorlage', 1, [['kontext'], ['optionen'], ['empfehlung']]),
      section('dc', 'erg', 'Ergebnis', 1, [['ergebnis']]),
    ]),
    form('sh', 'Stakeholder', [
      section('sh', 'kopf', 'Person', 2, [['name'], ['rolle'], ['org'], ['projekt']]),
      section('sh', 'matrix', 'Einfluss und Interesse', 2, [['einfluss'], ['interesse'], ['strategie'], ['haltung'], ['letzter'], ['naechster']]),
      section('sh', 'komm', 'Kommunikation', 1, [['komm']]),
    ]),
    form('mt', 'Meeting', [
      section('mt', 'kopf', 'Meeting', 2, [['titel', 2], ['projekt'], ['datum'], ['format']]),
      section('mt', 'inhalt', 'Inhalt', 1, [['agenda'], ['notizen'], ['followups']]),
    ]),
  ];
}

const W = (k: string, w: Omit<WidgetDef, 'id'>): WidgetDef => ({ id: id('wdg', k), ...w });

function dashboards(): DashboardDef[] {
  const pj = tableId('pj');
  const tk = tableId('tk');
  const rd = tableId('rd');
  const dc = tableId('dc');
  const at = tableId('at');
  return [
    {
      id: id('dsh', 'cockpit'),
      name: 'Executive Cockpit',
      description: 'Lage des Portfolios auf einen Blick.',
      widgets: [
        W('kpiprojekte', { type: 'kpi', title: 'Aktive Projekte', source: { tableId: pj, filter: neq(F('pj', 'phase'), O(PHASE, 'Abgeschlossen')) }, measure: { fn: 'count' } }),
        W('kpirot', { type: 'kpi', title: 'Projekte auf Rot', source: { tableId: pj, filter: eq(F('pj', 'ampel'), O(AMPEL, 'Rot')) }, measure: { fn: 'count' } }),
        W('kpiueberf', { type: 'kpi', title: 'Überfällige Aufgaben', source: { tableId: tk, filter: and(lt(F('tk', 'faellig'), today(0)), neq(F('tk', 'status'), O(TASKST, 'Erledigt'))) }, measure: { fn: 'count' } }),
        W('kpimeilen', { type: 'kpi', title: 'Meilensteine in 30 Tagen', source: { tableId: tableId('ms'), filter: and(gte(F('ms', 'faellig'), today(0)), lte(F('ms', 'faellig'), today(30))) }, measure: { fn: 'count' } }),
        W('kpiattention', { type: 'kpi', title: 'Offene Management-Themen', source: { tableId: at, filter: neq(F('at', 'status'), O(ATTST, 'Erledigt')) }, measure: { fn: 'count' } }),
        W('kpientsch', { type: 'kpi', title: 'Offene Entscheidungen', source: { tableId: dc, filter: neq(F('dc', 'status'), O(DECST, 'Entschieden')) }, measure: { fn: 'count' } }),
        W('ampel', { type: 'donut', title: 'Projekte nach Status', width: 2, source: { tableId: pj }, measure: { fn: 'count' }, groupBy: { fieldId: F('pj', 'ampel') } }),
        W('phase', { type: 'bar', title: 'Projekte nach Phase', width: 2, source: { tableId: pj }, measure: { fn: 'count' }, groupBy: { fieldId: F('pj', 'phase') }, sort: 'label' }),
        W('budget', { type: 'bar', title: 'Forecast je Portfolio', width: 2, source: { tableId: pj }, measure: { fn: 'sum', fieldId: F('pj', 'forecast') }, groupBy: { fieldId: F('pj', 'portfolio') } }),
        W('raid', { type: 'donut', title: 'Offene RAID-Einträge nach Typ', width: 2, source: { tableId: rd, filter: neq(F('rd', 'status'), O(RAIDST, 'Geschlossen')) }, measure: { fn: 'count' }, groupBy: { fieldId: F('rd', 'typ') } }),
        W('aufgproj', { type: 'table', title: 'Offene Aufgaben je Projekt', width: 2, source: { tableId: tk, filter: neq(F('tk', 'status'), O(TASKST, 'Erledigt')) }, measure: { fn: 'count' }, groupBy: { fieldId: F('tk', 'projekt') } }),
        W('aufgfaellig', { type: 'bar', title: 'Fällige Aufgaben je Monat', width: 2, source: { tableId: tk, filter: neq(F('tk', 'status'), O(TASKST, 'Erledigt')) }, measure: { fn: 'count' }, groupBy: { fieldId: F('tk', 'faellig'), bucket: 'month' }, sort: 'label' }),
      ],
      filters: [{ id: id('flt', 'cockpitpf'), kind: 'choice', label: 'Portfolio', tableId: pj, fieldId: F('pj', 'portfolio') }],
    },
    {
      id: id('dsh', 'finanzen'),
      name: 'Finanzen',
      description: 'Budget, Baseline, Forecast und Ist-Kosten.',
      widgets: [
        W('sumbudget', { type: 'kpi', title: 'Budget', source: { tableId: pj }, measure: { fn: 'sum', fieldId: F('pj', 'budget') } }),
        W('sumbase', { type: 'kpi', title: 'Baseline-Budget', source: { tableId: pj }, measure: { fn: 'sum', fieldId: F('pj', 'basebudget') } }),
        W('sumforecast', { type: 'kpi', title: 'Forecast', source: { tableId: pj }, measure: { fn: 'sum', fieldId: F('pj', 'forecast') } }),
        W('sumist', { type: 'kpi', title: 'Ist-Kosten', source: { tableId: pj }, measure: { fn: 'sum', fieldId: F('pj', 'istkosten') } }),
        W('fcproj', { type: 'bar', title: 'Forecast je Projekt', width: 4, source: { tableId: pj }, measure: { fn: 'sum', fieldId: F('pj', 'forecast') }, groupBy: { fieldId: F('pj', 'name') } }),
      ],
      filters: [
        { id: id('flt', 'finpf'), kind: 'choice', label: 'Portfolio', tableId: pj, fieldId: F('pj', 'portfolio') },
        { id: id('flt', 'finampel'), kind: 'choice', label: 'Status', tableId: pj, fieldId: F('pj', 'ampel') },
      ],
    },
  ];
}

// ---------------- Beispieldaten ----------------
type Row = { id: string; values: Record<string, unknown> };
const row = (code: string, rid: string, v: Record<string, unknown>): Row => ({ id: rid, values: Object.fromEntries(Object.entries(v).map(([k, x]) => [F(code, k), x])) });

function sampleData(): Record<string, Row[]> {
  const A = (l: string) => O(AMPEL, l);
  const P = (l: string) => O(PHASE, l);
  return {
    [tableId('pf')]: [
      row('pf', 'pf1', { name: 'Digitalisierung', verantw: 'Dr. Weber', beschr: 'Kundenportal, Datenplattform und Prozessautomatisierung.' }),
      row('pf', 'pf2', { name: 'Betrieb und Infrastruktur', verantw: 'K. Schulz', beschr: 'Standorte, IT-Infrastruktur und Compliance.' }),
    ],
    [tableId('pj')]: [
      row('pj', 'pj1', { name: 'Kundenportal 2.0', portfolio: 'pf1', verantw: 'A. Nguyen', sponsor: 'Dr. Weber', prio: O(PRIO, 'Hoch'), phase: P('Umsetzung'), ampel: A('Gelb'), start: '2026-09-01', ziel: '2027-04-30', baseziel: '2027-03-31', budget: '480000.00', basebudget: '450000.00', forecast: '510000.00', istkosten: '215000.00', charter: '**Ziel:** Self-Service für 80 % der Standardanfragen.\n\n- Login mit Kundenkonto\n- Rechnungen und Verträge online\n- Anbindung an das CRM', ziele: '1. Kontaktaufkommen im Service −30 %\n2. Kundenzufriedenheit +10 Punkte', scope: 'Im Scope: Web und mobil.\nNicht im Scope: Partnerportal.', attention: 'Zusätzliche Mittel für Penetrationstest (30 T€) freigeben.' }),
      row('pj', 'pj2', { name: 'Datenplattform', portfolio: 'pf1', verantw: 'M. Becker', sponsor: 'Dr. Weber', prio: O(PRIO, 'Normal'), phase: P('Planung'), ampel: A('Grün'), start: '2026-11-01', ziel: '2027-09-30', baseziel: '2027-09-30', budget: '320000.00', basebudget: '320000.00', forecast: '305000.00', istkosten: '40000.00', charter: 'Zentrale Datenplattform für Berichte und Analysen.' }),
      row('pj', 'pj3', { name: 'Standortkonsolidierung Nord', portfolio: 'pf2', verantw: 'S. Yilmaz', sponsor: 'K. Schulz', prio: O(PRIO, 'Kritisch'), phase: P('Umsetzung'), ampel: A('Rot'), start: '2026-06-01', ziel: '2027-06-30', baseziel: '2027-02-28', budget: '1200000.00', basebudget: '1100000.00', forecast: '1350000.00', istkosten: '780000.00', charter: 'Zusammenlegung von drei Standorten in einen.', attention: 'Mietvertrag Altstandort läuft aus – Entscheidung über Verlängerung bis 15.01. nötig.' }),
      row('pj', 'pj4', { name: 'ISO-27001-Zertifizierung', portfolio: 'pf2', verantw: 'J. Hoffmann', sponsor: 'K. Schulz', prio: O(PRIO, 'Hoch'), phase: P('Stabilisierung'), ampel: A('Grün'), start: '2026-03-01', ziel: '2026-12-15', baseziel: '2026-12-15', budget: '150000.00', basebudget: '150000.00', forecast: '142000.00', istkosten: '128000.00' }),
    ],
    [tableId('ms')]: [
      row('ms', 'ms1', { titel: 'Go-live Pilotkunden', projekt: 'pj1', faellig: '2027-02-15', status: O(MSST, 'Gefährdet'), verantw: 'A. Nguyen' }),
      row('ms', 'ms2', { titel: 'Rollout alle Kunden', projekt: 'pj1', faellig: '2027-04-30', status: O(MSST, 'Offen'), verantw: 'A. Nguyen' }),
      row('ms', 'ms3', { titel: 'Architektur freigegeben', projekt: 'pj2', faellig: '2027-01-20', status: O(MSST, 'Im Plan'), verantw: 'M. Becker' }),
      row('ms', 'ms4', { titel: 'Umzug Lager', projekt: 'pj3', faellig: '2027-03-31', status: O(MSST, 'Verschoben'), verantw: 'S. Yilmaz' }),
      row('ms', 'ms5', { titel: 'Zertifizierungsaudit', projekt: 'pj4', faellig: '2026-12-08', status: O(MSST, 'Im Plan'), verantw: 'J. Hoffmann' }),
    ],
    [tableId('mt')]: [
      row('mt', 'mt1', { titel: 'SteerCo Dezember', projekt: 'pj1', datum: '2026-12-10', format: O(FORMAT, 'SteerCo'), agenda: '1. Status und Ampel\n2. Budgetanpassung Penetrationstest\n3. Termin Pilot', notizen: 'Budgeterhöhung grundsätzlich befürwortet, Entscheidung im Januar.', followups: '- [ ] Angebot Penetrationstest einholen\n- [ ] Pilotkunden bestätigen' }),
      row('mt', 'mt2', { titel: 'Jour Fixe Standort Nord', projekt: 'pj3', datum: '2026-12-03', format: O(FORMAT, 'Jour Fixe'), agenda: '- Stand Mietverhandlungen\n- Umzugsplanung Lager' }),
      row('mt', 'mt3', { titel: '1:1 mit Dr. Weber', datum: '2026-12-05', format: O(FORMAT, '1:1'), notizen: 'Prioritäten Q1 abgestimmt: Portal vor Datenplattform.' }),
    ],
    [tableId('tk')]: [
      row('tk', 'tk1', { titel: 'Angebot Penetrationstest einholen', projekt: 'pj1', meeting: 'mt1', verantw: 'A. Nguyen', faellig: '2026-12-18', prio: O(PRIO_TK, 'Hoch'), status: O(TASKST, 'In Arbeit'), top3: true }),
      row('tk', 'tk2', { titel: 'Pilotkunden bestätigen', projekt: 'pj1', meeting: 'mt1', verantw: 'Vertrieb', faellig: '2027-01-10', status: O(TASKST, 'Offen') }),
      row('tk', 'tk3', { titel: 'Datenmodell Kunden abstimmen', projekt: 'pj2', verantw: 'M. Becker', faellig: '2027-01-15', status: O(TASKST, 'Offen') }),
      row('tk', 'tk4', { titel: 'Entscheidungsvorlage Mietvertrag', projekt: 'pj3', verantw: 'S. Yilmaz', faellig: '2026-12-20', prio: O(PRIO_TK, 'Kritisch'), status: O(TASKST, 'In Arbeit'), top3: true, beschr: 'Optionen: Verlängerung 12 Monate vs. Zwischenlösung. Siehe Entscheidung im Decision Log.' }),
      row('tk', 'tk5', { titel: 'Umzugsdienstleister beauftragen', projekt: 'pj3', verantw: 'Einkauf', faellig: '2027-01-31', status: O(TASKST, 'Blockiert') }),
      row('tk', 'tk6', { titel: 'Managementbewertung vorbereiten', projekt: 'pj4', verantw: 'J. Hoffmann', faellig: '2026-12-04', status: O(TASKST, 'Erledigt') }),
      row('tk', 'tk7', { titel: 'Wochenbericht an Geschäftsführung', verantw: 'ich', faellig: '2026-12-11', prio: O(PRIO_TK, 'Hoch'), status: O(TASKST, 'Offen'), top3: true }),
    ],
    [tableId('rd')]: [
      row('rd', 'rd1', { titel: 'Sicherheitslücken vor Go-live', typ: O(RAIDTYP, 'Risiko'), projekt: 'pj1', wsk: O(WSK, 'Mittel'), ausw: O(AUSW, 'Hoch'), status: O(RAIDST, 'In Bearbeitung'), verantw: 'A. Nguyen', review: '2026-12-15', massnahme: 'Penetrationstest vor Pilot, Budget beantragt.' }),
      row('rd', 'rd2', { titel: 'Verzögerung Mietvertrag', typ: O(RAIDTYP, 'Risiko'), projekt: 'pj3', wsk: O(WSK, 'Hoch'), ausw: O(AUSW, 'Hoch'), status: O(RAIDST, 'Offen'), verantw: 'S. Yilmaz', review: '2026-12-12' }),
      row('rd', 'rd3', { titel: 'Schlüsselpersonen im Datenteam knapp', typ: O(RAIDTYP, 'Risiko'), projekt: 'pj2', wsk: O(WSK, 'Mittel'), ausw: O(AUSW, 'Mittel'), status: O(RAIDST, 'Offen'), verantw: 'M. Becker', review: '2027-01-10' }),
      row('rd', 'rd4', { titel: 'CRM-Schnittstelle bleibt stabil', typ: O(RAIDTYP, 'Annahme'), projekt: 'pj1', status: O(RAIDST, 'Offen') }),
      row('rd', 'rd5', { titel: 'Lagerfläche reicht nicht', typ: O(RAIDTYP, 'Issue'), projekt: 'pj3', wsk: O(WSK, 'Hoch'), ausw: O(AUSW, 'Mittel'), status: O(RAIDST, 'In Bearbeitung'), verantw: 'S. Yilmaz', massnahme: 'Zwischenlager für 3 Monate anmieten.' }),
      row('rd', 'rd6', { titel: 'Portal braucht Kundendaten aus der Datenplattform', typ: O(RAIDTYP, 'Abhängigkeit'), projekt: 'pj1', status: O(RAIDST, 'Offen') }),
      row('rd', 'rd7', { titel: 'Auditor-Termin verschoben', typ: O(RAIDTYP, 'Risiko'), projekt: 'pj4', wsk: O(WSK, 'Niedrig'), ausw: O(AUSW, 'Mittel'), status: O(RAIDST, 'Geschlossen') }),
    ],
    [tableId('dc')]: [
      row('dc', 'dc1', { titel: 'Budgeterhöhung Penetrationstest', projekt: 'pj1', meeting: 'mt1', status: O(DECST, 'In Abstimmung'), verantw: 'Dr. Weber', faellig: '2027-01-15', kontext: 'Sicherheitsrisiko vor Go-live (RAID: Sicherheitslücken vor Go-live).', optionen: '1. Externer Test (30 T€)\n2. Nur interner Test\n3. Go-live verschieben', empfehlung: 'Option 1 – geringstes Restrisiko.' }),
      row('dc', 'dc2', { titel: 'Mietvertrag Altstandort verlängern', projekt: 'pj3', status: O(DECST, 'Offen'), verantw: 'K. Schulz', faellig: '2027-01-15' }),
      row('dc', 'dc3', { titel: 'Cloud-Anbieter Datenplattform', projekt: 'pj2', status: O(DECST, 'Entschieden'), verantw: 'Dr. Weber', faellig: '2026-11-20', datum: '2026-11-18', ergebnis: 'Anbieter mit Rechenzentrum in der EU gewählt.' }),
    ],
    [tableId('sh')]: [
      row('sh', 'sh1', { name: 'Dr. Weber', projekt: 'pj1', rolle: 'Sponsor', org: 'Geschäftsführung', einfluss: O(EINFL, 'Hoch'), interesse: O(INTER, 'Hoch'), haltung: O(HALTUNG, 'Unterstützend'), letzter: '2026-12-05', naechster: '2026-12-19' }),
      row('sh', 'sh2', { name: 'K. Schulz', projekt: 'pj3', rolle: 'Sponsor', org: 'Betrieb', einfluss: O(EINFL, 'Hoch'), interesse: O(INTER, 'Mittel'), haltung: O(HALTUNG, 'Neutral'), naechster: '2026-12-12' }),
      row('sh', 'sh3', { name: 'Betriebsrat', projekt: 'pj3', rolle: 'Mitbestimmung', einfluss: O(EINFL, 'Mittel'), interesse: O(INTER, 'Hoch'), haltung: O(HALTUNG, 'Kritisch'), komm: 'Monatlich informieren; Umzugspläne früh teilen.' }),
      row('sh', 'sh4', { name: 'Leitung Kundenservice', projekt: 'pj1', rolle: 'Fachbereich', einfluss: O(EINFL, 'Mittel'), interesse: O(INTER, 'Hoch'), haltung: O(HALTUNG, 'Unterstützend') }),
      row('sh', 'sh5', { name: 'Einkauf', projekt: 'pj3', rolle: 'Querschnitt', einfluss: O(EINFL, 'Niedrig'), interesse: O(INTER, 'Niedrig'), haltung: O(HALTUNG, 'Neutral') }),
    ],
    [tableId('at')]: [
      row('at', 'at1', { titel: 'Entscheidung Mietvertrag bis 15.01.', projekt: 'pj3', prio: O(PRIO_AT, 'Kritisch'), status: O(ATTST, 'Eskaliert'), entscheider: 'K. Schulz', faellig: '2027-01-15', entscheidung: 'dc2', naechster: 'Entscheidungsvorlage im SteerCo am 12.12. vorstellen.' }),
      row('at', 'at2', { titel: 'Budget Penetrationstest freigeben', projekt: 'pj1', prio: O(PRIO_AT, 'Hoch'), status: O(ATTST, 'In Klärung'), entscheider: 'Dr. Weber', faellig: '2027-01-15', entscheidung: 'dc1' }),
      row('at', 'at3', { titel: 'Zusätzliche Datenexperten', projekt: 'pj2', prio: O(PRIO_AT, 'Normal'), status: O(ATTST, 'Offen'), entscheider: 'Dr. Weber' }),
    ],
    [tableId('sr')]: [
      row('sr', 'sr1', { titel: 'Kundenportal – KW 48', projekt: 'pj1', woche: '2026-11-23', ampel: O(AMPEL_SR, 'Gelb'), erreicht: '- Login-Modul fertig\n- Lasttest bestanden', naechste: '- Penetrationstest beauftragen', probleme: '- Budget für Sicherheitstest fehlt' }),
      row('sr', 'sr2', { titel: 'Standort Nord – KW 48', projekt: 'pj3', woche: '2026-11-23', ampel: O(AMPEL_SR, 'Rot'), erreicht: '- Umzugsplanung Büro abgeschlossen', probleme: '- Mietvertrag ungeklärt\n- Lagerfläche zu klein' }),
      row('sr', 'sr3', { titel: 'Kundenportal – KW 47', projekt: 'pj1', woche: '2026-11-16', ampel: O(AMPEL_SR, 'Grün'), erreicht: '- Designfreigabe' }),
      row('sr', 'sr4', { titel: 'ISO 27001 – KW 48', projekt: 'pj4', woche: '2026-11-23', ampel: O(AMPEL_SR, 'Grün'), erreicht: '- Interne Audits abgeschlossen' }),
    ],
    [tableId('nt')]: [
      row('nt', 'nt1', { titel: 'Wochenrückblick KW 48', typ: O(NOTIZTYP, 'Wochenrückblick'), datum: '2026-11-27', inhalt: '## Was lief gut\n- ISO-Audit vorbereitet\n\n## Was nicht\n- Mietvertrag weiter offen → siehe [[Vorbereitung SteerCo Dezember]]\n\n## Fokus nächste Woche\n- [ ] Entscheidungsvorlage Mietvertrag\n- [ ] Budget Penetrationstest' }),
      row('nt', 'nt2', { titel: 'Vorbereitung SteerCo Dezember', typ: O(NOTIZTYP, 'Managementvorbereitung'), datum: '2026-12-08', projekt: 'pj1', inhalt: '**Kernbotschaft:** Portal liegt im Zeitplan, braucht aber 30 T€ für Sicherheit.\n\n- Ampel Gelb wegen Budget\n- Entscheidung erbeten bis 15.01.\n\nHintergrund: [[Wochenrückblick KW 48]]' }),
      row('nt', 'nt3', { titel: 'Tagesplanung 01.12.', typ: O(NOTIZTYP, 'Tagesplanung'), datum: '2026-12-01', inhalt: '1. Entscheidungsvorlage Mietvertrag\n2. Angebot Penetrationstest\n3. Wochenbericht' }),
      row('nt', 'nt4', { titel: 'ISO-Audit bestanden', typ: O(NOTIZTYP, 'Erfolg'), datum: '2026-12-09', projekt: 'pj4', inhalt: 'Ohne Abweichungen – Dank an das Team!' }),
    ],
  };
}

export function buildLeadershipTemplate(): AppTemplate {
  return {
    format: 'forge.template',
    formatVersion: 1,
    template: { name: 'Project Leadership OS', description: 'Portfolio- und Projektsteuerung mit Executive Cockpit, RAID, Decision Log, Stakeholder-Matrix, Management Attention, Wochenständen und persönlicher Planung.', createdAt: '2026-12-01T00:00:00.000Z' },
    definition: buildDefinition(),
    sampleData: sampleData() as AppTemplate['sampleData'],
  };
}

/** Für Tests: Optionen nach Bezeichnung. */
export const LEADERSHIP_OPTIONS = { AMPEL, PHASE, TASKST, RAIDTYP, RAIDST, PRIO };
export { tableId as leadershipTableId, fieldId as leadershipFieldId };
