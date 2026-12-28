/**
 * Dokumente zentral (ADR-0090): alle Dateien aus den Datei- und Bildfeldern aller Apps an einem Ort –
 * Suche nach Dateiname oder Eintrag, Filter nach Art und App, Vorschau im vorhandenen Betrachter (ADR-0028), Eintrag öffnen.
 * Nur lesen; Texte nur über textContent.
 */
import type { DocKind, DocumentItem, DocumentOverview } from '@forge/app-service';
import { decodeFileRef } from '@forge/field-types';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el } from './dom.ts';
import { createFileApi, formatBytes, thumb } from './filestore.ts';
import { __ } from './i18n.ts';
import { icon } from './icons.ts';
import type { NexusTarget } from './nexus.ts';
import { pageHead } from './motif.ts';

const LOCALE = 'de-DE';
const KINDS: [DocKind | '', string][] = [
  ['', __('Alle')],
  ['image', __('Bilder')],
  ['pdf', __('PDF')],
  ['text', __('Text')],
  ['office', __('Office')],
  ['other', __('Andere')],
];

/** Suche, Art und App bleiben bis zum Neuladen erhalten. */
const state: { text: string; kind: DocKind | ''; appId: string } = { text: '', kind: '', appId: '' };

export async function renderDocumentsPage(root: HTMLElement, api: ForgeApi, open: (t: NexusTarget) => void): Promise<void> {
  const files = createFileApi(api);
  const page = el('div', 'timeline-page documents-page');
  page.dataset.role = 'documents-page';
  const head = pageHead('timeline-head');
  head.append(
    el('p', 'eyebrow', __('Arbeitsbereich · Dokumente')),
    el('h1', 'page-title', __('Dokumente')),
    el('p', 'muted', __('Alle Dateien und Bilder aus allen Apps – nach Name oder Eintrag suchen, nach Art filtern, ansehen.')),
  );
  const tools = el('div', 'timeline-filters docs-tools');
  const search = el('input');
  search.type = 'search';
  search.placeholder = __('Dateiname oder Eintrag …');
  search.setAttribute('aria-label', __('Dokumente durchsuchen'));
  search.dataset.role = 'docs-search';
  search.value = state.text;
  const kinds = el('div', 'docs-kinds');
  kinds.setAttribute('role', 'group');
  kinds.setAttribute('aria-label', __('Dateiart'));
  const appSel = el('select');
  appSel.setAttribute('aria-label', __('App'));
  appSel.dataset.role = 'docs-app';
  tools.append(search, kinds, appSel);
  const summary = el('p', 'meta docs-summary');
  summary.dataset.role = 'docs-summary';
  const body = el('div', 'docs-body');
  page.append(head, tools, summary, body);
  root.replaceChildren(page);

  let seq = 0;
  const refresh = async (): Promise<void> => {
    const mine = ++seq;
    const r = await api.documents({ text: state.text, kind: state.kind, appId: state.appId });
    if (mine !== seq) return; // eine neuere Suche läuft
    body.replaceChildren();
    if (!r.ok) {
      summary.textContent = '';
      body.append(el('p', 'form-error', r.error.message));
      return;
    }
    paint(r.value);
  };

  function paint(o: DocumentOverview): void {
    // Arten mit Anzahl
    kinds.replaceChildren(
      ...KINDS.map(([k, label]) => {
        const n = k ? o.kinds[k] : Object.values(o.kinds).reduce((s, x) => s + x, 0);
        const b = button(`${label} ${n}`, `ghost small docs-kind${state.kind === k ? ' active' : ''}`, () => {
          state.kind = k;
          void refresh();
        });
        b.dataset.role = 'docs-kind';
        b.dataset.kind = k || 'all';
        b.setAttribute('aria-pressed', String(state.kind === k));
        return b;
      }),
    );
    // Apps
    if (state.appId && !o.apps.some((a) => a.appId === state.appId)) state.appId = '';
    appSel.replaceChildren(new Option(__('Alle Apps'), ''), ...o.apps.map((a) => new Option(`${a.appName} (${a.count})`, a.appId, false, a.appId === state.appId)));
    appSel.hidden = o.apps.length < 2;

    summary.textContent = __('{n} Dateien · {size} insgesamt', { n: o.files, size: formatBytes(o.bytes) });
    if (!o.files) {
      body.append(el('p', 'meta', __('Noch keine Dateien. Dateien und Bilder aus Datei- und Bildfeldern aller Apps erscheinen hier – etwa aus dem Dokumententresor.')));
      return;
    }
    if (!o.items.length) {
      body.append(el('p', 'meta', __('Keine Datei passt zur Suche.')));
      return;
    }
    const ul = el('ul', 'due-list docs-list');
    for (const d of o.items) ul.append(row(d));
    body.append(ul);
    if (o.truncated) body.append(el('p', 'meta', __('Es gibt weitere Dateien – nur die ersten werden gezeigt. Die Suche grenzt ein.')));
  }

  function row(d: DocumentItem): HTMLElement {
    const ref = decodeFileRef(d.ref)!;
    const li = el('li', 'due-item doc-item');
    li.dataset.role = 'doc-item';
    li.dataset.kind = d.kind;
    const view = el('button', 'recent doc-view');
    view.type = 'button';
    view.title = __('Ansehen: {name}', { name: d.name });
    const text = el('span', 'doc-text');
    const when = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(d.updatedAt));
    text.append(el('span', 'recent-title', d.name), el('span', 'recent-meta', [formatBytes(d.size), d.label, `${d.tableName} · ${d.appName}`, when].join(' · ')));
    view.append(thumb(files, ref, 'thumb small'), text);
    view.addEventListener('click', () => files.view(ref));
    const go = button('', 'ghost small doc-open', () => open({ appId: d.appId, tableId: d.tableId, recordId: d.recordId }), __('Eintrag öffnen: {title}', { title: d.label }));
    go.dataset.role = 'doc-open-record';
    go.append(icon('chevron'));
    li.append(view, go);
    return li;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.text = search.value.slice(0, 200);
      void refresh();
    }, 200);
  });
  appSel.addEventListener('change', () => {
    state.appId = appSel.value;
    void refresh();
  });
  await refresh();
}
