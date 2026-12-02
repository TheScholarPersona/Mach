/**
 * HTML-Apps (Stufe K1, ADR-0035): Prüfung und Analyse eingelesener HTML-Dateien – rein, ohne DOM.
 * Die Datei wird nie in CUONG OS selbst ausgeführt, sondern nur im isolierten Runner (opake Sandbox, eigene CSP).
 */

export const MAX_HTML_BYTES = 20 * 1024 * 1024;
/** Obergrenze für den gespeicherten Zustand (Ersatz-localStorage) je HTML-App. */
export const MAX_HTML_STATE_BYTES = 20 * 1024 * 1024;

export interface HtmlAnalysis {
  title: string | null;
  /** Externe Adressen (http, https, //), die im Runner blockiert werden. */
  external: string[];
  /** Hinweise auf genutzte Browser-Funktionen. */
  uses: { localStorage: boolean; sessionStorage: boolean; indexedDB: boolean; network: boolean; serviceWorker: boolean; cookies: boolean };
  scripts: number;
  /** Relative Verweise auf Begleitdateien (Skripte, Stile, Bilder), die nicht eingebettet sind (Stufe K2a). */
  local?: string[];
}

import { decodeHtml, missingResources } from './html-bundle.ts';

/** Text der Datei im erkannten Zeichensatz (UTF-8/16, Windows-1252 …; Stufe K2a). */
export function htmlText(bytes: Uint8Array): string {
  return decodeHtml(bytes);
}

export function looksLikeHtml(text: string): boolean {
  return /<(?:!doctype\s+html|html|head|body|script|div|main|table|form|p|h1|style)\b/i.test(text.slice(0, 200_000));
}

const ATTR_URL = /<(?:script|link|img|iframe|source|video|audio|embed|object|input)\b[^>]*?\s(?:src|href|data|poster)\s*=\s*["']?((?:https?:)?\/\/[^"'\s>]+)/gi;
const CSS_URL = /(?:url\(\s*["']?|@import\s+["'])((?:https?:)?\/\/[^"')\s]+)/gi;

export function analyzeHtml(text: string): HtmlAnalysis {
  const title = /<title[^>]*>([^<]{0,300})<\/title>/i.exec(text)?.[1]?.trim() || null;
  const found = new Set<string>();
  for (const re of [ATTR_URL, CSS_URL]) for (const m of text.matchAll(re)) found.add(m[1]!.startsWith('//') ? `https:${m[1]}` : m[1]!);
  const has = (re: RegExp) => re.test(text);
  return {
    title,
    external: [...found].sort().slice(0, 100),
    uses: {
      localStorage: has(/\blocalStorage\b/),
      sessionStorage: has(/\bsessionStorage\b/),
      indexedDB: has(/\bindexedDB\b/),
      network: has(/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/),
      serviceWorker: has(/\bserviceWorker\b/),
      cookies: has(/\bdocument\.cookie\b/),
    },
    scripts: (text.match(/<script\b/gi) ?? []).length,
    local: missingResources(text).filter((r) => !/^(?:https?:)?\/\//i.test(r)).slice(0, 100),
  };
}

/** Name aus Titel oder Dateiname. */
export function htmlAppName(analysis: HtmlAnalysis, fileName: string | null): string {
  const base = (analysis.title || (fileName ?? '').replace(/\.(x?html?)$/i, '') || 'HTML-App').replace(/\s+/g, ' ').trim();
  return base.slice(0, 120) || 'HTML-App';
}

export interface StateDiff {
  set: Record<string, string>;
  remove: string[];
  clear: boolean;
}

/** Form einer Zustandsänderung aus der Oberfläche prüfen (Werte kommen aus fremdem Code). */
export function parseStateDiff(input: unknown): StateDiff | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  const set = o.set ?? {};
  const remove = o.remove ?? [];
  if (typeof set !== 'object' || set === null || Array.isArray(set) || !Array.isArray(remove)) return null;
  const s: Record<string, string> = {};
  for (const [k, v] of Object.entries(set as Record<string, unknown>)) {
    if (typeof v !== 'string' || k.length > 1024) return null;
    s[k] = v;
  }
  if (!remove.every((k) => typeof k === 'string')) return null;
  return { set: s, remove: remove as string[], clear: o.clear === true };
}
