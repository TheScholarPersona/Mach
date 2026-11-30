/**
 * Markdown-Anzeige (Stufe G1, ADR-0030): Syntaxbaum aus @forge/view-model → DOM-Knoten.
 * Nur textContent und erlaubte Attribute, nie innerHTML (Regel 4). Links nur http(s)/mailto (im Kern geprüft).
 */
import { normalizeTitle, parseMarkdown, walkBlocks, type Block, type Inline } from '@forge/view-model';
import { el } from './dom.ts';

export interface WikiHit {
  id: string;
  label: string;
}

export interface RenderOptions {
  /** Aufgelöste Wiki-Ziele je Vergleichsform (fehlende Seiten fehlen). */
  resolved?: Record<string, WikiHit>;
  /** Klick auf einen Wiki-Verweis (Treffer oder null = Seite fehlt). */
  onWiki?: (target: string, hit: WikiHit | null) => void;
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
            c.setAttribute('aria-label', it.task ? 'erledigt' : 'offen');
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
        a.title = hit ? `Seite „${hit.label}“ öffnen` : `Seite „${n.target}“ fehlt – anlegen`;
        a.addEventListener('click', (e) => {
          e.preventDefault();
          o.onWiki?.(n.target, hit);
        });
        return a;
      }
    }
  });
}
