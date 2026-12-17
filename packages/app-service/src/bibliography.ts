/**
 * Literaturangaben (ADR-0073): BibTeX und RIS lesen und schreiben, Literaturverzeichnis und Kurzbeleg im Stil APA (deutsch),
 * Zitierschlüssel vorschlagen, Dubletten erkennen. Rein, ohne Datenbank und ohne Browser.
 */

export type SourceKind = 'book' | 'article' | 'chapter' | 'web' | 'thesis' | 'report' | 'misc';

export interface BibEntry {
  kind: SourceKind;
  /** Zitierschlüssel; leer = noch keiner. */
  key: string;
  title: string;
  /** „Nachname, Vorname“; ohne Komma = Organisation. */
  authors: string[];
  editors: string[];
  year: number | null;
  /** Zeitschrift, Sammelband oder Website. */
  container: string;
  publisher: string;
  place: string;
  edition: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  isbn: string;
  url: string;
  abstract: string;
  keywords: string[];
}

export interface BibParseResult {
  entries: BibEntry[];
  problems: string[];
}

/** Text mit Kursivteilen (für Verzeichnis in Oberfläche, Markdown und Klartext). */
export interface Run {
  text: string;
  italic?: boolean;
}

export const BIB_MAX_ENTRIES = 5000;
export const BIB_MAX_BYTES = 10 * 1024 * 1024;

export function emptyEntry(kind: SourceKind = 'misc'): BibEntry {
  return { kind, key: '', title: '', authors: [], editors: [], year: null, container: '', publisher: '', place: '', edition: '', volume: '', issue: '', pages: '', doi: '', isbn: '', url: '', abstract: '', keywords: [] };
}

// ---------------------------------------------------------------- Namen

/** Teilt einen Namen; ohne Komma = Organisation oder einzelner Name. */
export function splitName(name: string): { family: string; given: string } {
  const i = name.indexOf(',');
  if (i < 0) return { family: name.trim(), given: '' };
  return { family: name.slice(0, i).trim(), given: name.slice(i + 1).trim() };
}

/** Autorenliste aus dem Feldtext „Nachname, Vorname; …“. */
export function parseAuthorList(text: string): string[] {
  return text
    .split(/;|\n/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 200);
}

const PARTICLE = /^(von|van|der|den|de|del|della|di|da|du|la|le|zu|vom|zum|zur|ten|ter|af|av)$/i;

/** Name aus BibTeX/RIS („Vorname Nachname“, „Nachname, Vorname“, „Nachname, Jr., Vorname“, „{Organisation}“) → „Nachname, Vorname“. */
export function normalizePersonName(raw: string, braced = false): string {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!s || braced) return s;
  const parts = s.split(',').map((p) => p.trim());
  if (parts.length >= 3) return `${parts[0]}, ${parts.slice(2).join(' ')}`.trim();
  if (parts.length === 2) return parts[1] ? `${parts[0]}, ${parts[1]}` : parts[0]!;
  const words = s.split(' ');
  if (words.length === 1) return s;
  let start = words.length - 1;
  while (start > 1 && PARTICLE.test(words[start - 1]!)) start--;
  return `${words.slice(start).join(' ')}, ${words.slice(0, start).join(' ')}`;
}

/** Initialen: „Anh Thi“ → „A. T.“, „Jean-Paul“ → „J.-P.“ */
function initials(given: string): string {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map((w) =>
      w
        .split('-')
        .filter(Boolean)
        .map((p) => (/^[\p{Lu}\p{Ll}]\.$/u.test(p) ? p : `${[...p][0]!.toLocaleUpperCase('de-DE')}.`))
        .join('-'),
    )
    .join(' ');
}

/** „Nguyen, A. T.“ (Verzeichnis) */
function nameRef(name: string): string {
  const { family, given } = splitName(name);
  return given ? `${family}, ${initials(given)}` : family;
}

/** „A. T. Nguyen“ (Herausgeber im Kapitel) */
function nameInitialsFirst(name: string): string {
  const { family, given } = splitName(name);
  return given ? `${initials(given)} ${family}` : family;
}

function joinNames(names: string[], one: (n: string) => string): string {
  const n = names.map(one);
  if (n.length <= 1) return n[0] ?? '';
  if (n.length === 2) return `${n[0]}, & ${n[1]}`;
  if (n.length <= 20) return `${n.slice(0, -1).join(', ')}, & ${n[n.length - 1]}`;
  return `${n.slice(0, 19).join(', ')}, … ${n[n.length - 1]}`;
}

function joinEditors(names: string[]): string {
  const n = names.map(nameInitialsFirst);
  if (n.length <= 1) return n[0] ?? '';
  if (n.length === 2) return `${n[0]} & ${n[1]}`;
  return `${n.slice(0, -1).join(', ')}, & ${n[n.length - 1]}`;
}

// ---------------------------------------------------------------- Normalisierung

export function normalizeDoi(doi: string): string {
  return doi
    .trim()
    .replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '')
    .trim();
}

/** ISBN als 13 Ziffern (ISBN-10 umgerechnet); sonst die Ziffern. */
export function normalizeIsbn(isbn: string): string {
  const d = isbn.toUpperCase().replace(/[^0-9X]/g, '');
  if (d.length === 10) {
    const core = `978${d.slice(0, 9)}`;
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 ? 3 : 1);
    return core + String((10 - (sum % 10)) % 10);
  }
  return d;
}

function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .toLowerCase();
}

const titleKey = (title: string) => fold(title).replace(/[^a-z0-9]+/g, ' ').trim();

/** Schlüssel, unter denen zwei Angaben als dieselbe Quelle gelten (DOI, ISBN, Titel + Jahr). */
export function duplicateKeys(e: Pick<BibEntry, 'doi' | 'isbn' | 'title' | 'year'>): string[] {
  const out: string[] = [];
  const doi = normalizeDoi(e.doi).toLowerCase();
  if (doi) out.push(`doi:${doi}`);
  const isbn = normalizeIsbn(e.isbn);
  if (isbn.length >= 10) out.push(`isbn:${isbn}`);
  const t = titleKey(e.title);
  if (t) out.push(`title:${t}|${e.year ?? ''}`);
  return out;
}

/** Gültiger Zitierschlüssel (wie in [@schlüssel] im Markdown, ADR-0073). */
export const isCiteKey = (k: string): boolean => /^[\p{L}\p{N}_][\p{L}\p{N}_:.#$%&+?<>~/-]{0,99}$/u.test(k);

/** Zitierschlüssel: Nachname des ersten Autors + Jahr (+ a, b, …), nur a–z und 0–9. */
export function suggestCiteKey(e: Pick<BibEntry, 'authors' | 'editors' | 'title' | 'year'>, taken: ReadonlySet<string>): string {
  const first = e.authors[0] ?? e.editors[0];
  const base0 = first ? splitName(first).family : (e.title.split(/\s+/).find((w) => w.length > 3) ?? e.title);
  const base = (fold(base0).replace(/[^a-z0-9]/g, '') || 'quelle').slice(0, 30) + (e.year ?? 'oj');
  const has = (k: string) => taken.has(k.toLowerCase());
  if (!has(base)) return base;
  for (let i = 0; i < 26 * 27; i++) {
    const suffix = i < 26 ? String.fromCharCode(97 + i) : String.fromCharCode(97 + Math.floor(i / 26) - 1) + String.fromCharCode(97 + (i % 26));
    if (!has(base + suffix)) return base + suffix;
  }
  return `${base}-${taken.size}`;
}

// ---------------------------------------------------------------- BibTeX lesen

const ACCENT: Record<string, string> = { '"': '̈', "'": '́', '`': '̀', '^': '̂', '~': '̃', '=': '̄', '.': '̇', u: '̆', v: '̌', H: '̋', c: '̧', k: '̨', r: '̊' };
const SYMBOL: Record<string, string> = { ss: 'ß', o: 'ø', O: 'Ø', aa: 'å', AA: 'Å', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', l: 'ł', L: 'Ł', i: 'ı', j: 'ȷ' };

/** LaTeX-Schreibweisen in Unicode-Text; übrige Klammern und Befehle entfallen. */
export function latexToText(s: string): string {
  let t = s;
  // Akzente: {\"a}, \"{a}, \"a, \c{c}, \v s
  t = t.replace(/\{?\\(["'`^~=.])\s*\{?([A-Za-z]|\\i|\\j)\}?\}?/g, (_m, acc: string, ch: string) => (ch.startsWith('\\') ? ch.slice(1) === 'i' ? 'i' : 'j' : ch) + ACCENT[acc]!);
  t = t.replace(/\{?\\([uvHckr])\s*\{([A-Za-z])\}\}?/g, (_m, acc: string, ch: string) => ch + ACCENT[acc]!);
  t = t.replace(/\{?\\([uvHckr]) ([A-Za-z])\}?/g, (_m, acc: string, ch: string) => ch + ACCENT[acc]!);
  t = t.replace(/\{?\\(ss|aa|AA|ae|AE|oe|OE|o|O|l|L)(?![A-Za-z])\s?\}?/g, (_m, c: string) => SYMBOL[c]!);
  t = t.replace(/\\([&%$#_{}])/g, '$1');
  t = t.replace(/\\(textendash)\b\s?/g, '–').replace(/\\(textemdash)\b\s?/g, '—');
  t = t.replace(/\\(emph|textit|textbf|textsc|textrm|mkbibquote|enquote|url|textsuperscript|textsubscript|mathrm|mbox)\s*\{/g, '{');
  t = t.replace(/\\[A-Za-z]+\s?/g, '');
  t = t.replace(/---/g, '—').replace(/--/g, '–').replace(/~/g, ' ').replace(/``|''/g, '"');
  t = t.replace(/[{}]/g, '');
  return t.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Liest Feldwert ab `i` (in Klammern, in Anführungszeichen, Zahl oder Makro; mit # verkettet). */
function readValue(src: string, start: number, macros: Map<string, string>): { raw: string; end: number; braced: boolean } | null {
  let i = start;
  let out = '';
  let braced = false;
  for (;;) {
    while (/\s/.test(src[i] ?? '')) i++;
    const c = src[i];
    if (c === '{') {
      let depth = 0;
      const s0 = i;
      for (; i < src.length; i++) {
        if (src[i] === '\\') {
          i++;
          continue;
        }
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) break;
      }
      if (i >= src.length) return null;
      const inner = src.slice(s0 + 1, i);
      // Ganzer Wert in zusätzlichen Klammern ({{WHO}}) = nicht zu zerlegen
      braced = /^\{[^{}]*\}$/.test(inner.trim());
      out += inner;
      i++;
    } else if (c === '"') {
      let depth = 0;
      const s0 = i + 1;
      for (i++; i < src.length; i++) {
        if (src[i] === '\\') {
          i++;
          continue;
        }
        if (src[i] === '{') depth++;
        else if (src[i] === '}') depth--;
        else if (src[i] === '"' && depth === 0) break;
      }
      if (i >= src.length) return null;
      out += src.slice(s0, i);
      i++;
    } else {
      const m = /^[A-Za-z0-9_.:+\-/]+/.exec(src.slice(i));
      if (!m) return null;
      out += /^\d+$/.test(m[0]) ? m[0] : (macros.get(m[0].toLowerCase()) ?? MONTHS[m[0].toLowerCase()] ?? '');
      i += m[0].length;
    }
    while (/\s/.test(src[i] ?? '')) i++;
    if (src[i] === '#') {
      i++;
      continue;
    }
    return { raw: out, end: i, braced };
  }
}

const MONTHS: Record<string, string> = { jan: '1', feb: '2', mar: '3', apr: '4', may: '5', jun: '6', jul: '7', aug: '8', sep: '9', oct: '10', nov: '11', dec: '12' };

const BIB_KIND: Record<string, SourceKind> = {
  article: 'article',
  book: 'book',
  mvbook: 'book',
  proceedings: 'book',
  collection: 'book',
  booklet: 'book',
  inbook: 'chapter',
  incollection: 'chapter',
  inproceedings: 'chapter',
  conference: 'chapter',
  phdthesis: 'thesis',
  mastersthesis: 'thesis',
  thesis: 'thesis',
  techreport: 'report',
  report: 'report',
  online: 'web',
  electronic: 'web',
  www: 'web',
  webpage: 'web',
};

function splitNames(raw: string): { name: string; braced: boolean }[] {
  // „and“ nur auf oberster Klammerebene trennen
  const out: { name: string; braced: boolean }[] = [];
  let depth = 0;
  let cur = '';
  const words = raw.split(/(\s+)/);
  for (const w of words) {
    if (depth === 0 && /^and$/i.test(w)) {
      out.push({ name: cur.trim(), braced: /^\{[^{}]*\}$/.test(cur.trim()) });
      cur = '';
      continue;
    }
    for (const ch of w) depth += ch === '{' ? 1 : ch === '}' ? -1 : 0;
    cur += w;
  }
  if (cur.trim()) out.push({ name: cur.trim(), braced: /^\{[^{}]*\}$/.test(cur.trim()) });
  return out.filter((n) => n.name && !/^others$/i.test(n.name));
}

function people(raw: string | undefined): string[] {
  if (!raw) return [];
  return splitNames(raw)
    .map((n) => normalizePersonName(latexToText(n.name), n.braced))
    .filter(Boolean);
}

function yearOf(s: string | undefined): number | null {
  const m = /(^|\D)(\d{4})(\D|$)/.exec(s ?? '');
  return m ? Number(m[2]) : null;
}

const cleanPages = (p: string) => p.replace(/\s*(--?|–|—)\s*/g, '–').trim();

function keywordsOf(s: string | undefined): string[] {
  return (s ?? '')
    .split(/[;,]/)
    .map((k) => k.trim())
    .filter(Boolean)
    .slice(0, 50);
}

export function parseBibtex(src: string): BibParseResult {
  const entries: BibEntry[] = [];
  const problems: string[] = [];
  const macros = new Map<string, string>();
  let i = 0;
  while (entries.length < BIB_MAX_ENTRIES) {
    const at = src.indexOf('@', i);
    if (at < 0) break;
    const head = /^@\s*([A-Za-z]+)\s*([{(])/.exec(src.slice(at));
    if (!head) {
      i = at + 1;
      continue;
    }
    const type = head[1]!.toLowerCase();
    let p = at + head[0].length;
    const line = src.slice(0, at).split('\n').length;
    if (type === 'comment' || type === 'preamble') {
      // überspringen bis zur passenden Klammer
      let depth = 1;
      for (; p < src.length && depth > 0; p++) depth += src[p] === '{' || src[p] === '(' ? 1 : src[p] === '}' || src[p] === ')' ? -1 : 0;
      i = p;
      continue;
    }
    if (type === 'string') {
      const m = /^\s*([A-Za-z][\w-]*)\s*=/.exec(src.slice(p));
      if (m) {
        const v = readValue(src, p + m[0].length, macros);
        if (v) {
          macros.set(m[1]!.toLowerCase(), v.raw);
          i = v.end + 1;
          continue;
        }
      }
      problems.push(`Zeile ${line}: @string nicht lesbar`);
      i = p;
      continue;
    }
    const keyM = /^\s*([^,\s{}()]*)\s*,/.exec(src.slice(p));
    if (!keyM) {
      problems.push(`Zeile ${line}: Eintrag @${type} ohne Schlüssel oder Komma`);
      i = p;
      continue;
    }
    p += keyM[0].length;
    const fields: Record<string, string> = {};
    const bracedField: Record<string, boolean> = {};
    let broken = false;
    for (;;) {
      while (/[\s,]/.test(src[p] ?? '')) p++;
      if (src[p] === '}' || src[p] === ')' || p >= src.length) {
        p++;
        break;
      }
      const fm = /^([A-Za-z][\w:+.-]*)\s*=/.exec(src.slice(p));
      if (!fm) {
        broken = true;
        break;
      }
      const v = readValue(src, p + fm[0].length, macros);
      if (!v) {
        broken = true;
        break;
      }
      const name = fm[1]!.toLowerCase();
      if (!(name in fields)) {
        fields[name] = v.raw;
        bracedField[name] = v.braced;
      }
      p = v.end;
    }
    if (broken) {
      problems.push(`Zeile ${line}: Eintrag „${keyM[1] || type}“ ist unvollständig`);
      const next = src.indexOf('\n@', p);
      i = next < 0 ? src.length : next + 1;
      continue;
    }
    i = p;
    const e = emptyEntry(BIB_KIND[type] ?? 'misc');
    const txt = (k: string) => (fields[k] !== undefined ? latexToText(fields[k]!) : '');
    e.key = keyM[1]!.trim().slice(0, 100);
    e.title = txt('title') || txt('booktitle');
    e.authors = people(fields.author);
    e.editors = people(fields.editor);
    e.year = yearOf(fields.year) ?? yearOf(fields.date);
    e.container = txt('journal') || txt('journaltitle') || (e.kind === 'chapter' ? txt('booktitle') : '') || txt('howpublished') || txt('organization');
    e.publisher = txt('publisher') || txt('school') || txt('institution') || (e.kind !== 'web' ? txt('organization') : '');
    e.place = txt('address') || txt('location');
    e.edition = txt('edition');
    e.volume = txt('volume');
    e.issue = txt('number') || txt('issue');
    e.pages = cleanPages(txt('pages'));
    e.doi = normalizeDoi(txt('doi'));
    e.isbn = txt('isbn');
    e.url = (fields.url ?? fields.howpublished?.match(/\\url\{([^}]+)\}/)?.[1] ?? '').trim();
    if (e.url && !/^https?:\/\//i.test(e.url)) e.url = '';
    e.abstract = txt('abstract');
    e.keywords = keywordsOf(txt('keywords'));
    if (e.kind === 'misc' && e.url && !e.publisher) e.kind = 'web';
    if (!e.title) {
      problems.push(`Zeile ${line}: Eintrag „${e.key || type}“ ohne Titel übersprungen`);
      continue;
    }
    entries.push(e);
  }
  return { entries, problems };
}

// ---------------------------------------------------------------- RIS lesen

const RIS_KIND: Record<string, SourceKind> = {
  JOUR: 'article',
  JFULL: 'article',
  MGZN: 'article',
  NEWS: 'article',
  EJOUR: 'article',
  BOOK: 'book',
  EBOOK: 'book',
  EDBOOK: 'book',
  CHAP: 'chapter',
  ECHAP: 'chapter',
  CONF: 'chapter',
  CPAPER: 'chapter',
  THES: 'thesis',
  RPRT: 'report',
  ELEC: 'web',
  WEB: 'web',
  BLOG: 'web',
};

export function parseRis(src: string): BibParseResult {
  const entries: BibEntry[] = [];
  const problems: string[] = [];
  let cur: { tags: Map<string, string[]>; line: number } | null = null;
  const finish = () => {
    if (!cur) return;
    const g = (k: string) => cur!.tags.get(k) ?? [];
    const one = (...ks: string[]) => ks.map((k) => g(k)[0]).find((v) => v) ?? '';
    const ty = one('TY').toUpperCase();
    const e = emptyEntry(RIS_KIND[ty] ?? 'misc');
    e.title = one('TI', 'T1', 'CT', 'BT');
    // RIS schreibt Personen als „Nachname, Vorname“; ein Name ohne Komma ist eine Organisation
    const risName = (n: string) => n.replace(/\s+/g, ' ').replace(/,\s*$/, '').trim();
    e.authors = [...g('AU'), ...g('A1')].map(risName).filter(Boolean);
    e.editors = [...g('ED'), ...(e.kind === 'chapter' ? g('A2') : []), ...g('A3').filter(() => e.kind === 'book' && !e.authors.length)].map(risName).filter(Boolean);
    e.year = yearOf(one('PY', 'Y1', 'DA'));
    e.container = e.kind === 'book' ? '' : one('T2', 'JO', 'JF', 'JA', 'BT', 'J2');
    e.publisher = one('PB');
    e.place = one('CY', 'PP');
    e.edition = one('ET');
    e.volume = one('VL');
    e.issue = one('IS', 'CP');
    const sp = one('SP');
    const ep = one('EP');
    e.pages = cleanPages(sp && ep ? `${sp}–${ep}` : sp);
    e.doi = normalizeDoi(one('DO', 'DOI'));
    const sn = one('SN');
    e.isbn = /^[\d\s-]{9,}[\dXx]$/.test(sn) && sn.replace(/[^\dXx]/g, '').length >= 10 ? sn : '';
    e.url = g('UR').find((u) => /^https?:\/\//i.test(u)) ?? '';
    e.abstract = one('AB', 'N2');
    e.keywords = g('KW').flatMap((k) => keywordsOf(k));
    e.key = one('ID').replace(/\s+/g, '').slice(0, 100);
    if (!e.title) problems.push(`Zeile ${cur.line}: Eintrag ohne Titel übersprungen`);
    else entries.push(e);
    cur = null;
  };
  const lines = src.replace(/^\uFEFF/, '').split(/\r?\n/);
  let last: string | null = null;
  for (const [n, line] of lines.entries()) {
    const m = /^([A-Z][A-Z0-9]) {2}-( (.*))?$/.exec(line);
    if (!m) {
      // Fortsetzungszeile
      if (cur && last && line.trim()) {
        const list = cur.tags.get(last)!;
        list[list.length - 1] = `${list[list.length - 1]} ${line.trim()}`;
      }
      continue;
    }
    const tag = m[1]!;
    const val = (m[3] ?? '').trim();
    if (tag === 'TY') {
      if (cur) {
        problems.push(`Zeile ${cur.line}: Eintrag ohne „ER“ beendet`);
        finish();
      }
      if (entries.length >= BIB_MAX_ENTRIES) break;
      cur = { tags: new Map(), line: n + 1 };
    }
    if (!cur) continue;
    if (tag === 'ER') {
      finish();
      last = null;
      continue;
    }
    cur.tags.set(tag, [...(cur.tags.get(tag) ?? []), val]);
    last = tag;
  }
  if (cur) {
    problems.push(`Zeile ${(cur as { line: number }).line}: Eintrag ohne „ER“ beendet`);
    finish();
  }
  return { entries, problems };
}

/** Format erkennen: RIS beginnt mit „TY  -“, BibTeX mit „@“. */
export function detectBibFormat(src: string): 'bibtex' | 'ris' | null {
  if (/^\s*(\uFEFF)?TY {2}-/m.test(src)) return 'ris';
  if (/@\s*[A-Za-z]+\s*[{(]/.test(src)) return 'bibtex';
  return null;
}

export function parseBibliography(src: string, format: 'auto' | 'bibtex' | 'ris' = 'auto'): BibParseResult & { format: 'bibtex' | 'ris' | null } {
  if (src.length > BIB_MAX_BYTES) return { entries: [], problems: ['Datei größer als 10 MB'], format: null };
  const f = format === 'auto' ? detectBibFormat(src) : format;
  if (!f) return { entries: [], problems: ['Weder BibTeX (@article{…}) noch RIS (TY  - …) erkannt'], format: null };
  return { ...(f === 'ris' ? parseRis(src) : parseBibtex(src)), format: f };
}

// ---------------------------------------------------------------- Schreiben

const BIB_TYPE: Record<SourceKind, string> = { book: 'book', article: 'article', chapter: 'incollection', web: 'online', thesis: 'phdthesis', report: 'techreport', misc: 'misc' };
const RIS_TYPE: Record<SourceKind, string> = { book: 'BOOK', article: 'JOUR', chapter: 'CHAP', web: 'ELEC', thesis: 'THES', report: 'RPRT', misc: 'GEN' };

function bibValue(s: string): string {
  // Klammern entfernen (müssen in BibTeX ausgeglichen sein), Sonderzeichen maskieren
  return s.replace(/[{}]/g, '').replace(/([&%$#_])/g, '\\$1').replace(/\s+/g, ' ').trim();
}

function bibName(n: string): string {
  return n.includes(',') ? bibValue(n) : `{${bibValue(n)}}`;
}

export function toBibtex(entries: readonly BibEntry[]): string {
  return entries
    .map((e) => {
      const f: [string, string][] = [];
      const add = (k: string, v: string) => {
        if (v.trim()) f.push([k, v]);
      };
      add('author', e.authors.map(bibName).join(' and '));
      add('editor', e.editors.map(bibName).join(' and '));
      add('title', bibValue(e.title));
      if (e.kind === 'article') add('journal', bibValue(e.container));
      else if (e.kind === 'chapter') add('booktitle', bibValue(e.container));
      else if (e.kind === 'web') add('organization', bibValue(e.container));
      else add('howpublished', bibValue(e.container));
      add('year', e.year === null ? '' : String(e.year));
      add(e.kind === 'thesis' ? 'school' : e.kind === 'report' ? 'institution' : 'publisher', bibValue(e.publisher));
      add('address', bibValue(e.place));
      add('edition', bibValue(e.edition));
      add('volume', bibValue(e.volume));
      add('number', bibValue(e.issue));
      add('pages', bibValue(e.pages.replace(/–/g, '--')));
      add('doi', e.doi.replace(/[{}\s]/g, ''));
      add('isbn', bibValue(e.isbn));
      add('url', e.url.replace(/[{}\s]/g, ''));
      add('keywords', bibValue(e.keywords.join(', ')));
      add('abstract', bibValue(e.abstract));
      const key = e.key.replace(/[^A-Za-z0-9_:.\-+/]/g, '') || 'ohneschluessel';
      return `@${BIB_TYPE[e.kind]}{${key},\n${f.map(([k, v]) => `  ${k} = {${v}}`).join(',\n')}\n}\n`;
    })
    .join('\n');
}

export function toRis(entries: readonly BibEntry[]): string {
  return entries
    .map((e) => {
      const l: string[] = [`TY  - ${RIS_TYPE[e.kind]}`];
      const add = (t: string, v: string) => {
        const s = v.replace(/\s+/g, ' ').trim();
        if (s) l.push(`${t}  - ${s}`);
      };
      if (e.key) add('ID', e.key);
      for (const a of e.authors) add('AU', a);
      for (const a of e.editors) add(e.kind === 'chapter' ? 'A2' : 'ED', a);
      add('TI', e.title);
      add('T2', e.container);
      add('PY', e.year === null ? '' : String(e.year));
      add('PB', e.publisher);
      add('CY', e.place);
      add('ET', e.edition);
      add('VL', e.volume);
      add('IS', e.issue);
      const [sp, ep] = e.pages.split(/[–-]/);
      add('SP', sp ?? '');
      add('EP', ep ?? '');
      add('DO', e.doi);
      add('SN', e.isbn);
      add('UR', e.url);
      for (const k of e.keywords) add('KW', k);
      add('AB', e.abstract);
      l.push('ER  - ');
      return l.join('\r\n');
    })
    .join('\r\n\r\n')
    .concat(entries.length ? '\r\n' : '');
}

// ---------------------------------------------------------------- APA (deutsch)

const endDot = (s: string) => (/[.?!]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const doiUrl = (e: BibEntry) => (e.doi ? `https://doi.org/${normalizeDoi(e.doi)}` : e.url);

/** Eintrag im Literaturverzeichnis (APA 7, deutsche Begriffe: Hrsg., Aufl., S., o. J.). */
export function formatApa(e: BibEntry): Run[] {
  const runs: Run[] = [];
  const t = (text: string, italic = false) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && !!last.italic === italic) last.text += text;
    else runs.push(italic ? { text, italic: true } : { text });
  };
  const year = e.year === null ? 'o. J.' : String(e.year);
  const titleItalic = e.kind === 'book' || e.kind === 'thesis' || e.kind === 'report' || e.kind === 'web' || e.kind === 'misc';
  const edition = e.edition ? `${/^\d+$/.test(e.edition.trim()) ? `${e.edition.trim()}.` : e.edition.trim()} Aufl.` : '';
  const authorPart = e.authors.length ? joinNames(e.authors, nameRef) : e.editors.length && e.kind !== 'chapter' ? `${joinNames(e.editors, nameRef)} (Hrsg.)` : '';
  const titleText = e.title.trim();
  // Titel mit Zusatz (Auflage, Art der Arbeit)
  const titleBlock = () => {
    const extra = [edition ? `(${edition})` : '', e.kind === 'thesis' ? '[Abschlussarbeit]' : ''].filter(Boolean).join(' ');
    if (titleItalic) {
      t(extra ? titleText.replace(/[.]$/, '') : endDot(titleText), true);
      if (extra) t(` ${extra}.`);
    } else t(endDot(titleText + (extra ? ` ${extra}` : '')));
  };
  if (authorPart) {
    t(`${endDot(authorPart)} (${year}). `);
    titleBlock();
  } else {
    titleBlock();
    t(` (${year}).`);
  }
  if (e.kind === 'article') {
    if (e.container) {
      t(' ');
      t(e.container, true);
      if (e.volume) {
        t(', ');
        t(e.volume, true);
      }
      if (e.issue) t(`(${e.issue})`);
      if (e.pages) t(`, ${e.pages}`);
      t('.');
    }
  } else if (e.kind === 'chapter') {
    if (e.container) {
      t(' In ');
      if (e.editors.length) t(`${joinEditors(e.editors)} (Hrsg.), `);
      t(e.container, true);
      if (e.pages) t(` (S. ${e.pages})`);
      t('.');
    }
    if (e.publisher) t(` ${endDot(e.publisher)}`);
  } else if (e.kind === 'web') {
    if (e.container) t(` ${endDot(e.container)}`);
  } else if (e.publisher) t(` ${endDot(e.publisher)}`);
  const link = doiUrl(e);
  if (link) t(` ${link}`);
  return runs;
}

export const runsText = (runs: readonly Run[]): string => runs.map((r) => r.text).join('');
export const runsMarkdown = (runs: readonly Run[]): string => runs.map((r) => (r.italic ? `*${r.text.replace(/\*/g, '\\*')}*` : r.text.replace(/\*/g, '\\*'))).join('');

/** Sortierung des Verzeichnisses: erster Name, Jahr, Titel. */
export function compareEntries(a: BibEntry, b: BibEntry): number {
  const ka = fold(a.authors[0] ?? a.editors[0] ?? a.title);
  const kb = fold(b.authors[0] ?? b.editors[0] ?? b.title);
  return ka.localeCompare(kb, 'de') || (a.year ?? 0) - (b.year ?? 0) || a.title.localeCompare(b.title, 'de');
}

/** Kurzbeleg im Text: „Nguyen, 2024, S. 12“, „Nguyen & Tran, 2024“, „Nguyen et al., 2024“. */
export function shortCite(e: Pick<BibEntry, 'authors' | 'editors' | 'title' | 'year'>, locator = ''): string {
  const names = (e.authors.length ? e.authors : e.editors).map((n) => splitName(n).family);
  const who = names.length === 0 ? (e.title.length > 40 ? `${e.title.slice(0, 39)}…` : e.title) : names.length === 1 ? names[0]! : names.length === 2 ? `${names[0]} & ${names[1]}` : `${names[0]} et al.`;
  return `${who}, ${e.year === null ? 'o. J.' : e.year}${locator ? `, ${locator}` : ''}`;
}
