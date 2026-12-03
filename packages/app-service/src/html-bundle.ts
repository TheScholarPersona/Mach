/**
 * HTML-Apps robuster laden (Stufe K2a, ADR-0041) – rein, ohne DOM.
 *
 *  - Zeichensatz erkennen: BOM (UTF-8/UTF-16), <meta charset>, sonst UTF-8 und bei ungültigem UTF-8 Windows-1252.
 *  - Begleitdateien einbetten: Skripte, Stylesheets, Bilder, Schriften und Medien, auf die die HTML-Datei verweist
 *    (relativ wie „js/app.js“ oder als Internetadresse), werden in die Datei übernommen – als Inline-Skript/-Stil bzw.
 *    data:-Adresse. So laufen auch Apps aus mehreren Dateien und Apps mit Bibliotheken aus dem Netz, ohne dass CUONG OS je
 *    auf das Netz zugreift (ADR-0035: Netzwerk „nie“).
 */

export interface BundleFile {
  /** Name bzw. relativer Pfad (bei Ordnerauswahl z. B. „projekt/js/app.js“). */
  name: string;
  bytes: Uint8Array;
  mime?: string;
}

export interface BundleReport {
  html: string;
  /** Eingebettete Verweise (wie in der Datei geschrieben). */
  inlined: string[];
  /** Verweise, zu denen keine Datei vorlag (relativ oder extern). */
  missing: string[];
}

// ---------------- Zeichensatz ----------------

const LABELS: Record<string, string> = { 'iso-8859-1': 'windows-1252', latin1: 'windows-1252', 'us-ascii': 'windows-1252', ascii: 'windows-1252', 'iso-8859-15': 'iso-8859-15', 'windows-1252': 'windows-1252', 'utf-8': 'utf-8', utf8: 'utf-8' };

/** Zeichensatz der Datei (Name für TextDecoder). */
export function detectCharset(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  // UTF-16 ohne BOM: jedes zweite Byte 0 am Anfang („<\0h\0…“)
  if (bytes.length > 3 && bytes[0] === 0x3c && bytes[1] === 0 && bytes[3] === 0) return 'utf-16le';
  if (bytes.length > 3 && bytes[0] === 0 && bytes[1] === 0x3c && bytes[2] === 0) return 'utf-16be';
  const head = new TextDecoder('windows-1252').decode(bytes.subarray(0, 4096));
  const meta = /<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1]?.toLowerCase();
  if (meta && LABELS[meta] && LABELS[meta] !== 'utf-8') return LABELS[meta]!;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}

/** Text der Datei im erkannten Zeichensatz (ohne BOM). */
export function decodeHtml(bytes: Uint8Array): string {
  return new TextDecoder(detectCharset(bytes)).decode(bytes).replace(/^\uFEFF/, '');
}

// ---------------- Begleitdateien ----------------

const MIME: Record<string, string> = {
  js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', txt: 'text/plain', csv: 'text/csv', html: 'text/html',
};
const ext = (p: string) => /\.([a-z0-9]+)$/i.exec(p)?.[1]?.toLowerCase() ?? '';
export const mimeOf = (name: string, given?: string) => (given && given !== 'application/octet-stream' ? given : (MIME[ext(name)] ?? 'application/octet-stream'));

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]! + (b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!) + (c === undefined ? '=' : B64[c & 63]!);
  }
  return out;
}

/** Verweis normalisieren: ohne Abfrage/Anker, ohne „./“, URL-dekodiert. */
function normRef(ref: string): string {
  let r = ref.trim().split(/[?#]/)[0] ?? '';
  try {
    r = decodeURIComponent(r);
  } catch {
    /* unverändert */
  }
  return r.replace(/^\.\//, '').replace(/\\/g, '/');
}
const isExternal = (r: string) => /^(?:https?:)?\/\//i.test(r);
const isInlineScheme = (r: string) => /^(?:data|blob|javascript|about|mailto|tel):/i.test(r) || r.startsWith('#') || r === '';

/** Datei zu einem Verweis: zuerst exakter Pfad (ab Ordner der HTML-Datei), dann eindeutiger Dateiname. */
function resolver(files: BundleFile[], htmlName?: string) {
  const baseDir = htmlName && htmlName.includes('/') ? htmlName.slice(0, htmlName.lastIndexOf('/') + 1) : '';
  const byPath = new Map<string, BundleFile>();
  const byName = new Map<string, BundleFile[]>();
  for (const f of files) {
    const p = f.name.replace(/\\/g, '/');
    byPath.set(p.startsWith(baseDir) ? p.slice(baseDir.length) : p, f);
    byPath.set(p, f);
    const n = p.slice(p.lastIndexOf('/') + 1);
    byName.set(n, [...(byName.get(n) ?? []), f]);
  }
  return (ref: string): BundleFile | undefined => {
    const r = normRef(ref);
    if (!r) return undefined;
    const path = isExternal(r) ? r.replace(/^(?:https?:)?\/\/[^/]+\/?/i, '') : r.replace(/^\//, '');
    const exact = byPath.get(path);
    if (exact) return exact;
    // ../ auflösen
    const parts: string[] = [];
    for (const seg of path.split('/')) {
      if (seg === '..') parts.pop();
      else if (seg && seg !== '.') parts.push(seg);
    }
    const joined = byPath.get(parts.join('/'));
    if (joined) return joined;
    const cands = byName.get(parts[parts.length - 1] ?? '');
    return cands?.length === 1 ? cands[0] : undefined;
  };
}

const text = (f: BundleFile) => new TextDecoder(detectCharset(f.bytes)).decode(f.bytes).replace(/^\uFEFF/, '');
const dataUrl = (f: BundleFile) => `data:${mimeOf(f.name, f.mime)};base64,${base64(f.bytes)}`;
/** Inhalt eines Inline-Skripts darf den Block nicht vorzeitig schließen. */
const safeScript = (s: string) => s.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const safeStyle = (s: string) => s.replace(/<\/(style)/gi, '<\\/$1');

const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
const attrValue = (m: RegExpExecArray | null) => (m ? (m[1] ?? m[2] ?? m[3] ?? '') : null);
const without = (tag: string, name: string) => tag.replace(new RegExp(`\\s${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i'), '');

/**
 * Begleitdateien in die HTML-Datei übernehmen. Was nicht vorliegt, bleibt unverändert und steht in `missing`
 * (externe Adressen bleiben im Runner blockiert). Wiederholt anwendbar: neue Dateien ergänzen weitere Verweise.
 */
export function bundleHtml(html: string, files: BundleFile[], htmlName?: string): BundleReport {
  const find = resolver(files, htmlName);
  const inlined = new Set<string>();
  const missing = new Set<string>();
  const note = (ref: string, f: BundleFile | undefined) => {
    if (isInlineScheme(ref.trim())) return;
    (f ? inlined : missing).add(ref.trim());
  };
  const cssUrls = (css: string, depth = 0): string =>
    css
      .replace(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*;/gi, (all, ref: string) => {
        const f = find(ref);
        note(ref, f);
        return f && depth < 3 ? cssUrls(text(f), depth + 1) : all;
      })
      .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (all, _q: string, ref: string) => {
        if (isInlineScheme(ref.trim())) return all;
        const f = find(ref);
        note(ref, f);
        return f ? `url("${dataUrl(f)}")` : all;
      });

  let out = html;
  // Skripte mit src → Inline-Skript (Typ bleibt, z. B. module)
  out = out.replace(/<script\b([^>]*)>\s*<\/script\s*>/gi, (all, attrs: string) => {
    const src = attrValue(attr(` ${attrs}`, 'src'));
    if (src === null) return all;
    const f = find(src);
    note(src, f);
    if (!f) return all;
    const rest = without(without(without(` ${attrs}`, 'src'), 'integrity'), 'crossorigin').trim();
    return `<script${rest ? ` ${rest}` : ''}>${safeScript(text(f))}</script>`;
  });
  // Stylesheets → <style>
  out = out.replace(/<link\b[^>]*>/gi, (tag) => {
    const rel = (attrValue(attr(tag, 'rel')) ?? '').toLowerCase();
    const href = attrValue(attr(tag, 'href'));
    if (href === null) return tag;
    if (rel.split(/\s+/).includes('stylesheet')) {
      const f = find(href);
      note(href, f);
      if (!f) return tag;
      const media = attrValue(attr(tag, 'media'));
      return `<style${media ? ` media="${media.replace(/"/g, '&quot;')}"` : ''}>${safeStyle(cssUrls(text(f)))}</style>`;
    }
    if (/\b(icon|apple-touch-icon|preload|modulepreload|manifest)\b/.test(rel)) {
      const f = find(href);
      if (!f) return rel.includes('icon') ? tag : '';
      return tag.replace(/(\shref\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `$1"${dataUrl(f)}"`);
    }
    return tag;
  });
  // Bilder, Medien, Quellen → data:-Adressen
  out = out.replace(/<(img|source|video|audio|input|embed|track)\b[^>]*>/gi, (tag) => {
    let t = tag;
    for (const name of ['src', 'poster']) {
      const v = attrValue(attr(t, name));
      if (v === null || isInlineScheme(v.trim())) continue;
      const f = find(v);
      note(v, f);
      if (f) t = t.replace(new RegExp(`(\\s${name}\\s*=\\s*)(?:"[^"]*"|'[^']*'|[^\\s>]+)`, 'i'), `$1"${dataUrl(f)}"`);
    }
    return t;
  });
  // url(...) in <style>-Blöcken und style-Attributen
  out = out.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (_a, open: string, css: string, close: string) => open + cssUrls(css) + close);
  out = out.replace(/(\sstyle\s*=\s*)(["'])([^"']*url\([^"']*)\2/gi, (_a, pre: string, q: string, css: string) => {
    const done = cssUrls(css.replace(/&quot;/g, '"')).replace(/"/g, q === '"' ? "'" : '"');
    return `${pre}${q}${done}${q}`;
  });
  return { html: out, inlined: [...inlined].sort(), missing: [...missing].sort() };
}

/** Verweise der Datei, zu denen (noch) keine Datei vorliegt – für den Hinweis „Dateien ergänzen“. */
export function missingResources(html: string): string[] {
  return bundleHtml(html, []).missing;
}
