/**
 * Quelle der Vorlage „Life OS“ (ADR-0058) – Life-Design-Rahmen nach Designing Your Life (Burnett/Evans),
 * Ideal End State (Ali Abdaal) und Vision, Habits & Follow-through (Alex Heyne).
 *
 * Die Vorlage liegt als offene Datei unter schema/templates/lifeos.forgetemplate.json. test/lifeos-template.test.ts prüft,
 * dass die JSON-Datei exakt hieraus entsteht, und schreibt sie mit FORGE_WRITE_TEMPLATES=1 neu. IDs sind fest (Regel 5).
 *
 * Grundsätze der Modellierung: eine Quelle je Inhalt (Verweise statt Kopien, n:m für mehrere Lebensbereiche),
 * Zufriedenheit, Zielfortschritt und Gewohnheitstreue getrennt, Bewertungen, Visionen und Reviews bleiben als Verlauf erhalten.
 */
import type { AppDefinition, AppTemplate, AutomationDef, DashboardDef, FieldDef, Filter, FormDef, RelationDef, TableDef, ViewDef, WidgetDef } from '@forge/definition';
import { parseFormula } from '@forge/formula';

const id = (prefix: string, s: string) => {
  const body = `ls${s}`.toLowerCase().replace(/[^0-9a-z]/g, '');
  if (body.length > 26) throw new Error(`ID zu lang: ${s}`);
  return `${prefix}_${body.padEnd(10, '0')}`;
};

// ---------------- Auswahllisten ----------------
type Choice = { id: string; label: string; color?: string };
const choices = (code: string, items: [string, string, string?][]): Choice[] => items.map(([k, label, color]) => ({ id: id('opt', `${code}${k}`), label, ...(color ? { color } : {}) }));
const opt = (list: Choice[], label: string) => {
  const c = list.find((x) => x.label === label);
  if (!c) throw new Error(`Option ${label}`);
  return c.id;
};

/** Vier Säulen mit je drei Lebensbereichen (Abschnitt 1 des Rahmens). */
export const SAEULE = choices('saeule', [['health', 'Gesundheit', 'green'], ['work', 'Arbeit', 'blue'], ['play', 'Spiel', 'amber'], ['love', 'Liebe', 'red']]);
const HORIZONT = choices('horiz', [['ideal', 'Ideal End State', 'violet'], ['fuenf', 'Fünfjahresvision', 'blue'], ['jahr', 'Jahresvision', 'teal']]);
const VISTATUS = choices('vist', [['entwurf', 'Entwurf', 'slate'], ['aktiv', 'Aktiv', 'green'], ['abgel', 'Abgelöst', 'slate']]);
const SZENARIO = choices('szen', [['opt', 'Optimiertes Leben', 'blue'], ['alt', 'Alternatives Leben', 'violet'], ['fasz', 'Faszinierendes Leben', 'amber']]);
export const JOURNALTYP = choices('jtyp', [['good', 'Good Time', 'green'], ['idee', 'Idee', 'amber'], ['intuit', 'Intuition', 'violet'], ['refl', 'Reflexion', 'blue']]);
const EXTYP = choices('extyp', [['gespr', 'Prototyp-Gespräch', 'blue'], ['erfahr', 'Prototyp-Erfahrung', 'violet'], ['karriere', 'Karriere-Experiment', 'teal'], ['lebens', 'Lebensstil-Experiment', 'amber']]);
const EXSTATUS = choices('exst', [['geplant', 'Geplant', 'slate'], ['laeuft', 'Läuft', 'blue'], ['abgeschl', 'Abgeschlossen', 'green'], ['verworfen', 'Verworfen', 'slate']]);
const RISIKO = choices('risiko', [['gering', 'Gering', 'green'], ['mittel', 'Mittel', 'amber'], ['hoch', 'Hoch', 'red']]);
export const ZIELSTATUS = choices('zist', [['idee', 'Idee', 'slate'], ['aktiv', 'Aktiv', 'blue'], ['pausiert', 'Pausiert', 'amber'], ['erreicht', 'Erreicht', 'green'], ['aufgeg', 'Aufgegeben', 'slate']]);
const PRSTATUS = choices('prst', [['geplant', 'Geplant', 'slate'], ['aktiv', 'Aktiv', 'blue'], ['pausiert', 'Pausiert', 'amber'], ['abgeschl', 'Abgeschlossen', 'green'], ['abgebr', 'Abgebrochen', 'slate']]);
export const GWART = choices('gwart', [['prio', 'Unterstützend (Priorität)', 'violet'], ['pflege', 'Erhaltend', 'teal']]);
const HAEUFIG = choices('haeuf', [['tag', 'Täglich', 'blue'], ['woche', 'Wöchentlich', 'violet'], ['monat', 'Monatlich', 'teal']]);
export const REVIEWTYP = choices('rvtyp', [['tag', 'Täglich', 'slate'], ['woche', 'Wöchentlich', 'blue'], ['monat', 'Monatlich', 'violet'], ['quartal', 'Quartal', 'amber'], ['jahr', 'Jährlich', 'red']]);

// ---------------- Tabellen ----------------
interface FieldSpecIn {
  k: string;
  label: string;
  type: FieldDef['type'];
  required?: boolean;
  unique?: boolean;
  options?: Record<string, unknown>;
  validation?: FieldDef['validation'];
  default?: unknown;
  description?: string;
  formula?: string;
  /** Verknüpfung: Zieltabelle, Rückwärtsseite; `multiple` = n:m (ADR-0057). */
  ref?: { to: string; inverse: string; onDelete?: RelationDef['onDelete']; multiple?: boolean };
}
interface TableIn {
  code: string;
  key: string;
  name: string;
  description: string;
  fields: FieldSpecIn[];
}

const md = { options: { format: 'markdown' } };
const sel = (list: Choice[]) => ({ options: { choices: list } });
const score = (label: string, description?: string): Omit<FieldSpecIn, 'k'> => ({ label, type: 'integer', validation: { min: 0, max: 100, message: 'Bitte 0 bis 100' }, ...(description ? { description } : {}) });
const areas = (inverse: string): FieldSpecIn => ({ k: 'bereiche', label: 'Lebensbereiche', type: 'reference', ref: { to: 'lb', inverse, onDelete: 'set_null', multiple: true } });

const TABLES: TableIn[] = [
  {
    code: 'lb', key: 'lebensbereiche', name: 'Lebensbereiche', description: 'Die zwölf dauerhaften Bereiche des Lebens in vier Säulen.',
    fields: [
      { k: 'name', label: 'Name', type: 'text', required: true, unique: true },
      { k: 'saeule', label: 'Säule', type: 'single_select', ...sel(SAEULE), required: true },
      { k: 'reihenfolge', label: 'Reihenfolge', type: 'integer' },
      { k: 'beschr', label: 'Was gehört dazu?', type: 'long_text', ...md },
      { k: 'nbew', label: 'Bewertungen (Anzahl)', type: 'formula', formula: 'COUNT([Bewertungen].[Datum])', options: { resultType: 'integer' } },
    ],
  },
  {
    code: 'bw', key: 'bewertungen', name: 'Bewertungen', description: 'Zeitgestempelte Einschätzung eines Lebensbereichs – Verlauf bleibt erhalten.',
    fields: [
      { k: 'datum', label: 'Datum', type: 'date', required: true },
      { k: 'bereich', label: 'Lebensbereich', type: 'reference', required: true, ref: { to: 'lb', inverse: 'Bewertungen', onDelete: 'restrict' } },
      { k: 'score', ...score('Zufriedenheit (0–100)', 'Wie zufrieden bin ich heute mit diesem Bereich? Subjektiv, ehrlich, ohne Vergleich mit anderen.'), required: true },
      { k: 'zustand', label: 'Ist-Zustand', type: 'long_text', ...md },
      { k: 'plus10', label: 'Was würde 10 Punkte mehr bringen?', type: 'long_text' },
    ],
  },
  {
    code: 'vi', key: 'visionen', name: 'Visionen', description: 'Konkrete Beschreibung eines gewünschten Zustands – Ideal End State, fünf Jahre, ein Jahr.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'horizont', label: 'Horizont', type: 'single_select', ...sel(HORIZONT), required: true },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(VISTATUS), required: true, default: opt(VISTATUS, 'Aktiv'), description: 'Alte Fassungen auf „Abgelöst“ setzen statt sie zu überschreiben – so bleibt der Verlauf erhalten.' },
      { k: 'aussagen', label: 'Konkrete Aussagen', type: 'long_text', ...md, description: 'Ein Satz je Zeile, in der Gegenwart und überprüfbar: „Ich laufe dreimal pro Woche 10 km.“' },
      areas('Visionen'),
      { k: 'ober', label: 'Übergeordnete Vision', type: 'reference', ref: { to: 'vi', inverse: 'Untergeordnete Visionen', onDelete: 'set_null' }, description: 'Jahresvision → Fünfjahresvision → Ideal End State: hält die Horizonte im Einklang.' },
      { k: 'gueltig', label: 'Gültig ab', type: 'date' },
      { k: 'zieljahr', label: 'Zieljahr', type: 'integer' },
    ],
  },
  {
    code: 'od', key: 'odyssey_plaene', name: 'Odyssey-Pläne', description: 'Drei alternative Fünfjahres-Szenarien, bewertet nach Ressourcen, Gefallen, Zuversicht und Kohärenz.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'szenario', label: 'Szenario', type: 'single_select', ...sel(SZENARIO), required: true, description: 'Optimiert = der jetzige Weg weitergedacht; Alternativ = falls der jetzige Weg wegfiele; Faszinierend = wenn Geld und Ansehen keine Rolle spielten.' },
      { k: 'datum', label: 'Erstellt am', type: 'date' },
      { k: 'beschr', label: 'Die fünf Jahre', type: 'long_text', ...md },
      { k: 'fragen', label: 'Fragen, die dieser Plan aufwirft', type: 'long_text', ...md },
      { k: 'ressourcen', ...score('Ressourcen (0–100)', 'Habe ich Zeit, Geld, Wissen und Kontakte dafür?') },
      { k: 'gefallen', ...score('Gefallen (0–100)', 'Wie sehr mag ich diesen Plan?') },
      { k: 'zuversicht', ...score('Zuversicht (0–100)', 'Wie sicher bin ich, dass ich das schaffe?') },
      { k: 'kohaerenz', ...score('Kohärenz (0–100)', 'Passt der Plan zu meinen Werten und meinem Bild vom Leben?') },
      { k: 'gesamt', label: 'Gesamt (Ø)', type: 'formula', formula: 'IF(OR(ISBLANK([Ressourcen (0–100)]); ISBLANK([Gefallen (0–100)]); ISBLANK([Zuversicht (0–100)]); ISBLANK([Kohärenz (0–100)])); BLANK(); ROUND(([Ressourcen (0–100)] + [Gefallen (0–100)] + [Zuversicht (0–100)] + [Kohärenz (0–100)]) / 4; 0))', options: { resultType: 'integer' } },
      areas('Odyssey-Pläne'),
      { k: 'wirkung', label: 'Wirkung auf die Lebensbereiche', type: 'long_text', ...md },
    ],
  },
  {
    code: 'jo', key: 'journal', name: 'Journal', description: 'Good Times, Ideen, Intuitionen und Reflexionen an einem Ort.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'datum', label: 'Datum', type: 'date', required: true },
      { k: 'typ', label: 'Typ', type: 'single_select', ...sel(JOURNALTYP), required: true, default: opt(JOURNALTYP, 'Reflexion') },
      { k: 'inhalt', label: 'Inhalt', type: 'long_text', ...md },
      areas('Journal'),
      { k: 'aktivitaet', label: 'Aktivität', type: 'text' },
      { k: 'engagement', label: 'Engagement (0–10)', type: 'integer', validation: { min: 0, max: 10, message: 'Bitte 0 bis 10' } },
      { k: 'energie', label: 'Energie (−5 bis +5)', type: 'integer', validation: { min: -5, max: 5, message: 'Bitte −5 bis +5' }, description: 'Hat die Aktivität Energie gegeben (+) oder gekostet (−)?' },
      { k: 'flow', label: 'Flow', type: 'boolean', default: false },
      { k: 'a', label: 'A – Aktivitäten', type: 'long_text', description: 'Was habe ich genau getan? Strukturiert oder frei?' },
      { k: 'e', label: 'E – Umgebung', type: 'long_text', description: 'Wo war ich, wie war die Umgebung?' },
      { k: 'i', label: 'I – Interaktionen', type: 'long_text', description: 'Mit wem oder was habe ich interagiert – neu oder vertraut?' },
      { k: 'o', label: 'O – Objekte', type: 'long_text', description: 'Welche Dinge oder Geräte waren beteiligt?' },
      { k: 'u', label: 'U – Menschen', type: 'long_text', description: 'Wer war noch dabei und welche Rolle spielte das?' },
    ],
  },
  {
    code: 'ex', key: 'experimente', name: 'Experimente', description: 'Annahmen über mögliche Lebenswege klein und risikoarm testen.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'typ', label: 'Typ', type: 'single_select', ...sel(EXTYP), required: true },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(EXSTATUS), required: true, default: opt(EXSTATUS, 'Geplant') },
      { k: 'risiko', label: 'Risiko', type: 'single_select', ...sel(RISIKO), default: opt(RISIKO, 'Gering') },
      { k: 'annahme', label: 'Annahme (Hypothese)', type: 'long_text', ...md },
      { k: 'methode', label: 'Methode', type: 'long_text', ...md },
      { k: 'erwartet', label: 'Erwartetes Ergebnis', type: 'long_text', ...md },
      { k: 'tatsaechlich', label: 'Tatsächliches Ergebnis', type: 'long_text', ...md },
      { k: 'erkenntnis', label: 'Erkenntnisse', type: 'long_text', ...md },
      { k: 'naechste', label: 'Nächste Schritte', type: 'long_text', ...md },
      { k: 'start', label: 'Start', type: 'date' },
      { k: 'ende', label: 'Ende', type: 'date' },
      areas('Experimente'),
      { k: 'odyssey', label: 'Odyssey-Plan', type: 'reference', ref: { to: 'od', inverse: 'Experimente', onDelete: 'set_null' } },
    ],
  },
  {
    code: 'zi', key: 'ziele', name: 'Ziele', description: 'Messbare Ergebnisse aus einer Vision – höchstens drei aktive Jahres-Prioritäten.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'vision', label: 'Vision', type: 'reference', ref: { to: 'vi', inverse: 'Ziele', onDelete: 'set_null' } },
      areas('Ziele'),
      { k: 'kriterien', label: 'Erfolgskriterien', type: 'long_text', ...md, description: 'Woran erkenne ich, dass das Ziel erreicht ist? Messbar formulieren.' },
      { k: 'prio', label: 'Jahres-Priorität', type: 'boolean', default: false, description: 'Fokusregel: höchstens drei aktive Jahres-Prioritäten gleichzeitig.' },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(ZIELSTATUS), required: true, default: opt(ZIELSTATUS, 'Idee') },
      { k: 'jahr', label: 'Jahr', type: 'integer' },
      { k: 'start', label: 'Start', type: 'date' },
      { k: 'termin', label: 'Zieltermin', type: 'date' },
      { k: 'fortschritt', ...score('Fortschritt (%)', 'Zielfortschritt – getrennt von der Zufriedenheit im Lebensbereich.') },
      { k: 'ngw', label: 'Unterstützende Gewohnheiten', type: 'formula', formula: 'COUNT([Gewohnheiten].[Gewohnheit])', options: { resultType: 'integer' } },
      { k: 'zuviele', label: 'Fokus: mehr als 3 Gewohnheiten', type: 'formula', formula: 'AND([Jahres-Priorität]; [Unterstützende Gewohnheiten] > 3)', options: { resultType: 'boolean' }, description: 'Fokusregel: höchstens drei unterstützende Gewohnheiten je Jahres-Priorität.' },
      { k: 'offen', label: 'Offene Aufgaben', type: 'formula', formula: 'COUNTIF([Aufgaben].[Erledigt]; FALSE)', options: { resultType: 'integer' } },
    ],
  },
  {
    code: 'pr', key: 'projekte', name: 'Projekte', description: 'Zeitlich begrenzte Vorhaben für ein oder mehrere Ziele.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'ziele', label: 'Ziele', type: 'reference', ref: { to: 'zi', inverse: 'Projekte', onDelete: 'set_null', multiple: true } },
      { k: 'status', label: 'Status', type: 'single_select', ...sel(PRSTATUS), required: true, default: opt(PRSTATUS, 'Geplant') },
      { k: 'start', label: 'Start', type: 'date' },
      { k: 'ende', label: 'Ende', type: 'date' },
      { k: 'beschr', label: 'Beschreibung', type: 'long_text', ...md },
      { k: 'offen', label: 'Offene Aufgaben', type: 'formula', formula: 'COUNTIF([Aufgaben].[Erledigt]; FALSE)', options: { resultType: 'integer' } },
    ],
  },
  {
    code: 'au', key: 'aufgaben', name: 'Aufgaben', description: 'Einzelne Schritte für ein Projekt, ein Ziel oder einen Lebensbereich.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'heute', label: 'Heute wichtig', type: 'boolean', default: false },
      { k: 'faellig', label: 'Fällig am', type: 'date' },
      { k: 'erledigt', label: 'Erledigt', type: 'boolean', default: false },
      { k: 'erledigtam', label: 'Erledigt am', type: 'date' },
      { k: 'projekt', label: 'Projekt', type: 'reference', ref: { to: 'pr', inverse: 'Aufgaben', onDelete: 'set_null' } },
      { k: 'ziel', label: 'Ziel', type: 'reference', ref: { to: 'zi', inverse: 'Aufgaben', onDelete: 'set_null' } },
      { k: 'bereich', label: 'Lebensbereich', type: 'reference', ref: { to: 'lb', inverse: 'Aufgaben', onDelete: 'set_null' } },
      { k: 'notiz', label: 'Notiz', type: 'long_text', ...md },
      { k: 'ueberf', label: 'Überfällig', type: 'formula', formula: 'IF(OR(ISBLANK([Fällig am]); [Erledigt]); FALSE; [Fällig am] < TODAY())', options: { resultType: 'boolean' } },
    ],
  },
  {
    code: 'gw', key: 'gewohnheiten', name: 'Gewohnheiten', description: 'Wiederkehrendes Verhalten – unterstützend für eine Priorität oder erhaltend für einen Bereich.',
    fields: [
      { k: 'name', label: 'Gewohnheit', type: 'text', required: true },
      { k: 'art', label: 'Art', type: 'single_select', ...sel(GWART), required: true, default: opt(GWART, 'Erhaltend'), description: 'Unterstützende Gewohnheiten gehören zu einer Jahres-Priorität (höchstens drei je Ziel); erhaltende pflegen einen Bereich ohne strategische Priorität.' },
      { k: 'ziel', label: 'Ziel', type: 'reference', ref: { to: 'zi', inverse: 'Gewohnheiten', onDelete: 'set_null' } },
      { k: 'bereich', label: 'Lebensbereich', type: 'reference', ref: { to: 'lb', inverse: 'Gewohnheiten', onDelete: 'set_null' } },
      { k: 'haeufigkeit', label: 'Häufigkeit', type: 'single_select', ...sel(HAEUFIG), required: true, default: opt(HAEUFIG, 'Täglich') },
      { k: 'zielwert', label: 'Zielwert je Zeitraum', type: 'integer', validation: { min: 1, message: 'Mindestens 1' }, default: 1 },
      { k: 'ausloeser', label: 'Auslöser', type: 'text', description: 'Wenn-dann-Plan: „Nach dem Zähneputzen …“' },
      { k: 'aktiv', label: 'Aktiv', type: 'boolean', default: true },
      { k: 'nerl', label: 'Erledigt (gesamt)', type: 'formula', formula: 'COUNT([Abhakliste].[Datum])', options: { resultType: 'integer' } },
    ],
  },
  {
    code: 'ge', key: 'abhakliste', name: 'Abhakliste', description: 'Erledigungen der Gewohnheiten – der Verlauf, aus dem die Gewohnheitstreue entsteht.',
    fields: [
      { k: 'datum', label: 'Datum', type: 'date', required: true },
      { k: 'gewohnheit', label: 'Gewohnheit', type: 'reference', required: true, ref: { to: 'gw', inverse: 'Abhakliste', onDelete: 'cascade' } },
      { k: 'menge', label: 'Menge', type: 'integer', validation: { min: 1, message: 'Mindestens 1' }, default: 1 },
      { k: 'notiz', label: 'Notiz', type: 'text' },
    ],
  },
  {
    code: 'rv', key: 'reviews', name: 'Reviews', description: 'Regelmäßige Auswertung: Kennzahlen, Reflexion, Verantwortlichkeit und Kurskorrektur.',
    fields: [
      { k: 'titel', label: 'Titel', type: 'text', required: true },
      { k: 'typ', label: 'Rhythmus', type: 'single_select', ...sel(REVIEWTYP), required: true, default: opt(REVIEWTYP, 'Wöchentlich') },
      { k: 'datum', label: 'Datum', type: 'date', required: true },
      { k: 'von', label: 'Zeitraum von', type: 'date' },
      { k: 'bis', label: 'Zeitraum bis', type: 'date' },
      { k: 'kennzahlen', label: 'Kennzahlen und Scorecard', type: 'long_text', ...md },
      { k: 'reflexion', label: 'Reflexion', type: 'long_text', ...md, description: 'Was lief gut, was nicht? Welche Muster sehe ich?' },
      { k: 'verantw', label: 'Verantwortlichkeit', type: 'long_text', ...md, description: 'Was hatte ich mir vorgenommen – was habe ich gehalten?' },
      { k: 'anpassungen', label: 'Anpassungen', type: 'long_text', ...md, description: 'Was ändere ich an Visionen, Zielen, Projekten oder Gewohnheiten?' },
      { k: 'ziele', label: 'Betrachtete Ziele', type: 'reference', ref: { to: 'zi', inverse: 'Reviews', onDelete: 'set_null', multiple: true } },
      areas('Reviews'),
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
  const inverse: { table: TableDef; field: FieldDef }[] = [];
  for (const [i, t] of TABLES.entries()) {
    for (const f of t.fields) {
      const fd: FieldDef = { id: fieldId(t.code, f.k), key: invKey(f.k === 'name' || f.k === 'titel' ? f.k : f.label) || f.k, label: f.label, type: f.type };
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
        inverse.push({ table: target, field: { id: inv, key: invKey(f.ref.inverse), label: f.ref.inverse, type: 'reference', description: `Rückwärtsseite von ${rid}. Wird nicht gespeichert, sondern abgefragt.`, options: { relationId: rid } as never } });
      }
      tables[i]!.fields.push(fd);
    }
  }
  // Rückwärtsseiten hinter den eigenen Feldern (Reihenfolge in Formularen und Listen)
  for (const x of inverse) x.table.fields.push(x.field);
  const def: AppDefinition = {
    format: 'forge.app',
    formatVersion: 1,
    app: { id: 'app_lslifeos0001', key: 'life_os', name: 'Life OS', description: 'Persönliches Betriebssystem für ein erfülltes Leben: gestalten, erkunden, planen, handeln, reflektieren – in zwölf Lebensbereichen.', revision: 1 },
    tables,
    relations,
    // Kennzeichen für die Life-OS-Fachansicht (Schritt 2, ADR-0058)
    'x-cuong-lifeos': 1,
  };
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
  def.automations = automations();
  def.navigation = {
    items: [
      { id: id('nav', 'scorecard'), label: 'Scorecard', target: { type: 'dashboard', id: id('dsh', 'scorecard') } },
      { id: id('nav', 'heute'), label: 'Heute', target: { type: 'view', id: id('viw', 'auheute') } },
      { id: id('nav', 'prio'), label: 'Jahres-Prioritäten', target: { type: 'view', id: id('viw', 'ziprio') } },
      { id: id('nav', 'journal'), label: 'Journal', target: { type: 'view', id: id('viw', 'joalle') } },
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
const gte = (field: string, value: unknown): Filter => ({ op: 'gte', field, value });
const today = (days: number) => (days ? { rel: 'today', days } : { rel: 'today' });
const view = (code: string, k: string, name: string, type: ViewDef['type'], config: ViewDef['config']): ViewDef => ({ id: id('viw', `${code}${k}`), tableId: tableId(code), name, type, ...(config ? { config } : {}) });
const cols = (code: string, ...ks: string[]) => ks.map((k) => ({ fieldId: F(code, k) }));
const desc = (code: string, k: string) => [{ fieldId: F(code, k), dir: 'desc' as const }];
const asc = (code: string, k: string) => [{ fieldId: F(code, k), dir: 'asc' as const }];

function views(): ViewDef[] {
  return [
    view('lb', 'saeulen', 'Nach Säule', 'kanban', { groupFieldId: F('lb', 'saeule'), columns: cols('lb', 'name', 'nbew') }),
    view('lb', 'alle', 'Alle Lebensbereiche', 'table', { columns: cols('lb', 'name', 'saeule', 'nbew'), sort: asc('lb', 'reihenfolge') }),
    view('bw', 'verlauf', 'Verlauf', 'table', { columns: cols('bw', 'datum', 'bereich', 'score', 'plus10'), sort: desc('bw', 'datum') }),
    view('bw', 'monat', 'Letzte 30 Tage', 'table', { filter: gte(F('bw', 'datum'), today(-30)), columns: cols('bw', 'datum', 'bereich', 'score'), sort: desc('bw', 'datum') }),
    view('vi', 'horizont', 'Nach Horizont', 'kanban', { groupFieldId: F('vi', 'horizont'), filter: neq(F('vi', 'status'), O(VISTATUS, 'Abgelöst')), columns: cols('vi', 'titel', 'bereiche', 'zieljahr') }),
    view('vi', 'alle', 'Alle Visionen (mit Verlauf)', 'table', { columns: cols('vi', 'titel', 'horizont', 'status', 'bereiche', 'ober', 'gueltig'), sort: desc('vi', 'gueltig') }),
    view('od', 'szenarien', 'Szenarien', 'kanban', { groupFieldId: F('od', 'szenario'), columns: cols('od', 'titel', 'gesamt') }),
    view('od', 'vergleich', 'Vergleich', 'table', { columns: cols('od', 'titel', 'szenario', 'ressourcen', 'gefallen', 'zuversicht', 'kohaerenz', 'gesamt', 'datum'), sort: desc('od', 'datum') }),
    view('jo', 'alle', 'Journal', 'table', { columns: cols('jo', 'datum', 'titel', 'typ', 'bereiche'), sort: desc('jo', 'datum') }),
    view('jo', 'typ', 'Nach Typ', 'kanban', { groupFieldId: F('jo', 'typ'), columns: cols('jo', 'titel', 'datum') }),
    view('jo', 'good', 'Good Times', 'table', { filter: eq(F('jo', 'typ'), O(JOURNALTYP, 'Good Time')), columns: cols('jo', 'datum', 'titel', 'aktivitaet', 'engagement', 'energie', 'flow'), sort: desc('jo', 'datum') }),
    view('jo', 'kalender', 'Kalender', 'calendar', { dateFieldId: F('jo', 'datum') }),
    view('ex', 'board', 'Board', 'kanban', { groupFieldId: F('ex', 'status'), columns: cols('ex', 'titel', 'typ', 'risiko') }),
    view('ex', 'alle', 'Alle Experimente', 'table', { columns: cols('ex', 'titel', 'typ', 'status', 'risiko', 'start', 'ende', 'odyssey'), sort: desc('ex', 'start') }),
    view('ex', 'zeitleiste', 'Zeitleiste', 'timeline', { dateFieldId: F('ex', 'start'), endDateFieldId: F('ex', 'ende'), columns: cols('ex', 'titel', 'status') }),
    view('zi', 'prio', 'Jahres-Prioritäten', 'table', { filter: and(eq(F('zi', 'prio'), true), eq(F('zi', 'status'), O(ZIELSTATUS, 'Aktiv'))), columns: cols('zi', 'titel', 'vision', 'bereiche', 'fortschritt', 'ngw', 'zuviele', 'offen', 'termin') }),
    view('zi', 'board', 'Board', 'kanban', { groupFieldId: F('zi', 'status'), columns: cols('zi', 'titel', 'prio', 'fortschritt') }),
    view('zi', 'alle', 'Alle Ziele', 'table', { columns: cols('zi', 'titel', 'status', 'prio', 'jahr', 'vision', 'bereiche', 'fortschritt', 'termin'), sort: asc('zi', 'termin') }),
    view('pr', 'board', 'Board', 'kanban', { groupFieldId: F('pr', 'status'), columns: cols('pr', 'titel', 'ende', 'offen') }),
    view('pr', 'zeitleiste', 'Zeitleiste', 'timeline', { dateFieldId: F('pr', 'start'), endDateFieldId: F('pr', 'ende'), columns: cols('pr', 'titel', 'status') }),
    view('pr', 'alle', 'Alle Projekte', 'table', { columns: cols('pr', 'titel', 'status', 'ziele', 'start', 'ende', 'offen'), sort: asc('pr', 'ende') }),
    view('au', 'heute', 'Heute', 'cards', { filter: and(eq(F('au', 'heute'), true), eq(F('au', 'erledigt'), false)), columns: cols('au', 'titel', 'faellig', 'projekt', 'ziel') }),
    view('au', 'offen', 'Offen', 'table', { filter: eq(F('au', 'erledigt'), false), columns: cols('au', 'titel', 'heute', 'faellig', 'projekt', 'ziel', 'bereich', 'ueberf'), sort: asc('au', 'faellig') }),
    view('au', 'ueberf', 'Überfällig', 'table', { filter: and(lt(F('au', 'faellig'), today(0)), eq(F('au', 'erledigt'), false)), columns: cols('au', 'titel', 'faellig', 'projekt', 'ziel'), sort: asc('au', 'faellig') }),
    view('au', 'kalender', 'Kalender', 'calendar', { dateFieldId: F('au', 'faellig') }),
    view('gw', 'aktiv', 'Aktive Gewohnheiten', 'table', { filter: eq(F('gw', 'aktiv'), true), columns: cols('gw', 'name', 'art', 'ziel', 'bereich', 'haeufigkeit', 'zielwert', 'ausloeser', 'nerl') }),
    view('gw', 'art', 'Nach Art', 'kanban', { groupFieldId: F('gw', 'art'), columns: cols('gw', 'name', 'haeufigkeit', 'ziel') }),
    view('ge', 'verlauf', 'Verlauf', 'table', { columns: cols('ge', 'datum', 'gewohnheit', 'menge', 'notiz'), sort: desc('ge', 'datum') }),
    view('ge', 'kalender', 'Kalender', 'calendar', { dateFieldId: F('ge', 'datum') }),
    view('rv', 'alle', 'Alle Reviews', 'table', { columns: cols('rv', 'datum', 'titel', 'typ', 'ziele'), sort: desc('rv', 'datum') }),
    view('rv', 'typ', 'Nach Rhythmus', 'kanban', { groupFieldId: F('rv', 'typ'), columns: cols('rv', 'titel', 'datum') }),
    view('rv', 'kalender', 'Kalender', 'calendar', { dateFieldId: F('rv', 'datum') }),
  ];
}

const section = (code: string, k: string, title: string, columns: number, items: [string, number?][], visibleIf?: Filter) => ({ id: id('sec', `${code}${k}`), title, columns, ...(visibleIf ? { visibleIf } : {}), items: items.map(([f, span]) => ({ fieldId: F(code, f), ...(span && span > 1 ? { span } : {}) })) });
const form = (code: string, name: string, sections: ReturnType<typeof section>[]): FormDef => ({ id: id('frm', code), tableId: tableId(code), name, layout: { mode: 'sections', sections } });

function forms(): FormDef[] {
  const good = eq(F('jo', 'typ'), O(JOURNALTYP, 'Good Time'));
  return [
    form('jo', 'Journal-Eintrag', [
      section('jo', 'kopf', 'Eintrag', 2, [['titel', 2], ['datum'], ['typ'], ['bereiche', 2], ['inhalt', 2]]),
      section('jo', 'good', 'Good Time', 2, [['aktivitaet', 2], ['engagement'], ['energie'], ['flow']], good),
      section('jo', 'aeiou', 'AEIOU', 1, [['a'], ['e'], ['i'], ['o'], ['u']], good),
    ]),
    form('ex', 'Experiment', [
      section('ex', 'kopf', 'Experiment', 2, [['titel', 2], ['typ'], ['status'], ['risiko'], ['odyssey'], ['start'], ['ende'], ['bereiche', 2]]),
      section('ex', 'plan', 'Plan', 1, [['annahme'], ['methode'], ['erwartet']]),
      section('ex', 'ergebnis', 'Ergebnis', 1, [['tatsaechlich'], ['erkenntnis'], ['naechste']]),
    ]),
    form('od', 'Odyssey-Plan', [
      section('od', 'kopf', 'Szenario', 2, [['titel', 2], ['szenario'], ['datum'], ['beschr', 2], ['fragen', 2]]),
      section('od', 'bewert', 'Bewertung', 2, [['ressourcen'], ['gefallen'], ['zuversicht'], ['kohaerenz'], ['gesamt']]),
      section('od', 'wirkung', 'Wirkung', 1, [['bereiche'], ['wirkung']]),
    ]),
    form('zi', 'Ziel', [
      section('zi', 'kopf', 'Ziel', 2, [['titel', 2], ['vision'], ['status'], ['prio'], ['jahr'], ['bereiche', 2]]),
      section('zi', 'messung', 'Messung', 2, [['kriterien', 2], ['start'], ['termin'], ['fortschritt']]),
      section('zi', 'fokus', 'Fokus', 2, [['ngw'], ['zuviele'], ['offen']]),
    ]),
    form('rv', 'Review', [
      section('rv', 'kopf', 'Review', 2, [['titel', 2], ['typ'], ['datum'], ['von'], ['bis']]),
      section('rv', 'inhalt', 'Auswertung', 1, [['kennzahlen'], ['reflexion'], ['verantw'], ['anpassungen']]),
      section('rv', 'bezug', 'Bezug', 1, [['ziele'], ['bereiche']]),
    ]),
  ];
}

const W = (k: string, w: Omit<WidgetDef, 'id'>): WidgetDef => ({ id: id('wdg', k), ...w });

function dashboards(): DashboardDef[] {
  const bw = tableId('bw');
  const zi = tableId('zi');
  const au = tableId('au');
  const ge = tableId('ge');
  const jo = tableId('jo');
  const ex = tableId('ex');
  return [
    {
      id: id('dsh', 'scorecard'),
      name: 'Scorecard',
      description: 'Zufriedenheit, Fokus und Umsetzung auf einen Blick – getrennt gemessen.',
      widgets: [
        W('kpiprio', { type: 'kpi', title: 'Aktive Jahres-Prioritäten (höchstens 3)', source: { tableId: zi, filter: and(eq(F('zi', 'prio'), true), eq(F('zi', 'status'), O(ZIELSTATUS, 'Aktiv'))) }, measure: { fn: 'count' } }),
        W('kpiheute', { type: 'kpi', title: 'Heute wichtig', source: { tableId: au, filter: and(eq(F('au', 'heute'), true), eq(F('au', 'erledigt'), false)) }, measure: { fn: 'count' } }),
        W('kpiueberf', { type: 'kpi', title: 'Überfällige Aufgaben', source: { tableId: au, filter: and(lt(F('au', 'faellig'), today(0)), eq(F('au', 'erledigt'), false)) }, measure: { fn: 'count' } }),
        W('kpigewohn', { type: 'kpi', title: 'Gewohnheiten erledigt (7 Tage)', source: { tableId: ge, filter: gte(F('ge', 'datum'), today(-6)) }, measure: { fn: 'count' } }),
        W('zufrieden', { type: 'bar', title: 'Zufriedenheit je Lebensbereich (Ø Bewertungen der letzten 30 Tage)', width: 4, source: { tableId: bw, filter: gte(F('bw', 'datum'), today(-30)) }, measure: { fn: 'avg', fieldId: F('bw', 'score') }, groupBy: { fieldId: F('bw', 'bereich') }, sort: 'label' }),
        W('gewohnwoche', { type: 'bar', title: 'Gewohnheiten der letzten 7 Tage', width: 2, source: { tableId: ge, filter: gte(F('ge', 'datum'), today(-6)) }, measure: { fn: 'count' }, groupBy: { fieldId: F('ge', 'gewohnheit') } }),
        W('journaltyp', { type: 'donut', title: 'Journal der letzten 30 Tage', width: 2, source: { tableId: jo, filter: gte(F('jo', 'datum'), today(-30)) }, measure: { fn: 'count' }, groupBy: { fieldId: F('jo', 'typ') } }),
        W('zielstatus', { type: 'donut', title: 'Ziele nach Status', width: 2, source: { tableId: zi }, measure: { fn: 'count' }, groupBy: { fieldId: F('zi', 'status') } }),
        W('experimente', { type: 'bar', title: 'Experimente nach Status', width: 2, source: { tableId: ex }, measure: { fn: 'count' }, groupBy: { fieldId: F('ex', 'status') } }),
        W('zufriedenverlauf', { type: 'line', title: 'Zufriedenheit im Verlauf (Ø je Monat)', width: 4, source: { tableId: bw }, measure: { fn: 'avg', fieldId: F('bw', 'score') }, groupBy: { fieldId: F('bw', 'datum'), bucket: 'month' } }),
      ],
      filters: [{ id: id('flt', 'scorebereich'), kind: 'choice', label: 'Lebensbereich', tableId: bw, fieldId: F('bw', 'bereich') }],
    },
  ];
}

function automations(): AutomationDef[] {
  const au = tableId('au');
  return [
    {
      id: id('aut', 'erledigtam'),
      name: 'Erledigt-Datum setzen',
      tableId: au,
      trigger: { kind: 'record_updated', fields: [F('au', 'erledigt')] },
      condition: eq(F('au', 'erledigt'), true),
      actions: [{ kind: 'set_fields', values: [{ fieldId: F('au', 'erledigtam'), special: 'today' }, { fieldId: F('au', 'heute'), value: false }] }],
    },
    {
      id: id('aut', 'wiederoffen'),
      name: 'Wieder geöffnet: Erledigt-Datum leeren',
      tableId: au,
      trigger: { kind: 'record_updated', fields: [F('au', 'erledigt')] },
      condition: eq(F('au', 'erledigt'), false),
      actions: [{ kind: 'set_fields', values: [{ fieldId: F('au', 'erledigtam'), value: null }] }],
    },
  ];
}

// ---------------- Beispieldaten: die zwölf Lebensbereiche ----------------
type Row = { id: string; values: Record<string, unknown> };
const AREAS: [string, string, string][] = [
  ['Körperliche Gesundheit', 'Gesundheit', 'Bewegung, Ernährung, Schlaf, Vorsorge.'],
  ['Mentale Gesundheit', 'Gesundheit', 'Gedanken, Gefühle, Stress, innere Ruhe.'],
  ['Energie & Erholung', 'Gesundheit', 'Pausen, Rhythmus, Regeneration.'],
  ['Karriere & Business', 'Arbeit', 'Beruf, Unternehmen, Wirkung bei der Arbeit.'],
  ['Vermögen & Finanzen', 'Arbeit', 'Einkommen, Rücklagen, Vermögensaufbau.'],
  ['Sinn & Wachstum', 'Arbeit', 'Lernen, Werte, Beitrag zu etwas Größerem.'],
  ['Hobbys & Kreativität', 'Spiel', 'Was ich um seiner selbst willen tue.'],
  ['Reisen & Abenteuer', 'Spiel', 'Neues entdecken, Orte, Erlebnisse.'],
  ['Lebensstil & Zuhause', 'Spiel', 'Wohnen, Umgebung, Alltag, Dinge.'],
  ['Liebe & Partnerschaft', 'Liebe', 'Partnerschaft, Nähe, gemeinsame Zukunft.'],
  ['Familie', 'Liebe', 'Eltern, Kinder, Geschwister, Herkunft.'],
  ['Freunde & Gemeinschaft', 'Liebe', 'Freundschaften, Nachbarschaft, Zugehörigkeit.'],
];

function sampleData(): Record<string, Row[]> {
  return {
    [tableId('lb')]: AREAS.map(([name, saeule, beschr], i) => ({ id: `lb${i + 1}`, values: { [F('lb', 'name')]: name, [F('lb', 'saeule')]: O(SAEULE, saeule), [F('lb', 'reihenfolge')]: i + 1, [F('lb', 'beschr')]: beschr } })),
  };
}

export function buildLifeOsTemplate(): AppTemplate {
  return {
    format: 'forge.template',
    formatVersion: 1,
    template: { name: 'Life OS', description: 'Lebensgestaltung in zwölf Lebensbereichen: Bewertungen, Visionen, Odyssey-Pläne, Journal, Experimente, Ziele, Projekte, Aufgaben, Gewohnheiten und Reviews.', createdAt: '2026-12-07T00:00:00.000Z' },
    definition: buildDefinition(),
    sampleData: sampleData() as AppTemplate['sampleData'],
  };
}

export { tableId as lifeOsTableId, fieldId as lifeOsFieldId };
export const LIFEOS_AREAS = AREAS;
