/**
 * Markdown-Export (Stufe E6, ADR-0044) – rein, ohne Speicher. Für Menschen und Notiz-Werkzeuge (z. B. Obsidian):
 * als Markdown-Tabelle (kompakt) oder als Abschnitt je Eintrag (ausführlich). Werte wie in der Oberfläche formatiert,
 * Verknüpfungen mit Namen, Markdown-Felder (Wiki) unverändert. Kein Rückweg: Markdown verliert Typen und Beträge.
 */
import { fieldType, formulaResultSpec, type FieldSpec } from '@forge/field-types';
import type { FieldDef, TableDef } from '@forge/definition';
import type { RecordData } from '@forge/data-engine';

export type MarkdownLayout = 'table' | 'sections';

export interface MarkdownTable {
  table: TableDef;
  records: RecordData[];
  /** Spalten bzw. Felder in Reihenfolge (Standard: alle nicht archivierten). */
  fields?: FieldDef[];
}

export interface MarkdownOptions {
  layout: MarkdownLayout;
  /** YAML-Kopf (Obsidian u. a.). */
  frontmatter?: boolean;
  title: string;
  app: { key: string; name: string };
  exportedAt: string;
  /** Anzeigenamen verknüpfter Einträge: Feld-ID → Eintrags-ID → Name. */
  labels: Readonly<Record<string, Readonly<Record<string, string>>>>;
  locale?: string;
  /** ID je Eintrag mit ausgeben (AI Handover mit Rückweg, ADR-0069). */
  ids?: boolean;
}

const isMarkdownField = (f: FieldDef) => f.type === 'long_text' && (f.options as { format?: string } | undefined)?.format === 'markdown';

/** Anzeigetext eines Werts (wie in der Liste). */
export function displayValue(f: FieldDef, r: RecordData, labels: MarkdownOptions['labels'], locale = 'de-DE'): string {
  const v = r.values[f.id] ?? null;
  if (r.formulaErrors?.[f.id]) return r.formulaErrors[f.id]!.code;
  if (v === null) return '';
  if (f.type === 'reference') return (Array.isArray(v) ? v : [v]).map((id) => labels[f.id]?.[String(id)] ?? String(id)).join(', ');
  if (f.type === 'boolean') return v ? 'Ja' : 'Nein';
  if (f.type === 'formula') {
    const rs = formulaResultSpec(f as unknown as FieldSpec);
    if (rs.type === 'boolean') return v ? 'Ja' : 'Nein';
    return fieldType(rs.type).format(v, rs, { locale });
  }
  return fieldType(f.type).format(v, f as unknown as FieldSpec, { locale });
}

/** Text für eine Tabellenzelle: einzeilig, „|“ maskiert. */
export function cell(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n+/g, ' ').trim();
}

/** Text für Fließtext/Listen: Markdown-Zeichen am Zeilenanfang und Formatierung maskieren. */
export function inline(text: string): string {
  return text.replace(/([\\`*_[\]<>#|])/g, '\\$1').replace(/\r?\n+/g, ' ').trim();
}

const yaml = (s: string) => JSON.stringify(s); // JSON-Zeichenkette ist gültiges YAML

function tableBlock(t: MarkdownTable, o: MarkdownOptions): string {
  const fields = t.fields ?? t.table.fields.filter((f) => !f.archived);
  if (!t.records.length) return '_Keine Einträge._\n';
  const head = `| ${[...(o.ids ? ['ID'] : []), ...fields.map((f) => cell(f.label))].join(' | ')} |`;
  const sep = `| ${[...(o.ids ? ['---'] : []), ...fields.map((f) => (['integer', 'decimal', 'currency', 'percent'].includes(f.type) ? '---:' : '---'))].join(' | ')} |`;
  const rows = t.records.map((r) => `| ${[...(o.ids ? [r.id] : []), ...fields.map((f) => cell(displayValue(f, r, o.labels, o.locale)))].join(' | ')} |`);
  return `${[head, sep, ...rows].join('\n')}\n`;
}

function sectionsBlock(t: MarkdownTable, o: MarkdownOptions, level: number): string {
  const fields = (t.fields ?? t.table.fields.filter((f) => !f.archived)).filter((f) => f.id !== t.table.primaryFieldId);
  const primary = t.table.fields.find((f) => f.id === t.table.primaryFieldId);
  const h = '#'.repeat(Math.min(level, 6));
  const out: string[] = [];
  for (const r of t.records) {
    out.push(`${h} ${inline(primary ? displayValue(primary, r, o.labels, o.locale) || '(ohne Namen)' : r.id)}`, '');
    const list = fields.filter((f) => !isMarkdownField(f)).map((f) => [f, displayValue(f, r, o.labels, o.locale)] as const).filter(([, v]) => v !== '');
    if (o.ids) out.push(`- **ID:** ${r.id}`);
    for (const [f, v] of list) out.push(`- **${inline(f.label)}:** ${inline(v)}`);
    if (list.length || o.ids) out.push('');
    for (const f of fields.filter(isMarkdownField)) {
      const md = r.values[f.id];
      if (typeof md !== 'string' || !md.trim()) continue;
      // Wiki-Inhalt unverändert (inkl. [[Verweise]]); Überschriften darin eine Ebene tiefer als der Eintrag
      out.push(`${'#'.repeat(Math.min(level + 1, 6))} ${inline(f.label)}`, '', md.replace(/^(#{1,5})(\s)/gm, (_a, hs: string, sp: string) => `${'#'.repeat(Math.min(hs.length + level + 1, 6))}${sp}`).trim(), '');
    }
  }
  return `${out.join('\n').trimEnd()}\n`;
}

/** Inhalt einer Tabelle ohne Überschrift (Markdown-Tabelle oder Abschnitte ab Überschriftenebene `level`). */
export function tableMarkdown(t: MarkdownTable, o: MarkdownOptions, level = 2): string {
  return o.layout === 'table' ? tableBlock(t, o) : sectionsBlock(t, o, level);
}

/** Markdown-Dokument für eine oder mehrere Tabellen. */
export function toMarkdown(tables: MarkdownTable[], o: MarkdownOptions): string {
  const parts: string[] = [];
  if (o.frontmatter) {
    parts.push(['---', `title: ${yaml(o.title)}`, `forge_app: ${yaml(o.app.key)}`, ...(tables.length === 1 ? [`forge_table: ${yaml(tables[0]!.table.key)}`] : []), `exported: ${yaml(o.exportedAt)}`, 'tags: [forge]', '---', ''].join('\n'));
  }
  parts.push(`# ${inline(o.title)}`, '');
  const multi = tables.length > 1;
  for (const t of tables) {
    if (multi) parts.push(`## ${inline(t.table.name)}`, '');
    parts.push(o.layout === 'table' ? tableBlock(t, o) : sectionsBlock(t, o, multi ? 3 : 2));
  }
  return `${parts.join('\n').trimEnd()}\n`;
}
