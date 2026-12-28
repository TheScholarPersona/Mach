/**
 * KI-Assistent mit Quellen (ADR-0091): Fragen an die eigenen Daten über die lokale KI (ADR-0076).
 * Schritt 1 sucht passende Einträge und zeigt, was gesendet würde; Schritt 2 sendet nur die angehakten.
 * Die Antwort erscheint mit anklickbaren Quellenverweisen. Nichts wird gespeichert oder geändert; Texte nur über textContent.
 */
import type { AssistantAnswer, AssistantSource } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { __ } from './i18n.ts';
import type { NexusTarget } from './nexus.ts';
import { pageHead } from './motif.ts';

/** Frage und App bleiben bis zum Neuladen erhalten. */
const state = { question: '', appId: '' };

export async function renderAssistantPage(root: HTMLElement, api: ForgeApi, nav: { open: (t: NexusTarget) => void; integrations: () => void }): Promise<void> {
  const [ai, apps] = await Promise.all([api.localAiSettings(), api.listApps()]);
  const page = el('div', 'timeline-page assistant-page');
  page.dataset.role = 'assistant-page';
  const head = pageHead('timeline-head');
  head.append(
    el('p', 'eyebrow', __('Arbeitsbereich · Assistent')),
    el('h1', 'page-title', __('Assistent')),
    el('p', 'muted', __('Fragen an die eigenen Daten – beantwortet von der lokalen KI, mit Belegen. Gesendet wird nur, was Sie anhaken.')),
  );
  page.append(head);
  if (!ai.enabled) {
    const off = el('div', 'notice assistant-off');
    off.dataset.role = 'assistant-off';
    off.append(el('p', undefined, __('Die lokale KI ist ausgeschaltet. Quellen lassen sich trotzdem suchen; zum Fragen LM Studio oder Ollama unter „Integrationen → Lokale KI“ einrichten.')), button(__('Lokale KI einrichten'), 'ghost small', nav.integrations));
    page.append(off);
  }

  const form = el('form', 'assistant-form');
  form.noValidate = true;
  const q = el('textarea');
  q.rows = 3;
  q.maxLength = 2000;
  q.placeholder = __('z. B. Wann endet der Mietvertrag? Was haben wir mit Anna besprochen?');
  q.setAttribute('aria-label', __('Frage an den Assistenten'));
  q.dataset.role = 'assistant-question';
  q.value = state.question;
  const row = el('div', 'assistant-row');
  const appSel = el('select');
  appSel.setAttribute('aria-label', __('Suchen in'));
  appSel.dataset.role = 'assistant-app';
  appSel.append(new Option(__('Alle Apps'), ''), ...apps.map((a) => new Option(a.name, a.id, false, a.id === state.appId)));
  const find = el('button', 'primary small');
  find.type = 'submit';
  find.textContent = __('Quellen suchen');
  find.dataset.role = 'assistant-search';
  row.append(appSel, find);
  form.append(q, row);
  const sourcesBox = el('section', 'assistant-sources');
  sourcesBox.dataset.role = 'assistant-sources';
  const answerBox = el('section', 'assistant-answer');
  answerBox.dataset.role = 'assistant-answer';
  page.append(form, sourcesBox, answerBox);
  root.replaceChildren(page);

  const target = (s: AssistantSource): { appId: string; tableId: string; recordId: string } => ({ appId: s.appId, tableId: s.tableId, recordId: s.recordId });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    state.question = q.value;
    state.appId = appSel.value;
    find.disabled = true;
    const r = await api.assistantSources(q.value, appSel.value ? [appSel.value] : undefined);
    find.disabled = false;
    answerBox.replaceChildren();
    sourcesBox.replaceChildren();
    if (!r.ok) return void toast(r.error.message, 'bad');
    showSources(r.value.sources, r.value.terms);
  });

  function showSources(sources: AssistantSource[], terms: string[]): void {
    sourcesBox.append(el('h2', undefined, __('Quellen')));
    if (!sources.length) {
      sourcesBox.append(el('p', 'meta', terms.length ? __('Keine passenden Einträge für: {terms}. Andere Wörter versuchen oder die App wechseln.', { terms: terms.join(', ') }) : __('Die Frage enthält keine Suchbegriffe – bitte genauer fragen.')));
      return;
    }
    sourcesBox.append(el('p', 'meta', __('Nur angehakte Einträge gehen an die lokale KI ({url}). Gesucht wurde nach: {terms}.', { url: ai.url, terms: terms.join(', ') })));
    const ul = el('ul', 'due-list');
    const boxes: { cb: HTMLInputElement; s: AssistantSource }[] = [];
    for (const s of sources) {
      const li = el('li', 'assistant-source');
      li.dataset.role = 'assistant-source';
      li.dataset.recordId = s.recordId;
      const lab = el('label', 'check');
      const cb = el('input');
      cb.type = 'checkbox';
      cb.checked = true;
      cb.setAttribute('aria-label', __('Senden: {title}', { title: s.title }));
      lab.append(cb, el('strong', undefined, ` ${s.title}`), el('span', 'meta', ` · ${s.tableName} · ${s.appName}`));
      const det = el('details');
      det.append(el('summary', undefined, __('Gesendeter Text')), el('pre', 'assistant-excerpt', s.text || __('(keine Felder)')));
      li.append(lab, det);
      ul.append(li);
      boxes.push({ cb, s });
    }
    const ask = button(__('Fragen'), 'primary', async () => {
      const picks = boxes.filter((b) => b.cb.checked).map((b) => target(b.s));
      ask.disabled = true;
      answerBox.replaceChildren(el('p', 'meta', __('Die lokale KI antwortet … Das kann bei großen Modellen eine Minute dauern.')));
      const r = await api.askAssistant(q.value, picks);
      ask.disabled = !ai.enabled;
      answerBox.replaceChildren();
      if (!r.ok) return void answerBox.append(el('p', 'form-error', r.error.message));
      showAnswer(r.value);
    });
    ask.dataset.role = 'assistant-ask';
    ask.disabled = !ai.enabled;
    sourcesBox.append(ul, ask);
  }

  function showAnswer(a: AssistantAnswer): void {
    answerBox.append(el('h2', undefined, __('Antwort')));
    const text = el('div', 'assistant-text');
    text.dataset.role = 'assistant-text';
    for (const p of a.parts) {
      if ('text' in p) {
        text.append(document.createTextNode(p.text));
        continue;
      }
      const s = a.sources[p.cite - 1]!;
      const c = button(`[${p.cite}]`, 'cite', () => nav.open(target(s)), __('Quelle {n}: {title}', { n: p.cite, title: s.title }));
      c.dataset.role = 'assistant-cite';
      text.append(c);
    }
    answerBox.append(text);
    answerBox.append(el('p', 'meta', __('{model} · belegt mit {n} von {m} Quellen', { model: a.model, n: a.cited.length, m: a.sources.length })));
    if (!a.cited.length) answerBox.append(el('p', 'notice', __('Die Antwort nennt keine Quelle – bitte selbst prüfen.')));
    if (a.unknown.length) answerBox.append(el('p', 'notice', __('Die Antwort verweist auf Quellen, die nicht gesendet wurden: {list}', { list: a.unknown.map((n) => `[${n}]`).join(' ') })));
    if (a.truncated) answerBox.append(el('p', 'notice', __('Die Antwort wurde wegen der Längengrenze des Modells abgeschnitten.')));
    const ol = el('ol', 'assistant-list');
    for (const s of a.sources) {
      const li = el('li');
      const b = el('button', 'link');
      b.type = 'button';
      b.textContent = `${s.title} · ${s.tableName} · ${s.appName}`;
      b.dataset.role = 'assistant-source-link';
      b.addEventListener('click', () => nav.open(target(s)));
      li.append(b);
      ol.append(li);
    }
    answerBox.append(ol);
  }
}
