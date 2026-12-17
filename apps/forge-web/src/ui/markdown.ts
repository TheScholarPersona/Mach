/**
 * Markdown-Anzeige (Stufe G1, ADR-0030): Syntaxbaum aus @forge/view-model → DOM-Knoten.
 * Nur textContent und erlaubte Attribute, nie innerHTML (Regel 4). Links nur http(s)/mailto (im Kern geprüft).
 */
import { embedName, extractCitations, normalizeTitle, parseMarkdown, walkBlocks, type Block, type Inline } from '@forge/view-model';
import type { FileRef } from '@forge/field-types';
import { el } from './dom.ts';
import { isImageRef, type FileApi } from './filestore.ts';
import { __ } from './i18n.ts';

export interface WikiHit {
  id: string;
  label: string;
  /** Ziel in einer anderen Tabelle oder App (ADR-0094). */
  appId?: string;
  tableId?: string;
}

/** Aufgelöstes Zitat (ADR-0073): Quelle in einer Literatur-App. */
export interface CiteHit {
  appId: string;
  tableId: string;
  recordId: string;
  key: string;
  title: string;
  short: string;
}

/** Ereignis „Eintrag in einer anderen App öffnen“ (Detail: NexusTarget); main.ts schließt Dialoge und wechselt die App. */
export const OPEN_RECORD_EVENT = 'forge:open-record';

let citeProvider: ((keys: string[]) => Promise<Record<string, CiteHit>>) | null = null;

/** Auflösung der Zitierschlüssel (einmal beim Start gesetzt, Worker-Aufruf). */
export function setCiteProvider(p: (keys: string[]) => Promise<Record<string, CiteHit>>): void {
  citeProvider = p;
}

/** Zitierschlüssel eines Texts auflösen (Groß/klein egal); ohne Zitate oder Anbieter leer. */
export async function resolveCites(text: string): Promise<Record<string, CiteHit>> {
  const keys = extractCitations(text);
  if (!keys.length || !citeProvider) return {};
  try {
    return await citeProvider(keys);
  } catch {
    return {};
  }
}

export interface RenderOptions {
  /** Aufgelöste Zitate je Schlüssel in Kleinbuchstaben (ADR-0073). */
  cites?: Record<string, CiteHit>;
  /** Aufgelöste Wiki-Ziele je Vergleichsform (fehlende Seiten fehlen). */
  resolved?: Record<string, WikiHit>;
  /** Klick auf einen Wiki-Verweis (Treffer oder null = Seite fehlt). */
  onWiki?: (target: string, hit: WikiHit | null) => void;
  /** Eingebettete Dateien (ADR-0070): Dateien des Eintrags (Bild- und Dateifelder), zugeordnet über den Dateinamen. */
  embeds?: { files: FileApi; refs: readonly FileRef[] };
}

/** Alle Wiki-Ziele eines Texts (für die Auflösung vor dem Zeichnen). */
export function wikiTargets(text: string): string[] {
  const out: string[] = [];
  walkBlocks(parseMarkdown(text), (n) => {
    if (n.t === 'wiki') out.push(n.target);
  });
  return out;
}

export function renderMarkdown(text: string, opts: RenderOptions = {}): HTMLElement {
  const root = el('div', 'md');
  root.append(...blocks(parseMarkdown(text), opts));
  return root;
}

function blocks(bs: readonly Block[], o: RenderOptions): Node[] {
  return bs.map((b): Node => {
    switch (b.t) {
      case 'heading': {
        // Überschriften im Eintrag beginnen bei h3 (h2 ist der Dialogtitel)
        const h = el(`h${Math.min(b.level + 2, 6)}` as 'h3');
        h.append(...inline(b.c, o));
        return h;
      }
      case 'para': {
        const p = el('p');
        p.append(...inline(b.c, o));
        return p;
      }
      case 'quote': {
        const q = el('blockquote');
        q.append(...blocks(b.c, o));
        return q;
      }
      case 'code': {
        const pre = el('pre');
        const code = el('code', undefined, b.v);
        if (b.lang) code.dataset.lang = b.lang;
        pre.append(code);
        return pre;
      }
      case 'hr':
        return el('hr');
      case 'list': {
        const l = b.ordered ? el('ol') : el('ul');
        if (b.ordered && b.start !== 1) (l as HTMLOListElement).start = b.start;
        for (const it of b.items) {
          const li = el('li');
          if (it.task !== null) {
            li.className = 'task';
            const c = el('input');
            c.type = 'checkbox';
            c.checked = it.task;
            c.disabled = true;
            c.setAttribute('aria-label', it.task ? __('erledigt') : __('offen'));
            li.append(c, ' ');
          }
          li.append(...inline(it.content, o), ...blocks(it.children, o));
          l.append(li);
        }
        return l;
      }
    }
  });
}

function inline(ns: readonly Inline[], o: RenderOptions): Node[] {
  return ns.map((n): Node => {
    switch (n.t) {
      case 'text':
        return document.createTextNode(n.v);
      case 'br':
        return el('br');
      case 'code':
        return el('code', undefined, n.v);
      case 'strong':
      case 'em':
      case 'del': {
        const e = el(n.t === 'strong' ? 'strong' : n.t === 'em' ? 'em' : 'del');
        e.append(...inline(n.c, o));
        return e;
      }
      case 'link': {
        const a = el('a');
        a.href = n.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.append(...inline(n.c, o));
        return a;
      }
      case 'wiki': {
        const hit = o.resolved?.[normalizeTitle(n.target)] ?? null;
        const a = el('a', `wiki-link${hit ? '' : ' missing'}`, n.label);
        a.href = '#';
        a.dataset.wikiTarget = n.target;
        a.title = hit ? __('Seite „{title}“ öffnen', { title: hit.label }) : __('Seite „{title}“ fehlt – anlegen', { title: n.target });
        a.addEventListener('click', (e) => {
          e.preventDefault();
          o.onWiki?.(n.target, hit);
        });
        return a;
      }
      case 'embed':
        return embed(n, o);
      case 'cite':
        return cite(n, o);
    }
  });
}

/** Zitat: „(Ahrens, 2017, S. 12; Bush, 1945)“ mit Link zur Quelle; nicht gefundene Schlüssel bleiben gekennzeichnet. */
function cite(n: Extract<Inline, { t: 'cite' }>, o: RenderOptions): Node {
  const hits = n.items.map((it) => o.cites?.[it.key.toLowerCase()] ?? null);
  const span = el('span', `cite${hits.every((h) => h) ? '' : ' missing'}`);
  span.dataset.role = 'cite';
  if (!hits.some((h) => h)) {
    span.textContent = n.raw;
    span.title = __('Quelle nicht gefunden – Zitierschlüssel in einer Literatur-App eintragen');
    return span;
  }
  span.append('(');
  n.items.forEach((it, i) => {
    if (i) span.append('; ');
    const hit = hits[i];
    const text = hit ? `${hit.short}${it.locator ? `, ${it.locator}` : ''}` : `@${it.key}${it.locator ? `, ${it.locator}` : ''}`;
    if (!hit) {
      const miss = el('span', 'cite-missing', text);
      miss.title = __('Quelle „{key}“ nicht gefunden', { key: it.key });
      span.append(miss);
      return;
    }
    const a = el('a', 'cite-link', text);
    a.href = '#';
    a.title = hit.title;
    a.dataset.citeKey = hit.key;
    a.addEventListener('click', (e) => {
      e.preventDefault();
      document.dispatchEvent(new CustomEvent(OPEN_RECORD_EVENT, { detail: { appId: hit.appId, tableId: hit.tableId, recordId: hit.recordId } }));
    });
    span.append(a);
  });
  span.append(')');
  return span;
}

/** Eingebettete Datei: Bild aus dem Eintrag als <img src="blob:…">, andere Datei als Knopf zum Betrachter, sonst Hinweis. */
function embed(n: Extract<Inline, { t: 'embed' }>, o: RenderOptions): Node {
  const want = embedName(n.target);
  const ref = o.embeds?.refs.find((r) => embedName(r.name) === want);
  if (!ref || !o.embeds) {
    const miss = el('span', 'md-embed missing', n.label);
    miss.dataset.embed = n.target;
    miss.title = __('„{name}“ ist keine Datei dieses Eintrags', { name: n.target });
    return miss;
  }
  const files = o.embeds.files;
  if (!isImageRef(ref)) {
    const b = el('button', 'md-embed file', `📎 ${n.label}`);
    b.type = 'button';
    b.dataset.embed = n.target;
    b.addEventListener('click', () => files.view(ref));
    return b;
  }
  const img = el('img', 'md-embed');
  img.alt = n.label;
  img.dataset.embed = n.target;
  img.loading = 'lazy';
  if (n.width) img.style.width = `${Math.min(n.width, 2000)}px`;
  img.addEventListener('click', () => files.view(ref));
  void files.url(ref).then((u) => {
    if (u) img.src = u;
    else img.replaceWith(el('span', 'md-embed missing', __('„{name}“ fehlt oder ist beschädigt', { name: ref.name })));
  });
  return img;
}
