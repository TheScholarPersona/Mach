/**
 * AI Handover (ADR-0062): ein Markdown-Dokument mit Auftrag, Kontext, Datenmodell, Regeln, Daten und Antwortformat,
 * das man kopiert und in ein Sprachmodell einfügt. Rein, ohne Speicher – die Einträge liefert der Dienst.
 * Rückweg (ADR-0069): Mit dem Abschnitt `changes` stehen IDs in den Daten und das JSON-Format für Änderungen im Dokument;
 * die Antwort liest `parseHandoverReply` und der Dienst legt daraus Vorschläge an, die der Mensch freigibt.
 */
import { triggerLabel, type AppDefinition, type FieldDef, type HandoverDef, type HandoverSection, type TableDef } from '@forge/definition';
import type { RecordData } from '@forge/data-engine';
import { cell, inline, tableMarkdown, type MarkdownLayout } from './markdown-export.ts';


export const HANDOVER_DEFAULT_LIMIT = 200;
export const HANDOVER_MAX_LIMIT = 2000;
/** Höchstzahl der Änderungen in einer Antwort (ADR-0069). */
export const HANDOVER_REPLY_MAX = 100;
export const HANDOVER_DEFAULT_TASK = 'Lies die folgenden Angaben zu {{tabelle}} aus meiner App „{{app}}“ sorgfältig. Fasse kurz zusammen, was dir auffällt, und beantworte dann meine Fragen. Erfinde keine Einträge oder Werte, die nicht in den Daten stehen.';

/** Ein Handover zum Erzeugen: eine gespeicherte Vorlage oder eine Ad-hoc-Angabe (ohne ID). */
export type HandoverSpec = Omit<HandoverDef, 'id'> & { id?: string };

export interface HandoverTableData {
  table: TableDef;
  /** Bereits gefiltert, sortiert und begrenzt. */
  records: RecordData[];
  /** Anzahl aller passenden Einträge (vor der Begrenzung). */
  total: number;
  viewName?: string;
}

export interface HandoverInput {
  def: AppDefinition;
  spec: HandoverSpec;
  data: HandoverTableData[];
  /** Anzeigenamen verknüpfter Einträge: Feld-ID → Eintrags-ID → Name. */
  labels: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Zeitpunkt (ISO); `{{datum}}` wird daraus als Datum gebildet. */
  now: string;
  locale?: string;
}

export interface HandoverResult {
  markdown: string;
  /** Grobe Schätzung (Zeichen ÷ 4) – Sprachmodelle zählen Token unterschiedlich. */
  tokens: number;
  chars: number;
  /** Je Tabelle: übergeben / insgesamt. */
  counts: { tableId: string; name: string; included: number; total: number }[];
  fileName: string;
}

const TYPE_LABELS: Record<string, string> = {
  text: 'Text', long_text: 'Langtext', email: 'E-Mail', phone: 'Telefon', url: 'Webadresse', integer: 'Ganzzahl', decimal: 'Dezimalzahl',
  currency: 'Währung', percent: 'Prozent', date: 'Datum', time: 'Uhrzeit', datetime: 'Datum und Uhrzeit', boolean: 'Ja/Nein',
  single_select: 'Einfachauswahl', multi_select: 'Mehrfachauswahl', reference: 'Verknüpfung', image: 'Bild', file: 'Datei',
  formula: 'Formel', rollup: 'Zusammenfassung', created_at: 'Erstellt am', updated_at: 'Geändert am',
};
export const fieldTypeLabel = (type: string): string => TYPE_LABELS[type] ?? type;

const sectionOn = (spec: HandoverSpec, s: HandoverSection) => (s === 'changes' ? spec.sections?.changes === true : spec.sections?.[s] !== false);

/** Tabellen eines Handovers: gewählte oder alle nicht archivierten der App. */
export function handoverTables(def: AppDefinition, spec: HandoverSpec): { table: TableDef; viewId?: string }[] {
  if (spec.tables?.length) return spec.tables.flatMap((r) => { const t = def.tables.find((x) => x.id === r.tableId && !x.archived); return t ? [{ table: t, ...(r.viewId ? { viewId: r.viewId } : {}) }] : []; });
  return def.tables.filter((t) => !t.archived).map((table) => ({ table }));
}

/** Sichtbare Felder einer Tabelle im Handover: nicht archiviert, nicht ausgeschlossen; das Primärfeld bleibt immer. */
export function handoverFields(t: TableDef, spec: HandoverSpec): FieldDef[] {
  const excluded = new Set(spec.excludeFieldIds ?? []);
  return t.fields.filter((f) => !f.archived && (f.id === t.primaryFieldId || !excluded.has(f.id)));
}

export function handoverLimit(spec: HandoverSpec): number {
  const n = spec.limit ?? HANDOVER_DEFAULT_LIMIT;
  return Number.isInteger(n) ? Math.min(Math.max(n, 0), HANDOVER_MAX_LIMIT) : HANDOVER_DEFAULT_LIMIT;
}

/** Platzhalter ersetzen: {{app}}, {{tabelle}}, {{datum}}, {{anzahl}}; unbekannte bleiben stehen. */
export function fillPlaceholders(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([a-zäöü]+)\s*\}\}/gi, (m, k: string) => values[k.toLowerCase()] ?? m);
}

function fieldDetails(def: AppDefinition, t: TableDef, f: FieldDef): string {
  const parts: string[] = [];
  if (f.id === t.primaryFieldId) parts.push('Name des Eintrags');
  if (f.unique) parts.push('eindeutig');
  const choices = (f.options?.choices ?? []).filter((c) => !c.archived).map((c) => c.label);
  if (choices.length) parts.push(`Werte: ${choices.slice(0, 40).join(', ')}${choices.length > 40 ? ' …' : ''}`);
  if (f.type === 'currency' && f.options?.currency) parts.push(String(f.options.currency));
  if (f.type === 'decimal' && f.options?.scale !== undefined) parts.push(`${f.options.scale} Nachkommastellen`);
  if (f.type === 'reference') {
    const rel = (def.relations ?? []).find((r) => r.from.tableId === t.id && r.from.fieldId === f.id);
    const target = rel && def.tables.find((x) => x.id === rel.to.tableId);
    if (rel && target) parts.push(`verweist auf „${target.name}“ (${rel.kind === 'many_to_many' ? 'mehrere' : 'einen'} Eintrag${rel.kind === 'many_to_many' ? 'e' : ''})`);
    const inv = (def.relations ?? []).find((r) => r.to.tableId === t.id && r.to.inverseFieldId === f.id);
    const src = inv && def.tables.find((x) => x.id === inv.from.tableId);
    if (src) parts.push(`Gegenseite von „${src.name}“`);
  }
  if (f.type === 'formula' && f.options?.expression?.source) parts.push(`= ${f.options.expression.source}`);
  const v = f.validation;
  if (v?.min !== undefined) parts.push(`mindestens ${v.min}`);
  if (v?.max !== undefined) parts.push(`höchstens ${v.max}`);
  if (v?.minLength !== undefined) parts.push(`mindestens ${v.minLength} Zeichen`);
  if (v?.maxLength !== undefined) parts.push(`höchstens ${v.maxLength} Zeichen`);
  if (v?.pattern) parts.push(`Muster ${v.pattern}`);
  if (f.description) parts.push(f.description);
  return parts.join('; ');
}

function modelSection(def: AppDefinition, tables: TableDef[], spec: HandoverSpec): string[] {
  const out = ['## Datenmodell', ''];
  for (const t of tables) {
    out.push(`### ${inline(t.name)}`, '');
    if (t.description) out.push(inline(t.description), '');
    out.push('| Feld | Typ | Pflicht | Hinweise |', '| --- | --- | --- | --- |');
    for (const f of handoverFields(t, spec)) out.push(`| ${cell(f.label)} | ${fieldTypeLabel(f.type)} | ${f.required ? 'ja' : ''} | ${cell(fieldDetails(def, t, f))} |`);
    out.push('');
  }
  return out;
}

function rulesSection(def: AppDefinition, tables: TableDef[]): string[] {
  const ids = new Set(tables.map((t) => t.id));
  const autos = (def.automations ?? []).filter((a) => ids.has(a.tableId));
  if (!autos.length) return [];
  const out = ['## Regeln', '', 'Diese Automationen laufen in der App:', ''];
  for (const a of autos) {
    const t = def.tables.find((x) => x.id === a.tableId);
    const actions = a.actions.map((x) => (x.kind === 'set_fields' ? `setzt ${x.values.length} Feld${x.values.length === 1 ? '' : 'er'}` : x.kind === 'create_record' ? `legt einen Eintrag in „${def.tables.find((y) => y.id === x.tableId)?.name ?? '?'}“ an` : 'sendet einen Webhook'));
    out.push(`- **${inline(a.name)}**${a.enabled === false ? ' (ausgeschaltet)' : ''}: ${inline(triggerLabel(a, t))}${a.condition ? ', mit Bedingung' : ''} → ${actions.join(', ')}${a.description ? ` – ${inline(a.description)}` : ''}`);
  }
  out.push('');
  return out;
}

/** Felder, die eine Änderung nicht setzen kann (berechnet oder vom System). */
const COMPUTED = new Set(['formula', 'rollup', 'created_at', 'updated_at', 'autonumber', 'file', 'image']);

function changesSection(tables: TableDef[], spec: HandoverSpec): string[] {
  const writable = tables.map((t) => `„${inline(t.name)}“ (${handoverFields(t, spec).filter((f) => !COMPUTED.has(f.type)).map((f) => inline(f.label)).join(', ')})`);
  return [
    '## Änderungen zurückgeben',
    '',
    'Wenn du Änderungen an den Daten vorschlägst, gib sie **zusätzlich** als JSON in einem Codeblock aus. CUONG OS liest den Block ein, zeigt jede Änderung zur Prüfung und führt sie erst nach Freigabe aus.',
    '',
    '```json',
    '{',
    '  "cuong": "aenderungen",',
    '  "aenderungen": [',
    '    { "aktion": "anlegen", "tabelle": "<Tabelle>", "werte": { "<Feld>": "<Wert>" }, "begruendung": "<warum>" },',
    '    { "aktion": "aendern", "tabelle": "<Tabelle>", "id": "<ID aus den Daten>", "werte": { "<Feld>": "<neuer Wert>" }, "begruendung": "<warum>" },',
    '    { "aktion": "loeschen", "tabelle": "<Tabelle>", "id": "<ID aus den Daten>", "begruendung": "<warum>" }',
    '  ]',
    '}',
    '```',
    '',
    '- Tabellen und Felder mit ihrem Namen wie oben; bei „aendern“ nur die Felder, die sich ändern. Die ID steht in den Daten – erfinde keine IDs.',
    '- Werte als Text wie in den Daten (z. B. „1.234,56“, „31.12.2026“) oder als JSON-Zahl, true/false; Auswahl mit ihrem Wert, Mehrfachauswahl als Liste, leeren mit null.',
    '- Verknüpfungen mit dem Namen oder der ID des Ziel-Eintrags.',
    `- Änderbar sind: ${writable.join('; ')}. Berechnete Felder, Dateien und Bilder nicht setzen.`,
    `- Höchstens ${HANDOVER_REPLY_MAX} Änderungen. Ohne Änderungen keinen Block ausgeben.`,
    '',
  ];
}

const slug = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'handover';

/** Markdown eines Handovers erzeugen. */
export function buildHandover(input: HandoverInput): HandoverResult {
  const { def, spec, data } = input;
  const tables = data.map((d) => d.table);
  const layout: MarkdownLayout = spec.layout ?? 'table';
  const date = input.now.slice(0, 10);
  const counts = data.map((d) => ({ tableId: d.table.id, name: d.table.name, included: d.records.length, total: d.total }));
  const tableNames = tables.length === 1 ? `„${tables[0]!.name}“` : tables.length ? `den Tabellen ${tables.map((t) => `„${t.name}“`).join(', ')}` : 'der App';
  const values = { app: def.app.name, tabelle: tableNames, datum: date, anzahl: String(counts.reduce((n, c) => n + c.included, 0)) };
  const title = spec.name?.trim() || `${def.app.name}${tables.length === 1 ? ` – ${tables[0]!.name}` : ''}`;

  const out: string[] = [`# AI Handover: ${inline(title)}`, '', `_Erstellt mit CUONG OS am ${date}. App „${inline(def.app.name)}“, Revision ${def.app.revision}._`, ''];
  out.push('## Auftrag', '', fillPlaceholders(spec.task?.trim() || HANDOVER_DEFAULT_TASK, values).trim(), '');

  if (sectionOn(spec, 'context')) {
    out.push('## Kontext', '', `- **App:** ${inline(def.app.name)}${def.app.description ? ` – ${inline(def.app.description)}` : ''}`);
    for (const d of data) {
      const n = d.records.length < d.total ? `${d.records.length} von ${d.total} Einträgen` : `${d.total} Eintr${d.total === 1 ? 'ag' : 'äge'}`;
      out.push(`- **Tabelle ${inline(d.table.name)}:** ${n}${d.viewName ? `, Ansicht „${inline(d.viewName)}“` : ''}${d.table.description ? ` – ${inline(d.table.description)}` : ''}`);
    }
    if (spec.description?.trim()) out.push('', inline(spec.description.trim()));
    out.push('');
  }
  if (sectionOn(spec, 'model') && tables.length) out.push(...modelSection(def, tables, spec));
  if (sectionOn(spec, 'rules')) out.push(...rulesSection(def, tables));
  if (sectionOn(spec, 'data') && data.length) {
    out.push('## Daten', '');
    const o = { layout, title, app: { key: def.app.key, name: def.app.name }, exportedAt: input.now, labels: input.labels, ...(input.locale ? { locale: input.locale } : {}), ...(sectionOn(spec, 'changes') ? { ids: true } : {}) };
    for (const d of data) {
      out.push(`### ${inline(d.table.name)}`, '');
      if (d.records.length < d.total) out.push(`_Gekürzt: ${d.records.length} von ${d.total} Einträgen._`, '');
      out.push(tableMarkdown({ table: d.table, records: d.records, fields: handoverFields(d.table, spec) }, o, 4));
    }
  }
  if (sectionOn(spec, 'changes') && tables.length) out.push(...changesSection(tables, spec));
  if (spec.answerFormat?.trim()) out.push('## Antwortformat', '', fillPlaceholders(spec.answerFormat.trim(), values), '');

  const markdown = `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
  return { markdown, chars: markdown.length, tokens: Math.ceil(markdown.length / 4), counts, fileName: `handover-${slug(title)}-${date}.md` };
}
