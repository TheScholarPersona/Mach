/**
 * Seite als Markdown-Dokument (ADR-0063): eine Wiki-Seite ist ein Text mit YAML-Kopf für die Eigenschaften, der Überschrift
 * „# Titel“ und dem Inhalt. Hin und zurück – im Seiten-Editor und als Ordner mit .md-Dateien (z. B. Obsidian).
 * Rein, ohne Speicher. Werte wie in der Datenbrücke (ADR-0042): nach Feldschlüssel, Auswahl als Bezeichnung, Zahlen und Beträge als
 * exakter Text (nie Gleitkomma), Verknüpfungen mit dem Namen des Ziels. YAML nur in einer kleinen Teilmenge (ohne Abhängigkeit):
 * `schlüssel: wert`, Listen `[a, b]` oder Zeilen mit `- a`, Zeichenketten in "…" oder '…', Kommentare mit #.
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';
import type { FieldDef, TableDef } from '@forge/definition';
import { findBridgeField } from './html-bridge.ts';

/** Eintrags-ID im YAML-Kopf exportierter Dateien – ordnet beim Einlesen auch umbenannte Seiten richtig zu. */
export const DOCUMENT_ID_KEY = 'forge_id';
export const MAX_DOCUMENT_CHARS = 1_000_000;
const NOT_IN_DOCUMENT = new Set(['file', 'image', 'formula', 'rollup', 'autonumber', 'created_at', 'updated_at']);
const LIST_TYPES = new Set(['multi_select']);

export interface DocumentLayout {
  title: FieldDef;
  body: FieldDef;
  /** Eigenschaften im YAML-Kopf, in Reihenfolge der Tabelle. */
  props: FieldDef[];
}

const isMarkdown = (f: FieldDef) => f.type === 'long_text' && f.options?.format === 'markdown';

/**
 * Kann die Tabelle als Dokument bearbeitet werden? Ja, wenn das Hauptfeld ein Text ist und es ein Markdown-Feld gibt
 * (das erste ist der Inhalt). Eigenschaften sind alle übrigen schreibbaren Felder außer Dateien, Bildern und Berechnetem.
 */
export function documentLayout(t: TableDef, writable: (f: FieldDef) => boolean = () => true): DocumentLayout | null {
  const title = t.fields.find((f) => f.id === t.primaryFieldId && !f.archived);
  const body = t.fields.find((f) => !f.archived && isMarkdown(f));
  if (!title || title.type !== 'text' || !body) return null;
  const props = t.fields.filter((f) => !f.archived && f !== title && f !== body && !NOT_IN_DOCUMENT.has(f.type) && writable(f));
  return { title, body, props };
}

// ---------------- YAML-Teilmenge ----------------

const PLAIN = /^[^\s"'#[\]{},&*!|>%@`-][^\n]*$/;
const RESERVED = /^(true|false|yes|no|null|~|-?\d[\d.,_]*)$/i;

/** Zeichenkette für den YAML-Kopf; „sicher“ = ohne Anführungszeichen lesbar und eindeutig. */
function yamlString(s: string, inList = false): string {
  const plain = PLAIN.test(s) && !/\s$/.test(s) && !/:\s|:$|\s#/.test(s) && !RESERVED.test(s) && !(inList && /[,[\]]/.test(s));
  return plain ? s : JSON.stringify(s);
}

export function yamlValue(v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) return `[${v.map((x) => (typeof x === 'string' ? yamlString(x, true) : yamlValue(x))).join(', ')}]`;
  return yamlString(String(v));
}

/** Einzelwert lesen: "…" (JSON), '…' ('' = '), sonst Text bis zu einem Kommentar „ #“. */
function scalar(raw: string): string | null {
  const s = raw.trim();
  if (!s || s === '~' || s.toLowerCase() === 'null') return null;
  if (s.startsWith('"')) {
    try {
      const v: unknown = JSON.parse(s);
      if (typeof v === 'string') return v;
    } catch {
      /* unten als Fehler */
    }
    throw new Error(`Zeichenkette nicht abgeschlossen: ${s.slice(0, 40)}`);
  }
  if (s.startsWith("'")) {
    if (!s.endsWith("'") || s.length < 2) throw new Error(`Zeichenkette nicht abgeschlossen: ${s.slice(0, 40)}`);
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s.replace(/\s+#.*$/, '').trim();
}

/** Liste in Klammern: [a, "b, c", 'd'] */
function flowList(s: string): string[] {
  const inner = s.trim().slice(1, -1);
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (q) {
      cur += c;
      if (c === '\\' && q === '"') cur += inner[++i] ?? '';
      else if (c === q) q = null;
    } else if (c === '"' || c === "'") {
      q = c;
      cur += c;
    } else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  if (q) throw new Error('Zeichenkette in der Liste nicht abgeschlossen');
  if (cur.trim() || out.length) out.push(cur);
  return out.map(scalar).filter((x): x is string => x !== null);
}

export interface Frontmatter {
  /** Schlüssel → Text, Liste oder leer (in Reihenfolge der Datei). */
  entries: [string, string | string[] | null][];
  body: string;
}

/** YAML-Kopf abtrennen und lesen. Ohne Kopf: keine Einträge, ganzer Text ist Inhalt. */
export function parseFrontmatter(text: string): Result<Frontmatter> {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!/^---[ \t]*\n/.test(src)) return ok({ entries: [], body: src });
  const lines = src.split('\n');
  const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)[ \t]*$/.test(l));
  if (end < 0) return err(forgeError('document.frontmatter', 'Der YAML-Kopf ist nicht abgeschlossen – es fehlt die Zeile „---“'));
  const entries: Frontmatter['entries'] = [];
  try {
    for (let i = 1; i < end; i++) {
      const line = lines[i]!;
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const m = /^([^\s:#][^:]*?)\s*:(?:\s+(.*)|\s*)$/.exec(line);
      if (!m) throw new Error(`Zeile ${i + 1}: „${line.trim().slice(0, 40)}“ ist keine Angabe „schlüssel: wert“`);
      const key = m[1]!.trim();
      const raw = (m[2] ?? '').trim();
      const rest = raw.startsWith('#') ? '' : raw;
      if (rest.startsWith('[')) {
        if (!rest.replace(/\s+#.*$/, '').endsWith(']')) throw new Error(`Zeile ${i + 1}: Liste nicht abgeschlossen`);
        entries.push([key, flowList(rest.replace(/\s+#[^\]]*$/, ''))]);
      } else if (rest && rest !== '|' && rest !== '>') entries.push([key, scalar(rest)]);
      else {
        // Block: Liste mit „- “ (ohne Wert) oder eingerückter Text nach | bzw. >
        const block: string[] = [];
        const belongs = (l: string) => (rest ? /^\s+\S/.test(l) || !l.trim() : /^\s*-(\s|$)/.test(l));
        while (i + 1 < end && belongs(lines[i + 1]!)) block.push(lines[++i]!);
        if (rest) {
          const indent = Math.min(...block.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
          const text = block.map((l) => l.slice(Number.isFinite(indent) ? indent : 0));
          entries.push([key, rest === '|' ? text.join('\n').trimEnd() : text.join(' ').replace(/\s+/g, ' ').trim()]);
        } else {
          const items = block.map((l) => scalar(l.replace(/^\s*-\s?/, ''))).filter((x): x is string => x !== null && x !== '');
          entries.push([key, items.length ? items : null]);
        }
      }
    }
  } catch (e) {
    return err(forgeError('document.frontmatter', `YAML-Kopf: ${(e as Error).message}`));
  }
  return ok({ entries, body: lines.slice(end + 1).join('\n') });
}

// ---------------- Dokument schreiben und lesen ----------------

/**
 * Seite → Dokument. `values` nach Feldschlüssel wie in der Datenbrücke (Verknüpfungen bereits als Namen).
 * Alle Eigenschaften erscheinen im Kopf, auch leere – so sieht man, was sich setzen lässt.
 */
export function toDocument(layout: DocumentLayout, values: Readonly<Record<string, unknown>>, opts: { id?: string } = {}): string {
  const head = [...(opts.id ? [`${DOCUMENT_ID_KEY}: ${opts.id}`] : []), ...layout.props.map((f) => `${f.key}: ${yamlValue(values[f.key] ?? null)}`.trimEnd())];
  const title = String(values[layout.title.key] ?? '').replace(/\s*\n\s*/g, ' ').trim();
  const body = String(values[layout.body.key] ?? '').replace(/\r\n?/g, '\n').trim();
  const parts = [...(head.length ? ['---', ...head, '---', ''] : []), `# ${title}`, ''];
  if (body) parts.push(body, '');
  return parts.join('\n');
}

export interface ParsedDocument {
  /** Werte nach Feldschlüssel für alle Felder des Dokuments (fehlende Eigenschaften = leer). */
  values: Record<string, unknown>;
  id?: string;
  /** Schlüssel im Kopf ohne passendes Feld (z. B. „aliases“ aus Obsidian) – werden übergangen. */
  ignored: string[];
}

const TRUE = new Set(['true', 'ja', 'yes', 'wahr', '1', 'x']);
const FALSE = new Set(['false', 'nein', 'no', 'falsch', '0']);

/**
 * Dokument → Werte. Titel: Feld im Kopf, sonst erste Überschrift „# …“ (wird aus dem Inhalt entfernt), sonst `fallbackTitle`
 * (beim Einlesen der Dateiname). Werte prüft danach der Dienst wie bei jedem Command.
 */
export function parseDocument(layout: DocumentLayout, t: TableDef, text: string, opts: { fallbackTitle?: string } = {}): Result<ParsedDocument> {
  if (text.length > MAX_DOCUMENT_CHARS) return err(forgeError('document.too_large', `Das Dokument ist zu groß (höchstens ${MAX_DOCUMENT_CHARS.toLocaleString('de-DE')} Zeichen)`));
  const fm = parseFrontmatter(text);
  if (!fm.ok) return fm;
  const values: Record<string, unknown> = Object.fromEntries(layout.props.map((f) => [f.key, null]));
  const ignored: string[] = [];
  let id: string | undefined;
  let title: string | null = null;
  const seen = new Set<string>();
  for (const [key, v] of fm.value.entries) {
    if (key.toLowerCase() === DOCUMENT_ID_KEY) {
      if (typeof v === 'string' && v) id = v;
      continue;
    }
    const f = findBridgeField(t, key);
    const inDoc = f && (f === layout.title || f === layout.body || layout.props.includes(f));
    if (!f || !inDoc || f === layout.body) {
      ignored.push(key);
      continue;
    }
    if (seen.has(f.id)) return err(forgeError('document.duplicate', `„${key}“ steht doppelt im YAML-Kopf`));
    seen.add(f.id);
    if (f === layout.title) {
      title = Array.isArray(v) ? v.join(', ') : v;
      continue;
    }
    const multi = LIST_TYPES.has(f.type) || (f.type === 'reference' && f.options?.multiple === true);
    if (Array.isArray(v) && !multi) {
      if (v.length > 1) return err(forgeError('document.value', `„${f.label}“ erwartet einen einzelnen Wert, keine Liste`));
      values[f.key] = v[0] ?? null;
    } else if (f.type === 'boolean' && typeof v === 'string') {
      const b = v.trim().toLowerCase();
      if (!TRUE.has(b) && !FALSE.has(b)) return err(forgeError('document.value', `„${f.label}“: „${v.slice(0, 40)}“ ist weder true noch false`));
      values[f.key] = TRUE.has(b);
    } else values[f.key] = multi && typeof v === 'string' ? [v] : v;
  }
  let body = fm.value.body.replace(/^\s*\n/, '');
  const h1 = /^[ \t]*#[ \t]+(.+?)[ \t#]*(?:\n|$)/.exec(body.replace(/^\s+/, ''));
  if (h1 && (title === null || h1[1]!.trim() === title.trim())) {
    title = title ?? h1[1]!.trim();
    body = body.replace(/^\s+/, '').slice(h1[0].length);
  }
  title = (title ?? opts.fallbackTitle ?? '').trim();
  if (!title) return err(forgeError('document.title', 'Bitte eine Überschrift „# Titel“ in die erste Zeile schreiben'));
  values[layout.title.key] = title;
  const content = body.trim();
  values[layout.body.key] = content ? content : null;
  return ok({ values, ...(id ? { id } : {}), ignored });
}

/** Dateiname aus dem Titel: ohne Zeichen, die Dateisysteme ablehnen; eindeutig ohne Rücksicht auf Groß- und Kleinschreibung. */
export function documentFileName(title: string, used: Set<string>): string {
  // eslint-disable-next-line no-control-regex
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 120) || 'Seite';
  let name = base;
  for (let i = 2; used.has(`${name}.md`.toLocaleLowerCase('de-DE')); i++) name = `${base} (${i})`;
  used.add(`${name}.md`.toLocaleLowerCase('de-DE'));
  return `${name}.md`;
}

/** Titel aus einem Dateinamen (ohne Ordner und Endung). */
export function titleFromFileName(name: string): string {
  return (name.split('/').pop() ?? name).replace(/\.(md|markdown)$/i, '').trim();
}
