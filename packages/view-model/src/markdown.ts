/**
 * Markdown-Teilmenge und Wiki-Verweise (Stufe G1, ADR-0030).
 *
 * Rein und ohne DOM: Text → Syntaxbaum. Die Oberfläche baut daraus DOM-Knoten (nie innerHTML, Regel 4).
 * HTML im Text bleibt Text. Links nur mit http(s) und mailto. Der Parser wirft nie und ist in Länge und
 * Verschachtelung begrenzt (property-getestet).
 *
 * Unterstützt [FEST]: Überschriften (#), Absätze mit Zeilenumbruch, Listen (-, *, +, 1.) mit Einrückung,
 * Aufgaben (- [ ] / - [x]), Zitate (>), Codeblöcke (```), Trennlinie (---), **fett**, *kursiv*, ~~durchgestrichen~~,
 * `Code`, [Text](https://…), nackte https://-Adressen, Wiki-Verweise [[Seite]] und [[Seite|Text]], Escapes mit \.
 * Eingebettete Dateien (ADR-0070): ![[bild.png]], ![[bild.png|300]] (Breite), ![[bild.png|Text]] und ![Text](ordner/bild.png) mit
 * relativem Pfad – angezeigt wird die gleichnamige Datei des Eintrags. ![Text](https://…) bleibt ein Link (keine fremden Ressourcen).
 * Zitate (ADR-0073): [@schluessel], [@schluessel, S. 12] und [@a; @b] im Stil von Pandoc – aufgelöst gegen die Quellen der Literatur-Apps.
 * Nicht unterstützt [OFFEN]: Tabellen, HTML, Fußnoten.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'strong' | 'em' | 'del'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'wiki'; target: string; label: string }
  /** Eingebettete Datei (ADR-0070): `target` ist der Dateiname oder relative Pfad, `width` in Pixeln (Obsidian ![[x|300]]). */
  | { t: 'embed'; target: string; label: string; width?: number }
  /** Zitat (ADR-0073): Zitierschlüssel mit optionaler Fundstelle; `raw` = geschriebener Text. */
  | { t: 'cite'; items: CiteItem[]; raw: string }
  | { t: 'br' };

export interface CiteItem {
  key: string;
  locator: string;
}

export interface ListItem {
  /** null = normaler Punkt, sonst Aufgabe (erledigt ja/nein). */
  task: boolean | null;
  content: Inline[];
  children: Block[];
}

export type Block =
  | { t: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; c: Inline[] }
  | { t: 'para'; c: Inline[] }
  | { t: 'list'; ordered: boolean; start: number; items: ListItem[] }
  | { t: 'quote'; c: Block[] }
  | { t: 'code'; lang: string; v: string }
  | { t: 'hr' };

/** Obergrenzen gegen Missbrauch (sehr lange oder tief verschachtelte Texte). */
export const MARKDOWN_MAX_LENGTH = 1_000_000;
const MAX_DEPTH = 8;

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)\s*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?(.*)$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const TASK = /^\[([ xX])\][ \t]+(.*)$/;
const WIKI_TARGET = /^[^[\]|\n]+$/;
const CITE_ONE = '\\s*@[\\p{L}\\p{N}_][\\p{L}\\p{N}_:.#$%&+?<>~/-]{0,99}\\s*(?:,[^;\\[\\]\\n]{0,100})?';
const CITE = new RegExp(`^\\[(${CITE_ONE}(?:;${CITE_ONE}){0,19})\\]`, 'u');

const indentOf = (s: string) => s.replace(/\t/g, '    ').length;

export function parseMarkdown(text: string): Block[] {
  const src = (text.length > MARKDOWN_MAX_LENGTH ? text.slice(0, MARKDOWN_MAX_LENGTH) : text).replace(/\r\n?/g, '\n');
  return parseBlocks(src.split('\n'), 0);
}

function startsBlock(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || HR.test(line) || QUOTE.test(line) || ITEM.test(line);
}

function parseBlocks(lines: string[], depth: number): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (depth >= MAX_DEPTH) {
      out.push({ t: 'para', c: [{ t: 'text', v: lines.slice(i).join('\n') }] });
      break;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1]!;
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i]!.trim().startsWith(mark[0]!.repeat(mark.length)) && /^ {0,3}[`~]+\s*$/.test(lines[i]!))) body.push(lines[i++]!);
      i++; // schließender Zaun (oder Textende)
      out.push({ t: 'code', lang: fence[2] ?? '', v: body.join('\n') });
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      out.push({ t: 'heading', level: h[1]!.length as 1, c: parseInline(h[2] ?? '', depth) });
      i++;
      continue;
    }
    if (HR.test(line)) {
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && lines[i]!.trim()) {
        const q = QUOTE.exec(lines[i]!);
        if (!q && startsBlock(lines[i]!)) break;
        inner.push(q ? q[1]! : lines[i]!);
        i++;
      }
      out.push({ t: 'quote', c: parseBlocks(inner, depth + 1) });
      continue;
    }
    if (ITEM.test(line)) {
      const r = parseList(lines, i, depth);
      out.push(r.block);
      i = r.next;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && (para.length === 0 || !startsBlock(lines[i]!))) para.push(lines[i++]!.trim());
    out.push({ t: 'para', c: parseInline(para.join('\n'), depth) });
  }
  return out;
}

/** Liste ab Zeile `start`: Punkte gleicher Einrückung; tiefer eingerückte Zeilen gehören zum vorigen Punkt. */
function parseList(lines: string[], start: number, depth: number): { block: Block; next: number } {
  const first = ITEM.exec(lines[start]!)!;
  const base = indentOf(first[1]!);
  const ordered = /\d/.test(first[2]!);
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]!);
    if (!m || indentOf(m[1]!) !== base || /\d/.test(m[2]!) !== ordered) break;
    const body: string[] = [];
    i++;
    // Fortsetzung: eingerückte Zeilen (auch Unterlisten) und nicht eingerückte Folgezeilen ohne eigenen Block
    while (i < lines.length && lines[i]!.trim()) {
      const l = lines[i]!;
      const sub = ITEM.exec(l);
      if (sub && indentOf(sub[1]!) <= base) break;
      if (!sub && indentOf(/^[ \t]*/.exec(l)![0]) <= base && startsBlock(l)) break;
      body.push(l);
      i++;
    }
    let first2 = m[3]!;
    let task: boolean | null = null;
    const t = TASK.exec(first2);
    if (t) {
      task = t[1] !== ' ';
      first2 = t[2]!;
    }
    // Erste Zeilen bis zur ersten Unterliste sind Text des Punkts, der Rest sind Kindblöcke
    const textLines = [first2];
    let k = 0;
    while (k < body.length && !ITEM.test(body[k]!)) textLines.push(body[k++]!.trim());
    const rest = body.slice(k);
    const minIndent = rest.length ? Math.min(...rest.filter((l) => l.trim()).map((l) => indentOf(/^[ \t]*/.exec(l)![0]))) : 0;
    const children = rest.length ? parseBlocks(rest.map((l) => l.replace(/\t/g, '    ').slice(minIndent)), depth + 1) : [];
    items.push({ task, content: parseInline(textLines.join('\n'), depth), children });
  }
  return { block: { t: 'list', ordered, start: ordered ? Math.min(Number.parseInt(first[2]!, 10), 999_999_999) : 1, items }, next: i };
}

/** Sichere Link-Ziele: nur http(s) und mailto (kein javascript:, data: …). */
export function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^https?:\/\/[^\s]+$/i.test(h) || /^mailto:[^\s@]+@[^\s@]+$/i.test(h)) return h;
  return null;
}

const PUNCT = /[!-/:-@[-`{-~]/;
const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

export function parseInline(s: string, depth = 0): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  const push = (n: Inline) => {
    flush();
    out.push(n);
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === '\\' && i + 1 < s.length && PUNCT.test(s[i + 1]!)) {
      buf += s[i + 1];
      i += 2;
      continue;
    }
    if (c === '\n') {
      push({ t: 'br' });
      i++;
      continue;
    }
    if (c === '`') {
      const run = /^`+/.exec(s.slice(i))![0];
      const end = s.indexOf(run, i + run.length);
      if (end > i) {
        push({ t: 'code', v: s.slice(i + run.length, end).replace(/\n/g, ' ') });
        i = end + run.length;
        continue;
      }
      buf += run;
      i += run.length;
      continue;
    }
    if (c === '!' && s[i + 1] === '[' && s[i + 2] === '[') {
      const end = s.indexOf(']]', i + 3);
      if (end > i + 3) {
        const inner = s.slice(i + 3, end);
        const bar = inner.indexOf('|');
        const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
        const alias = bar >= 0 ? inner.slice(bar + 1).trim() : '';
        if (target.length <= 300 && WIKI_TARGET.test(target) && !/[[\]|\n]/.test(alias)) {
          const size = /^(\d{1,4})(?:x\d{1,4})?$/.exec(alias);
          push(size ? { t: 'embed', target, label: target, width: Number(size[1]) } : { t: 'embed', target, label: alias || target });
          i = end + 2;
          continue;
        }
      }
    }
    if (c === '!' && s[i + 1] === '[') {
      const m = /^!\[([^[\]\n]*)\]\(([^()\s]+)\)/.exec(s.slice(i));
      // Nur relative Pfade einbetten; Adressen mit Schema (https:, data: …) nie laden
      if (m && !/^[a-z][a-z0-9+.-]*:/i.test(m[2]!) && !m[2]!.startsWith('/') && m[2]!.length <= 300) {
        let target = m[2]!;
        try {
          target = decodeURIComponent(target);
        } catch {
          /* bleibt wie geschrieben */
        }
        push({ t: 'embed', target, label: m[1]!.trim() || target });
        i += m[0].length;
        continue;
      }
    }
    if (c === '[' && s[i + 1] === '@') {
      const m = CITE.exec(s.slice(i, i + 1000));
      if (m) {
        const items = m[1]!.split(';').map((part) => {
          const p = /^\s*@([\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?<>~/-]{0,99})\s*(?:,\s*(.*?))?\s*$/u.exec(part)!;
          return { key: p[1]!, locator: (p[2] ?? '').trim() };
        });
        push({ t: 'cite', items, raw: m[0] });
        i += m[0].length;
        continue;
      }
    }
    if (c === '[' && s[i + 1] === '[') {
      const end = s.indexOf(']]', i + 2);
      if (end > i + 2) {
        const inner = s.slice(i + 2, end);
        const bar = inner.indexOf('|');
        const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
        const label = bar >= 0 ? inner.slice(bar + 1).trim() : target;
        if (WIKI_TARGET.test(target) && !/[[\]|\n]/.test(label)) {
          push({ t: 'wiki', target, label: label || target });
          i = end + 2;
          continue;
        }
      }
    }
    if (c === '[') {
      const m = /^\[([^[\]\n]+)\]\(([^()\s]+)\)/.exec(s.slice(i));
      if (m) {
        const href = safeHref(m[2]!);
        const inner = depth < MAX_DEPTH ? parseInline(m[1]!, depth + 1) : [{ t: 'text' as const, v: m[1]! }];
        if (href) push({ t: 'link', href, c: inner });
        else {
          flush();
          out.push(...inner);
        }
        i += m[0].length;
        continue;
      }
    }
    if ((c === 'h' || c === 'H') && !isWord(s[i - 1])) {
      const m = /^https?:\/\/[^\s<>()[\]]+/i.exec(s.slice(i));
      if (m) {
        const url = m[0].replace(/[.,;:!?'"]+$/, '');
        push({ t: 'link', href: url, c: [{ t: 'text', v: url }] });
        i += url.length;
        continue;
      }
    }
    const two = s.slice(i, i + 2);
    if ((two === '**' || two === '__' || two === '~~') && depth < MAX_DEPTH) {
      const end = s.indexOf(two, i + 2);
      if (end > i + 2 && s[i + 2] !== ' ' && s[end - 1] !== ' ' && (two !== '__' || (!isWord(s[i - 1]) && !isWord(s[end + 2])))) {
        push({ t: two === '~~' ? 'del' : 'strong', c: parseInline(s.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }
    if ((c === '*' || c === '_') && depth < MAX_DEPTH && s[i + 1] !== c && s[i + 1] !== ' ' && s[i + 1] !== undefined && !(c === '_' && isWord(s[i - 1]))) {
      let end = i + 1;
      while ((end = s.indexOf(c, end)) > 0) {
        if (s[end - 1] !== ' ' && s[end + 1] !== c && s[end - 1] !== c && !(c === '_' && isWord(s[end + 1]))) break;
        end++;
      }
      if (end > i + 1) {
        push({ t: 'em', c: parseInline(s.slice(i + 1, end), depth + 1) });
        i = end + 1;
        continue;
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

// ---------------- Wiki ----------------

/** Vergleichsform eines Seitentitels: Groß/klein, Leerraum und Unicode-Schreibweise egal. */
export function normalizeTitle(s: string): string {
  return s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE');
}

function walkInline(nodes: readonly Inline[], f: (n: Inline) => void): void {
  for (const n of nodes) {
    f(n);
    if ('c' in n) walkInline(n.c, f);
  }
}

export function walkBlocks(blocks: readonly Block[], f: (n: Inline) => void): void {
  for (const b of blocks) {
    if (b.t === 'heading' || b.t === 'para') walkInline(b.c, f);
    else if (b.t === 'quote') walkBlocks(b.c, f);
    else if (b.t === 'list')
      for (const it of b.items) {
        walkInline(it.content, f);
        walkBlocks(it.children, f);
      }
  }
}

/** Alle Wiki-Verweise eines Texts (ohne Code), in Reihenfolge, ohne Duplikate (nach Vergleichsform). */
export function extractWikiLinks(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  walkBlocks(parseMarkdown(text), (n) => {
    if (n.t !== 'wiki') return;
    const k = normalizeTitle(n.target);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(n.target);
    }
  });
  return out;
}

/**
 * Ersetzt Verweise auf `oldTitle` durch `newTitle` (Anzeigetext `[[x|Text]]` bleibt erhalten; Code bleibt unberührt).
 * Liefert den neuen Text und die Zahl der Ersetzungen.
 */
export function renameWikiLinks(text: string, oldTitle: string, newTitle: string): { text: string; count: number } {
  const old = normalizeTitle(oldTitle);
  const target = newTitle.replace(/[[\]|\n]/g, ' ').trim();
  if (!target || !old) return { text, count: 0 };
  let count = 0;
  let fence: string | null = null;
  const lines = text.split('\n').map((line) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) fence = null;
      return line;
    }
    if (f && FENCE.test(line)) {
      fence = f[1]!;
      return line;
    }
    // Code-Abschnitte (`…`) aussparen
    return line
      .split(/(`+[^`]*`+)/)
      .map((part) =>
        part.startsWith('`')
          ? part
          : part.replace(/(?<!!)\[\[([^[\]|\n]+)(\|[^[\]\n]*)?\]\]/g, (all, t: string, alias: string | undefined) => {
              if (normalizeTitle(t) !== old) return all;
              count++;
              return `[[${target}${alias ?? ''}]]`;
            }),
      )
      .join('');
  });
  return { text: lines.join('\n'), count };
}

/** Klartext für Vorschauen (Galerie, Suche): Markdown-Zeichen entfernt, Wiki-Verweise als Text. */
export function markdownPlainText(text: string, max = 300): string {
  const parts: string[] = [];
  const inl = (ns: readonly Inline[]): string =>
    ns.map((n) => (n.t === 'text' || n.t === 'code' ? n.v : n.t === 'wiki' ? n.label : n.t === 'embed' ? '' : n.t === 'cite' ? n.raw : n.t === 'br' ? ' ' : inl(n.c))).join('');
  const blk = (bs: readonly Block[]) => {
    for (const b of bs) {
      if (parts.join(' ').length > max) return;
      if (b.t === 'heading' || b.t === 'para') parts.push(inl(b.c));
      else if (b.t === 'quote') blk(b.c);
      else if (b.t === 'code') parts.push(b.v);
      else if (b.t === 'list')
        for (const it of b.items) {
          parts.push(inl(it.content));
          blk(it.children);
        }
    }
  };
  blk(parseMarkdown(text.length > max * 20 ? text.slice(0, max * 20) : text));
  const s = parts.join(' ').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Dateiname eines eingebetteten Ziels zum Vergleich: ohne Ordner, Groß/klein und Unicode-Schreibweise egal (ADR-0070). */
export function embedName(target: string): string {
  return (target.split(/[\\/]/).pop() ?? target).normalize('NFC').trim().toLowerCase();
}

/** Alle eingebetteten Ziele eines Texts (ohne Code), in Reihenfolge. */
export function extractEmbeds(text: string): string[] {
  const out: string[] = [];
  walkBlocks(parseMarkdown(text), (n) => {
    if (n.t === 'embed') out.push(n.target);
  });
  return out;
}

/** Alle Zitierschlüssel eines Texts (ohne Code), in Reihenfolge, ohne Duplikate (ADR-0073). */
export function extractCitations(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  walkBlocks(parseMarkdown(text), (n) => {
    if (n.t !== 'cite') return;
    for (const it of n.items) {
      const k = it.key.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(it.key);
      }
    }
  });
  return out;
}
