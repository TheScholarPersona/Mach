/**
 * Quelle der Vorlage „Eventflow“ (EVENTFLOW-Experiment, ADR-0101): Ablaufsteuerung für eine Veranstaltung.
 *
 * Die Vorlage liegt als offene Datei unter schema/templates/eventflow.forgetemplate.json. test/eventflow-template.test.ts prüft,
 * dass die JSON-Datei exakt hieraus entsteht, und schreibt sie mit FORGE_WRITE_TEMPLATES=1 neu. IDs sind fest (Regel 5).
 *
 * Abbildung des Blueprints auf CUONG OS: Veranstaltung (Zeitzone, Fenster, Revision, Faktenstand), Programmpunkte (Aktivität und
 * Arbeitsauftrag in einem: veröffentlichter Beginn, Ist-Zeiten, Prognose, Basisplan), Ressourcen (Personen, Teams, Orte, Technik
 * mit Kapazität), Revisionen (freigegebene Pläne, unveränderlich) und Anweisungen (je Empfänger, Programmpunkt und Revision).
 * Der Fachteil (Leitstand) findet Tabellen und Felder über ihre Schlüssel.
 */
import type { AppDefinition, AppTemplate, FieldDef, Filter, RelationDef, TableDef, ViewDef } from '@forge/definition';

const id = (prefix: string, s: string) => {
  const body = `ef${s}`.toLowerCase().replace(/[^0-9a-z]/g, '');
  if (body.length > 26) throw new Error(`ID zu lang: ${s}`);
  return `${prefix}_${body.padEnd(10, '0')}`;
};

type Choice = { id: string; label: string; color?: string };
const choices = (code: string, items: [string, string, string?][]): Choice[] => items.map(([k, label, color]) => ({ id: id('opt', `${code}${k}`), label, ...(color ? { color } : {}) }));
const opt = (list: Choice[], label: string) => {
  const c = list.find((x) => x.label === label);
  if (!c) throw new Error(`Option ${label}`);
  return c.id;
};

/** Auftragszustände (Bezeichnungen sind die Schnittstelle zum Leitstand). */
export const EF_STATUS = choices('st', [['geplant', 'Geplant', 'slate'], ['aktiv', 'Aktiv', 'blue'], ['erledigt', 'Erledigt', 'green'], ['angehalten', 'Angehalten', 'amber'], ['abgesagt', 'Abgesagt', 'slate'], ['angefragt', 'Angefragt', 'violet']]);
const ART = choices('art', [['person', 'Person', 'blue'], ['team', 'Team', 'violet'], ['ort', 'Ort', 'teal'], ['technik', 'Technik', 'amber']]);
export const EF_ANW = choices('an', [['offen', 'Offen', 'amber'], ['bestaetigt', 'Bestätigt', 'green'], ['ueberholt', 'Überholt', 'slate']]);
export const EF_VS = choices('vs', [['offen', 'Offen', 'amber'], ['freigegeben', 'Freigegeben', 'green'], ['verworfen', 'Verworfen', 'slate'], ['ersetzt', 'Ersetzt', 'slate']]);

interface FieldIn {
  k: string;
  label: string;
  type: FieldDef['type'];
  required?: boolean;
  unique?: boolean;
  options?: Record<string, unknown>;
  validation?: FieldDef['validation'];
  default?: unknown;
  description?: string;
  ref?: { to: string; inverse: string; inverseKey: string; onDelete?: RelationDef['onDelete']; multiple?: boolean };
}
interface TableIn {
  code: string;
  key: string;
  name: string;
  description: string;
  fields: FieldIn[];
}

const sel = (list: Choice[]) => ({ options: { choices: list } });
const minutes = (label: string, description?: string, min = 0): Omit<FieldIn, 'k'> => ({ label, type: 'integer', validation: { min, max: 1440, message: `Bitte ${min} bis 1440 Minuten` }, ...(description ? { description } : {}) });

const TABLES: TableIn[] = [
  {
    code: 've', key: 'veranstaltung', name: 'Veranstaltung', description: 'Rahmen der Veranstaltung: Tag, Zeitzone, Ende, freigegebene Revision. Eine Veranstaltung je App.',
    fields: [
      { k: 'name', label: 'Name', type: 'text', required: true },
      { k: 'datum', label: 'Datum', type: 'date', required: true },
      { k: 'zeitzone', label: 'Zeitzone', type: 'text', required: true, default: 'Europe/Berlin', description: 'IANA-Zeitzone, z. B. Europe/Berlin. Alle Zeiten werden in UTC gespeichert und in dieser Zone angezeigt.' },
      { k: 'ende', label: 'Veranstaltungsende', type: 'time', required: true, description: 'Spätestes Ende des Programms (Ortszeit).' },
      { k: 'simuliert', label: 'Simulierte Uhr (Probelauf)', type: 'time', description: 'Leer = echte Uhrzeit. Gesetzt: Der Leitstand rechnet mit dieser Uhrzeit (Probelauf, Vorführung).' },
      { k: 'revision', label: 'Freigegebene Revision', type: 'integer', default: 0, description: 'Wird nur vom Leitstand bei einer Freigabe erhöht.' },
      { k: 'fakten', label: 'Faktenstand', type: 'integer', default: 0, description: 'Zählt jede planungsrelevante Meldung. Vorschläge auf älterem Stand sind veraltet.' },
      { k: 'live', label: 'Live', type: 'boolean', default: false, description: 'Ab „Live“ ist der Basisplan eingefroren.' },
      { k: 'notiz', label: 'Interne Notiz', type: 'long_text' },
    ],
  },
  {
    code: 'rs', key: 'ressourcen', name: 'Ressourcen', description: 'Personen, Teams, Orte und Technik. Personen haben Kapazität 1.',
    fields: [
      { k: 'name', label: 'Name', type: 'text', required: true, unique: true },
      { k: 'art', label: 'Art', type: 'single_select', ...sel(ART), default: opt(ART, 'Person') },
      { k: 'kapazitaet', label: 'Kapazität', type: 'integer', required: true, default: 1, validation: { min: 1, max: 1000, message: 'Mindestens 1' }, description: 'Wie viele Programmpunkte gleichzeitig möglich sind.' },
      { k: 'kontakt', label: 'Kontakt (intern)', type: 'text', description: 'Für Rückfragen bei fehlender Bestätigung. Für Beobachter verborgen.' },
    ],
  },
  {
    code: 'pp', key: 'programm', name: 'Programm', description: 'Programmpunkte mit veröffentlichtem Beginn, Ist-Zeiten und Prognose.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'beginn', label: 'Beginn', type: 'datetime', description: 'Veröffentlichter Beginn (aktuelle Anweisung). Ändert sich nur über eine Freigabe im Leitstand.' },
      { k: 'dauer', ...minutes('Dauer (Min.)', undefined, 1), required: true, default: 30 },
      { k: 'min_dauer', ...minutes('Mindestdauer (Min.)', 'Leer = darf nicht gekürzt werden. Kürzen braucht Zustimmung.', 1) },
      { k: 'fix', label: 'Fester Beginn', type: 'boolean', default: false, description: 'Der Beginn wird nie verschoben. Ist er nicht zu halten, zeigt der Leitstand einen Blocker.' },
      { k: 'optional', label: 'Darf entfallen', type: 'boolean', default: false },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(EF_STATUS), required: true, default: opt(EF_STATUS, 'Geplant') },
      { k: 'ressourcen', label: 'Ressourcen', type: 'reference', ref: { to: 'rs', inverse: 'Programmpunkte', inverseKey: 'programmpunkte', onDelete: 'set_null', multiple: true } },
      { k: 'vorgaenger', label: 'Nach', type: 'reference', description: 'Beginnt erst nach dem Ende dieser Programmpunkte.', ref: { to: 'pp', inverse: 'Davor nötig für', inverseKey: 'nachfolger', onDelete: 'set_null', multiple: true } },
      { k: 'vor', label: 'Vor', type: 'reference', description: 'Muss vor diesen Programmpunkten enden, z. B. eine zusätzliche Rede vor dem Spiel.', ref: { to: 'pp', inverse: 'Erst nach', inverseKey: 'erst_nach', onDelete: 'set_null', multiple: true } },
      { k: 'uebergang', ...minutes('Übergang (Min.)', 'Zeit zwischen dem Ende der Vorgänger und dem Beginn.') },
      { k: 'ort', label: 'Ort', type: 'text' },
      { k: 'ist_beginn', label: 'Ist-Beginn', type: 'datetime' },
      { k: 'ist_ende', label: 'Ist-Ende', type: 'datetime' },
      { k: 'prognose_ende', label: 'Prognose Ende', type: 'datetime' },
      { k: 'basis_beginn', label: 'Basisplan', type: 'datetime', description: 'Beginn laut Basisplan; ab „Live“ unveränderlich.' },
      { k: 'grund', label: 'Grund (Anhalten, Absage)', type: 'text' },
      { k: 'notiz', label: 'Interne Notiz', type: 'long_text' },
    ],
  },
  {
    code: 'rv', key: 'revisionen', name: 'Revisionen', description: 'Freigegebene Pläne – werden nur angehängt, nie geändert.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'nummer', label: 'Nummer', type: 'integer', required: true },
      { k: 'freigegeben', label: 'Freigegeben am', type: 'datetime' },
      { k: 'fakten', label: 'Faktenstand', type: 'integer' },
      { k: 'zusammenfassung', label: 'Zusammenfassung', type: 'long_text' },
    ],
  },
  {
    code: 'an', key: 'anweisungen', name: 'Anweisungen', description: 'Je Empfänger, Programmpunkt und Revision eine Anweisung mit alter und neuer Zeit; Bestätigung getrennt.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'ressource', label: 'Empfänger', type: 'reference', ref: { to: 'rs', inverse: 'Anweisungen', inverseKey: 'anweisungen', onDelete: 'set_null' } },
      { k: 'programmpunkt', label: 'Programmpunkt', type: 'reference', ref: { to: 'pp', inverse: 'Anweisungen', inverseKey: 'anweisungen', onDelete: 'set_null' } },
      { k: 'revision', label: 'Revision', type: 'integer', required: true },
      { k: 'alt', label: 'Bisher', type: 'datetime' },
      { k: 'neu', label: 'Neu', type: 'datetime' },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(EF_ANW), required: true, default: opt(EF_ANW, 'Offen') },
      { k: 'bestaetigt', label: 'Bestätigt am', type: 'datetime' },
    ],
  },
  {
    code: 'vs', key: 'vorschlaege', name: 'Vorschläge', description: 'Gespeicherte Planvorschläge zur Freigabe auf einem beliebigen Gerät. Der Plan steht als JSON im Feld „Plan“; der Leitstand prüft ihn bei der Freigabe erneut.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(EF_VS), required: true, default: opt(EF_VS, 'Offen') },
      { k: 'revision', label: 'Basis-Revision', type: 'integer', required: true },
      { k: 'fakten', label: 'Faktenstand', type: 'integer', required: true },
      { k: 'erstellt', label: 'Erstellt am', type: 'datetime' },
      { k: 'ablauf', label: 'Gültig bis', type: 'datetime', description: 'Danach nur noch neu berechnen.' },
      { k: 'zusammenfassung', label: 'Zusammenfassung', type: 'long_text' },
      { k: 'plan', label: 'Plan (JSON)', type: 'long_text', description: 'Vom Leitstand geschrieben; nicht von Hand ändern.' },
    ],
  },
  {
    code: 'wg', key: 'wege', name: 'Wege', description: 'Wegzeit zwischen zwei Orten (Feld „Ort“ im Programm), in beide Richtungen. Ohne Eintrag gilt: kein Weg möglich.',
    fields: [
      { k: 'von', label: 'Von', type: 'text', required: true },
      { k: 'nach', label: 'Nach', type: 'text', required: true },
      { k: 'minuten', label: 'Minuten', type: 'integer', required: true, validation: { min: 0, max: 600, message: 'Bitte 0 bis 600 Minuten' } },
    ],
  },
];

const tableId = (code: string) => id('tbl', code);
const fieldId = (code: string, k: string) => id('fld', `${code}${k}`);
const relId = (code: string, k: string) => id('rel', `${code}${k}`);

function buildDefinition(): AppDefinition {
  const tables: TableDef[] = TABLES.map((t) => ({ id: tableId(t.code), key: t.key, name: t.name, description: t.description, primaryFieldId: fieldId(t.code, t.fields[0]!.k), fields: [] }));
  const relations: RelationDef[] = [];
  const byCode = new Map(TABLES.map((t, i) => [t.code, tables[i]!] as const));
  const inverse: { table: TableDef; field: FieldDef }[] = [];
  for (const [i, t] of TABLES.entries()) {
    for (const f of t.fields) {
      const fd: FieldDef = { id: fieldId(t.code, f.k), key: f.k, label: f.label, type: f.type };
      if (f.description) fd.description = f.description;
      if (f.required) fd.required = true;
      if (f.unique) fd.unique = true;
      if (f.default !== undefined) fd.default = f.default as never;
      if (f.options) fd.options = { ...(f.options as object) } as never;
      if (f.validation) fd.validation = f.validation;
      if (f.ref) {
        const target = byCode.get(f.ref.to)!;
        const rid = relId(t.code, f.k);
        const inv = id('fld', `${f.ref.to}i${t.code}${f.k}`);
        fd.options = { relationId: rid, ...(f.ref.multiple ? { multiple: true } : {}) } as never;
        relations.push({ id: rid, kind: f.ref.multiple ? 'many_to_many' : 'many_to_one', from: { tableId: tables[i]!.id, fieldId: fd.id }, to: { tableId: target.id, inverseFieldId: inv }, onDelete: f.ref.onDelete ?? 'restrict' });
        inverse.push({ table: target, field: { id: inv, key: f.ref.inverseKey, label: f.ref.inverse, type: 'reference', description: `Rückwärtsseite von ${rid}. Wird nicht gespeichert, sondern abgefragt.`, options: { relationId: rid } as never } });
      }
      tables[i]!.fields.push(fd);
    }
  }
  for (const x of inverse) x.table.fields.push(x.field);
  const def: AppDefinition = {
    format: 'forge.app',
    formatVersion: 1,
    app: { id: 'app_efeventflow1', key: 'eventflow', name: 'Eventflow', description: 'Ablaufsteuerung für eine Veranstaltung: Verzug melden, Plan prüfen lassen, Änderung freigeben, Team informieren.', revision: 1 },
    tables,
    relations,
    // Kennzeichen für den Leitstand (ADR-0101)
    'x-cuong-eventflow': 1,
  };
  def.views = views();
  return def;
}

const F = fieldId;
const neq = (field: string, value: unknown): Filter => ({ op: 'neq', field, value });
const view = (code: string, k: string, name: string, type: ViewDef['type'], config: ViewDef['config']): ViewDef => ({ id: id('viw', `${code}${k}`), tableId: tableId(code), name, type, ...(config ? { config } : {}) });
const cols = (code: string, ...ks: string[]) => ks.map((k) => ({ fieldId: F(code, k) }));
const asc = (code: string, k: string) => [{ fieldId: F(code, k), dir: 'asc' as const }];
const desc = (code: string, k: string) => [{ fieldId: F(code, k), dir: 'desc' as const }];

function views(): ViewDef[] {
  return [
    view('pp', 'ablauf', 'Ablauf', 'table', { filter: neq(F('pp', 'status'), opt(EF_STATUS, 'Abgesagt')), columns: cols('pp', 'titel', 'beginn', 'dauer', 'fix', 'status', 'ressourcen', 'vorgaenger', 'ort'), sort: asc('pp', 'beginn') }),
    view('pp', 'status', 'Nach Status', 'kanban', { groupFieldId: F('pp', 'status'), columns: cols('pp', 'titel', 'beginn') }),
    view('pp', 'kalender', 'Kalender', 'calendar', { dateFieldId: F('pp', 'beginn') }),
    view('rs', 'alle', 'Alle Ressourcen', 'table', { columns: cols('rs', 'name', 'art', 'kapazitaet', 'kontakt') }),
    view('rv', 'alle', 'Verlauf', 'table', { columns: cols('rv', 'titel', 'nummer', 'freigegeben', 'fakten'), sort: desc('rv', 'nummer') }),
    view('an', 'status', 'Nach Status', 'kanban', { groupFieldId: F('an', 'status'), columns: cols('an', 'titel', 'ressource', 'neu') }),
    view('vs', 'alle', 'Alle Vorschläge', 'table', { columns: cols('vs', 'titel', 'status', 'revision', 'fakten', 'erstellt', 'ablauf'), sort: desc('vs', 'erstellt') }),
    view('wg', 'alle', 'Alle Wege', 'table', { columns: cols('wg', 'von', 'nach', 'minuten'), sort: asc('wg', 'von') }),
    view('an', 'alle', 'Alle Anweisungen', 'table', { columns: cols('an', 'titel', 'ressource', 'programmpunkt', 'revision', 'alt', 'neu', 'status', 'bestaetigt'), sort: desc('an', 'revision') }),
  ];
}

export function buildEventflowTemplate(): AppTemplate {
  return {
    format: 'forge.template',
    formatVersion: 1,
    template: { name: 'Eventflow (Experiment)', description: 'Ablaufsteuerung für Veranstaltungen mit Leitstand: Verzug melden, Planvorschlag prüfen und freigeben, Anweisungen bestätigen lassen.', createdAt: '2026-12-20T00:00:00.000Z' },
    definition: buildDefinition(),
  };
}
