/**
 * Literatur-App (ADR-0073): BibTeX/RIS einlesen (mit Vorschau und Dubletten), Literaturverzeichnis (APA), BibTeX- und RIS-Export,
 * „Zitiert in“ im Eintrag einer Quelle. Gelesen und geschrieben wird nur über den Worker; Text nur über textContent.
 */
import type { BibImportResult, Run } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { dialog, radios } from './exchange.ts';
import { deliver, pickFile } from './files.ts';
import { __ } from './i18n.ts';
import { OPEN_RECORD_EVENT } from './markdown.ts';

export interface LiteratureContext {
  api: ForgeApi;
  appId: string;
  projects: { id: string; label: string }[];
  selected: () => string[];
  onImported: (txId: string | undefined, message: string) => Promise<void> | void;
}

const KIND: Record<string, string> = { book: __('Buch'), article: __('Artikel'), chapter: __('Kapitel'), web: __('Webseite'), thesis: __('Abschlussarbeit'), report: __('Bericht'), misc: __('Sonstiges') };

function projectSelect(projects: LiteratureContext['projects'], label: string, none: string): { box: HTMLElement; get(): string } {
  const box = el('div', 'field');
  const sel = el('select');
  sel.id = `bib-project-${Math.random().toString(36).slice(2, 8)}`;
  sel.append(new Option(none, ''));
  for (const p of projects) sel.append(new Option(p.label || __('(ohne Titel)'), p.id));
  const lab = el('label', 'field-label', label);
  lab.htmlFor = sel.id;
  box.append(lab, sel);
  return { box, get: () => sel.value };
}

async function copyText(text: string, area?: HTMLTextAreaElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(__('In die Zwischenablage kopiert'));
  } catch {
    if (area) {
      area.focus();
      area.select();
    }
    toast(__('Kopieren nicht erlaubt – der Text ist markiert, bitte selbst kopieren'), 'bad');
  }
}

/** „BibTeX/RIS …“: Datei wählen oder Text einfügen → Vorschau mit Dubletten → Einlesen (eine Transaktion, Rückgängig). */
export function openBibImportDialog(ctx: LiteratureContext): void {
  const { d, form } = dialog('bib-import');
  form.append(
    el('h2', undefined, __('Literatur einlesen (BibTeX, RIS)')),
    el('p', 'muted', __('Export aus Zotero, Citavi, Google Scholar oder einer Bibliothek: Datei wählen oder Text einfügen. Vorhandene Quellen (gleiche DOI, ISBN oder gleicher Titel und Jahr) werden übersprungen.')),
  );
  const area = el('textarea', 'bib-text');
  area.id = 'bib-import-text';
  area.rows = 8;
  area.spellcheck = false;
  area.placeholder = '@book{ahrens2017,\n  author = {Ahrens, Sönke},\n  title = {How to take smart notes},\n  year = {2017}\n}';
  const areaLabel = el('label', 'field-label', __('BibTeX oder RIS'));
  areaLabel.htmlFor = area.id;
  const areaBox = el('div', 'field');
  areaBox.append(areaLabel, area);
  const pick = button(__('Datei wählen …'), 'ghost', async () => {
    const f = await pickFile('.bib,.ris,.txt,.bibtex,text/plain');
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) return toast(__('Datei größer als 10 MB'), 'bad');
    area.value = await f.text();
    void preview();
  });
  pick.dataset.role = 'bib-pick';
  const project = projectSelect(ctx.projects, __('Neue Quellen dem Projekt zuordnen'), __('kein Projekt'));
  const result = el('div', 'bib-preview');
  result.dataset.role = 'bib-preview';
  form.append(areaBox, pick, ...(ctx.projects.length ? [project.box] : []), result);

  let last: BibImportResult | null = null;
  const showPreview = (r: BibImportResult) => {
    const parts: Node[] = [el('p', 'meta', __('{total} Einträge ({format}): {neu} neu, {dup} schon vorhanden', { total: r.total, format: r.format === 'ris' ? 'RIS' : 'BibTeX', neu: r.total - r.duplicates, dup: r.duplicates }))];
    const ul = el('ul', 'bib-list');
    for (const it of r.items.slice(0, 200)) {
      const li = el('li', it.duplicateOf ? 'dup' : 'new');
      li.append(el('strong', undefined, it.title), el('span', 'meta', ` · ${[it.authors, it.year ?? __('o. J.'), KIND[it.kind] ?? it.kind].filter(Boolean).join(' · ')}`));
      li.append(el('span', 'tag', it.duplicateOf ? __('vorhanden') : `[@${it.key}]`));
      ul.append(li);
    }
    parts.push(ul);
    if (r.items.length < r.total) parts.push(el('p', 'meta', __('… und {n} weitere', { n: r.total - r.items.length })));
    if (r.problems.length) {
      const pl = el('ul', 'problem-list');
      for (const p of r.problems.slice(0, 20)) pl.append(el('li', undefined, p));
      parts.push(el('p', 'meta', __('Nicht lesbar:')), pl);
    }
    result.replaceChildren(...parts);
  };
  const preview = async () => {
    if (!area.value.trim()) return void result.replaceChildren();
    const r = await ctx.api.importBibliography(ctx.appId, { text: area.value, apply: false });
    if (!r.ok) {
      last = null;
      return void result.replaceChildren(el('p', 'form-error', r.error.message));
    }
    last = r.value;
    showPreview(r.value);
  };
  const bar = el('div', 'actions');
  const previewBtn = button(__('Vorschau'), 'ghost', () => void preview());
  previewBtn.dataset.role = 'bib-preview-run';
  const apply = button(__('Einlesen'), 'primary', async () => {
    if (!last) await preview();
    if (!last) return;
    if (last.total === last.duplicates) return toast(__('Alle Einträge sind schon vorhanden'), 'bad');
    const p = project.get();
    const r = await ctx.api.importBibliography(ctx.appId, { text: area.value, apply: true, ...(p ? { projectId: p } : {}) });
    if (!r.ok) return toast(r.error.message, 'bad');
    if (!r.value.executed) return void result.replaceChildren(el('p', 'form-error', r.value.errors.join(' · ')));
    d.close();
    await ctx.onImported(r.value.txId, __('{n} Quellen eingelesen ({dup} schon vorhanden, {p} neue Personen)', { n: r.value.created, dup: r.value.duplicates, p: r.value.newPersons }));
  });
  apply.dataset.role = 'bib-apply';
  bar.append(button(__('Abbrechen'), 'ghost', () => d.close()), previewBtn, apply);
  form.append(bar);
  form.addEventListener('submit', (e) => e.preventDefault());
  d.showModal();
  area.focus();
}

function runsNode(runs: readonly Run[]): HTMLElement {
  const p = el('p', 'bib-entry');
  for (const r of runs) p.append(r.italic ? el('em', undefined, r.text) : document.createTextNode(r.text));
  return p;
}

type Fmt = 'apa' | 'bibtex' | 'ris';
type Scope = 'selected' | 'project' | 'all';

/** „Literaturverzeichnis …“: Umfang und Format wählen, Vorschau, kopieren oder speichern. */
export function openBibExportDialog(ctx: LiteratureContext): void {
  const { d, form } = dialog('bib-export');
  const n = ctx.selected().length;
  form.append(el('h2', undefined, __('Literaturverzeichnis')));
  const fmt = radios<Fmt>('bib-fmt', __('Format'), [['apa', __('Literaturverzeichnis (APA, deutsch) – zum Einfügen in Texte')], ['bibtex', __('BibTeX (.bib) – für LaTeX, Pandoc, Zotero')], ['ris', __('RIS (.ris) – für Citavi, Zotero, EndNote')]], 'apa');
  const scope = radios<Scope>('bib-scope', __('Umfang'), [['selected', __('Markierte Quellen ({n})', { n }), n === 0], ['project', __('Quellen eines Projekts'), !ctx.projects.length], ['all', __('Alle Quellen')]], n ? 'selected' : 'all');
  const project = projectSelect(ctx.projects, __('Projekt'), __('bitte wählen'));
  project.box.hidden = true;
  const out = el('div', 'bib-output');
  out.dataset.role = 'bib-output';
  const area = el('textarea', 'bib-text');
  area.rows = 10;
  area.readOnly = true;
  area.spellcheck = false;
  area.setAttribute('aria-label', __('Ergebnis'));
  form.append(fmt.box, scope.box, project.box, out);
  let text = '';
  let markdown = '';
  const render = async () => {
    project.box.hidden = scope.get() !== 'project';
    const s = scope.get();
    const input = { format: fmt.get(), ...(s === 'selected' ? { recordIds: ctx.selected() } : {}), ...(s === 'project' && project.get() ? { projectId: project.get() } : {}) };
    if (s === 'project' && !project.get()) {
      text = '';
      return void out.replaceChildren(el('p', 'muted', __('Bitte ein Projekt wählen.')));
    }
    const r = await ctx.api.exportBibliography(ctx.appId, input);
    if (!r.ok) return void out.replaceChildren(el('p', 'form-error', r.error.message));
    text = r.value.text;
    markdown = r.value.markdown ?? r.value.text;
    const parts: Node[] = [el('p', 'meta', r.value.count === 1 ? __('1 Quelle') : __('{n} Quellen', { n: r.value.count }))];
    if (r.value.missingKeys) parts.push(el('p', 'meta', __('{n} Quellen ohne Zitierschlüssel – im Export vorgeschlagen, in CUONG OS nicht gespeichert.', { n: r.value.missingKeys })));
    if (r.value.entries) {
      const list = el('div', 'bib-apa');
      list.dataset.role = 'bib-apa';
      for (const runs of r.value.entries) list.append(runsNode(runs));
      parts.push(list);
    } else {
      area.value = text;
      parts.push(area);
    }
    out.replaceChildren(...parts);
  };
  form.addEventListener('change', () => void render());
  const bar = el('div', 'actions');
  const copy = button(__('Kopieren'), 'primary', () => void copyText(text, fmt.get() === 'apa' ? undefined : area));
  copy.dataset.role = 'bib-copy';
  const copyMd = button(__('Als Markdown kopieren'), 'ghost', () => void copyText(markdown));
  const save = button(__('Speichern'), 'ghost', async () => {
    const f = fmt.get();
    const fileName = f === 'bibtex' ? 'literatur.bib' : f === 'ris' ? 'literatur.ris' : 'literaturverzeichnis.md';
    const body = f === 'apa' ? `# ${__('Literaturverzeichnis')}\n\n${markdown}\n` : text;
    const how = await deliver({ bytes: new TextEncoder().encode(body), fileName, mime: f === 'apa' ? 'text/markdown' : f === 'bibtex' ? 'application/x-bibtex' : 'application/x-research-info-systems' });
    if (how !== 'cancelled') toast(__('Gespeichert: {file}', { file: fileName }));
  });
  save.dataset.role = 'bib-save';
  bar.append(button(__('Schließen'), 'ghost', () => d.close()), copyMd, save, copy);
  form.append(bar);
  form.addEventListener('submit', (e) => e.preventDefault());
  d.showModal();
  void render();
}

/** Im Eintrag einer Quelle: wie zitieren, und wo sie schon zitiert wird (Seiten aus allen Apps). */
export function citeUsagesBox(api: ForgeApi, appId: string, recordId: string, key: string): HTMLElement {
  const box = el('div', 'field related cite-usages');
  box.dataset.role = 'cite-usages';
  box.append(el('span', 'field-label', __('Zitiert in')));
  const list = el('p', 'related-list', '…');
  box.append(list);
  if (key) {
    const how = el('p', 'meta');
    how.append(__('Zitieren im Markdown: '), el('code', undefined, `[@${key}]`), ' ', button(__('Kopieren'), 'link-button', () => void copyText(`[@${key}]`)));
    box.append(how);
  }
  void api.citeUsages(appId, recordId).then((us) => {
    if (!key) return void (list.textContent = __('Ohne Zitierschlüssel kann die Quelle nicht zitiert werden.'));
    if (!us.length) return void (list.textContent = __('Noch nirgends zitiert.'));
    list.replaceChildren(
      ...us.flatMap((u, i) => [
        ...(i ? [document.createTextNode(', ')] : []),
        button(`${u.label || __('(ohne Titel)')} (${u.appName})`, 'link-button', () => document.dispatchEvent(new CustomEvent(OPEN_RECORD_EVENT, { detail: { appId: u.appId, tableId: u.tableId, recordId: u.recordId } }))),
      ]),
    );
  });
  return box;
}
