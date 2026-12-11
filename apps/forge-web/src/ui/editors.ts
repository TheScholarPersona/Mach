/**
 * Eingabefelder je Feldtyp. Eingaben werden mit den Codecs aus @forge/field-types gelesen (dieselben Regeln
 * wie Import und Kern), z. B. „1.234,56 €“ → 123456n.
 */
import { decodeFileRef, DEFAULT_MAX_FILE_MB, DEFAULT_MAX_FILES, fieldType, isMultiReference, type CanonicalValue, type FieldSpec } from '@forge/field-types';
import type { AppDefinition, FieldDef } from '@forge/definition';
import { forgeError, type Result } from '@forge/foundation';
import { button, el } from './dom.ts';
import { formatBytes, thumb, type FileApi } from './filestore.ts';
import { renderMarkdown, resolveCites, wikiTargets, type RenderOptions, type WikiHit } from './markdown.ts';
import { parseFrontmatter } from '@forge/app-service';
import { __ } from './i18n.ts';

export const LOCALE = 'de-DE';

export interface Editor {
  root: HTMLElement;
  read(): Result<CanonicalValue | null>;
  setError(message: string | null): void;
}

export const specOf = (f: FieldDef): FieldSpec => ({ type: f.type, options: f.options as FieldSpec['options'], validation: f.validation });

/** Rückwärtsseite einer Verknüpfung (wird abgefragt, nicht gespeichert). */
export const isInverse = (f: FieldDef, def: AppDefinition): boolean => (def.relations ?? []).some((r) => r.to.inverseFieldId === f.id);

/** Bearbeitbar? (Formeln ab 0.5; Systemfelder und Rückwärtsseiten nie.) */
export function isEditable(f: FieldDef, def?: AppDefinition): boolean {
  const m = fieldType(f.type);
  return m.supported && !m.system && !f.archived && !(def && isInverse(f, def));
}

export interface EditorExtras {
  /** Auswahlliste für Verknüpfungsfelder. */
  options?: { id: string; label: string }[];
  /** Anzeigename des aktuellen Werts, falls nicht in `options`. */
  currentLabel?: string;
  /** n:m (ADR-0057): Anzeigenamen der aktuell verknüpften Einträge, falls nicht in `options`. */
  currentLabels?: Record<string, string>;
  searchOptions?: (query: string) => Promise<{ id: string; label: string }[]>;
  /** Datei-/Bildfelder (Stufe F1b): Hochladen, Vorschau, Herunterladen. */
  files?: FileApi;
  /** Versionen öffnen (Stufe F2); ruft `apply` mit der gewählten Fassung auf. */
  versions?: (current: readonly string[], apply: (refs: string[]) => void) => void;
  /** Markdown-Felder (Stufe G1): Wiki-Verweise auflösen und öffnen. */
  wiki?: { resolve: (titles: string[]) => Promise<Record<string, WikiHit>>; open: (target: string, hit: WikiHit | null) => void };
  /** Markdown-Felder (ADR-0070): Dateien des Eintrags für eingebettete Bilder (![[bild.png]]), beim Zeichnen gelesen. */
  embeds?: Embeds;
}

export type Embeds = () => RenderOptions['embeds'];

const pad = (n: number) => String(n).padStart(2, '0');
function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

let uid = 0;

export function createEditor(f: FieldDef, value: CanonicalValue | null, extras: EditorExtras = {}): Editor {
  const spec = specOf(f);
  const m = fieldType(f.type);
  const id = `f${++uid}`;
  const root = el('div', 'field');
  const label = el('label', 'field-label', f.label + (f.required ? ' *' : ''));
  label.htmlFor = id;
  const error = el('div', 'field-error');
  error.id = `${id}-err`;
  error.setAttribute('aria-live', 'polite');
  let read: () => Result<CanonicalValue | null>;

  const textInput = (type: string, inputMode?: string, initial = value === null ? '' : m.format(value, spec, { locale: LOCALE })) => {
    const i = el('input');
    i.type = type;
    i.id = id;
    i.value = initial;
    if (inputMode) i.inputMode = inputMode;
    i.setAttribute('aria-describedby', error.id);
    i.autocomplete = 'off';
    return i;
  };

  switch (f.type) {
    case 'long_text': {
      if (f.options?.format === 'markdown') {
        read = markdownEditor(root, label, id, value === null ? '' : String(value), extras.wiki, (s) => m.parse(s, spec, { locale: LOCALE }), extras.embeds);
        break;
      }
      const t = el('textarea');
      t.id = id;
      t.rows = 4;
      t.value = value === null ? '' : String(value);
      root.append(label, t);
      read = () => m.parse(t.value, spec, { locale: LOCALE });
      break;
    }
    case 'boolean': {
      const c = el('input');
      c.type = 'checkbox';
      c.id = id;
      c.checked = value === true;
      const wrap = el('div', 'check');
      wrap.append(c, label);
      root.append(wrap);
      read = () => ({ ok: true, value: c.checked });
      break;
    }
    case 'reference': {
      if (isMultiReference(spec)) {
        read = multiReferenceEditor(root, f.label + (f.required ? ' *' : ''), (value as readonly string[] | null) ?? [], extras, (ids) => m.parse(ids, spec, { locale: LOCALE }));
        break;
      }
      const s = el('select');
      s.id = id;
      const none = el('option', undefined, '—');
      none.value = '';
      s.append(none);
      const opts = extras.options ?? [];
      if (value !== null && !opts.some((o) => o.id === value)) {
        const cur = el('option', undefined, extras.currentLabel ?? __('(aktueller Eintrag)'));
        cur.value = String(value);
        cur.selected = true;
        s.append(cur);
      }
      for (const o of opts) {
        const opt = el('option', undefined, o.label || __('(ohne Namen)'));
        opt.value = o.id;
        opt.selected = o.id === value;
        s.append(opt);
      }
      root.append(label, s);
      const searchOptions = extras.searchOptions;
      if (searchOptions) {
        const search = el('input');
        search.type = 'search';
        search.placeholder = __('Name oder weiteres Feld suchen');
        search.setAttribute('aria-label', f.label + ' durchsuchen');
        const status = el('small');
        status.setAttribute('role', 'status');
        let serial = 0;
        search.addEventListener('input', async () => {
          const request = ++serial;
          try {
            const hits = search.value.trim() ? await searchOptions(search.value) : opts;
            if (request !== serial) return;
            const selected = s.selectedOptions[0];
            const keep = s.value;
            s.replaceChildren(none);
            if (selected && keep && !hits.some(o => o.id === keep)) s.append(selected);
            for (const o of hits) s.append(new Option(o.label || __('(ohne Namen)'), o.id));
            s.value = keep;
            status.textContent = hits.length ? '' : __('Keine Treffer');
          } catch {
            if (request === serial) status.textContent = __('Suche fehlgeschlagen');
          }
        });
        root.append(search, status);
      }
      read = () => m.parse(s.value, spec, { locale: LOCALE });
      break;
    }
    case 'single_select': {
      const s = el('select');
      s.id = id;
      s.append(el('option', undefined, '—'));
      (s.options[0] as HTMLOptionElement).value = '';
      for (const ch of spec.options?.choices ?? []) {
        if (ch.archived && ch.id !== value) continue;
        const o = el('option', undefined, ch.label);
        o.value = ch.id;
        o.selected = ch.id === value;
        s.append(o);
      }
      root.append(label, s);
      read = () => m.parse(s.value, spec, { locale: LOCALE, allowArchivedChoices: true });
      break;
    }
    case 'multi_select': {
      const group = el('fieldset', 'multi');
      group.append(el('legend', 'field-label', f.label + (f.required ? ' *' : '')));
      const boxes: HTMLInputElement[] = [];
      const selected = new Set((value as string[] | null) ?? []);
      for (const ch of spec.options?.choices ?? []) {
        if (ch.archived && !selected.has(ch.id)) continue;
        const c = el('input');
        c.type = 'checkbox';
        c.value = ch.id;
        c.checked = selected.has(ch.id);
        const l = el('label', 'chip');
        l.append(c, document.createTextNode(ch.label));
        group.append(l);
        boxes.push(c);
      }
      root.append(group);
      read = () => m.parse(boxes.filter((b) => b.checked).map((b) => b.value), spec, { locale: LOCALE, allowArchivedChoices: true });
      break;
    }
    case 'date':
    case 'time': {
      const i = textInput(f.type, undefined, value === null ? '' : String(value));
      root.append(label, i);
      read = () => m.parse(i.value, spec, { locale: LOCALE });
      break;
    }
    case 'datetime': {
      const i = textInput('datetime-local', undefined, value === null ? '' : isoToLocalInput(String(value)));
      root.append(label, i);
      // datetime-local hat keine Zeitzone → als lokale Zeit des Geräts lesen, in UTC speichern.
      read = () => (i.value ? m.parse(new Date(i.value), spec, { locale: LOCALE }) : { ok: true, value: null });
      break;
    }
    case 'file':
    case 'image': {
      const files = extras.files;
      let refs: string[] = Array.isArray(value) ? [...(value as readonly string[])] : [];
      let busy = 0;
      const list = el('ul', 'file-list');
      const status = el('div', 'file-status');
      status.setAttribute('aria-live', 'polite');
      const render = () => {
        list.replaceChildren(
          ...refs.map((s, idx) => {
            const ref = decodeFileRef(s);
            const li = el('li', 'file-item');
            if (!ref) return li;
            if (files) li.append(thumb(files, ref));
            const meta = el('span', 'file-meta');
            meta.append(el('span', 'file-name', ref.name), el('span', 'file-size', formatBytes(ref.size)));
            li.append(meta);
            const acts = el('span', 'file-actions');
            if (files) {
              acts.append(button(__('Ansehen'), 'ghost small', () => files.view(ref), __('„{name}“ ansehen', { name: ref.name })));
              acts.append(button('↓', 'ghost small', async () => void ((await files.download(ref)) || setErr(__('Datei fehlt oder ist beschädigt'))), __('„{name}“ herunterladen', { name: ref.name })));
            }
            acts.append(
              button('✕', 'ghost small', () => {
                refs = refs.filter((_, k) => k !== idx);
                render();
              }, __('„{name}“ entfernen', { name: ref.name })),
            );
            li.append(acts);
            return li;
          }),
        );
      };
      const setErr = (msg: string) => {
        error.textContent = msg;
        root.classList.add('invalid');
      };
      const input = el('input');
      input.type = 'file';
      input.id = id;
      input.className = 'visually-hidden';
      input.tabIndex = -1; // bedient wird die Beschriftung „+ Foto hinzufügen“ (ein Tabulator-Halt)
      if (f.type === 'image') input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/avif';
      const maxFiles = typeof f.options?.maxFiles === 'number' ? f.options.maxFiles : DEFAULT_MAX_FILES;
      const maxBytes = (typeof f.options?.maxSizeMB === 'number' ? f.options.maxSizeMB : DEFAULT_MAX_FILE_MB) * 1024 * 1024;
      input.multiple = maxFiles > 1;
      const pick = el('label', 'button ghost file-pick', f.type === 'image' ? __('+ Foto hinzufügen') : __('+ Datei hinzufügen'));
      pick.htmlFor = id;
      pick.tabIndex = 0;
      pick.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          input.click();
        }
      });
      input.addEventListener('change', async () => {
        if (!files) return setErr(__('Dateiablage nicht verfügbar'));
        const chosen = [...(input.files ?? [])];
        input.value = '';
        error.textContent = '';
        root.classList.remove('invalid');
        for (const file of chosen) {
          if (refs.length >= maxFiles) {
            setErr((maxFiles === 1 ? __('Höchstens 1 Datei') : __('Höchstens {n} Dateien', { n: maxFiles })));
            break;
          }
          if (file.size > maxBytes) {
            setErr(__('„{name}“ ist größer als {mb} MB', { name: file.name, mb: Math.round(maxBytes / 1024 / 1024) }));
            continue;
          }
          busy++;
          status.textContent = __('Lade „{name}“ …', { name: file.name });
          const r = await files.put(file);
          busy--;
          status.textContent = busy ? status.textContent : '';
          if (!r.ok) setErr(r.error.message);
          else if (!refs.includes(r.value)) refs.push(r.value);
          render();
        }
      });
      const tools = el('div', 'file-tools');
      tools.append(pick);
      if (extras.versions) {
        const openVersions = extras.versions;
        tools.append(button(__('Versionen …'), 'ghost small', () => openVersions(refs, (next) => {
          refs = next;
          render();
        })));
      }
      root.append(label, list, tools, input, status);
      render();
      read = () => (busy ? { ok: false, error: forgeError('file.busy', __('Bitte warten, bis das Hochladen fertig ist')) } : m.parse(refs, spec, { locale: LOCALE }));
      break;
    }
    case 'integer':
    case 'decimal':
    case 'currency':
    case 'percent': {
      const i = textInput('text', f.type === 'integer' ? 'numeric' : 'decimal');
      i.classList.add('num');
      root.append(label, i);
      read = () => m.parse(i.value, spec, { locale: LOCALE });
      break;
    }
    default: {
      const type = f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : f.type === 'url' ? 'url' : 'text';
      const i = textInput(type, f.type === 'email' ? 'email' : f.type === 'phone' ? 'tel' : f.type === 'url' ? 'url' : undefined, value === null ? '' : String(value));
      root.append(label, i);
      read = () => m.parse(i.value, spec, { locale: LOCALE });
    }
  }
  if (f.description) root.append(el('div', 'field-help', f.description));
  root.append(error);
  return {
    root,
    read,
    setError(message) {
      error.textContent = message ?? '';
      root.classList.toggle('invalid', !!message);
    },
  };
}

/**
 * Markdown-Feld (Stufe G1): Umschalten zwischen Ansicht (gerendert, Wiki-Verweise anklickbar) und Bearbeiten.
 * Bestehender Inhalt startet in der Ansicht, leerer im Bearbeiten.
 */
function markdownEditor(root: HTMLElement, label: HTMLLabelElement, id: string, initial: string, wiki: EditorExtras['wiki'], parse: (s: string) => Result<CanonicalValue | null>, embeds?: Embeds): () => Result<CanonicalValue | null> {
  root.classList.add('md-field');
  const ta = el('textarea', 'md-input');
  ta.id = id;
  ta.rows = 12;
  ta.value = initial;
  ta.spellcheck = true;
  const view = el('div', 'md-view');
  view.tabIndex = -1;
  const help = el('p', 'field-help', __('Markdown: **fett**, *kursiv*, # Überschrift, - Liste, - [ ] Aufgabe, [[Seite]] verweist auf eine Seite.'));
  const toggle = el('div', 'md-toggle');
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', __('{label}: Darstellung', { label: label.textContent ?? '' }));
  const bView = button(__('Ansicht'), 'ghost small', () => show('view'));
  const bEdit = button(__('Bearbeiten'), 'ghost small', () => show('edit'));
  bView.dataset.role = 'md-view';
  bEdit.dataset.role = 'md-edit';
  toggle.append(bView, bEdit);
  const head = el('div', 'md-head');
  head.append(label, toggle);
  let seq = 0;
  async function draw() {
    const text = ta.value;
    const my = ++seq;
    const targets = wikiTargets(text);
    const resolved = wiki && targets.length ? await wiki.resolve(targets) : {};
    const cites = await resolveCites(text);
    if (my !== seq) return; // veraltet
    const emb = embeds?.();
    view.replaceChildren(text.trim() ? renderMarkdown(text, { resolved, cites, ...(wiki ? { onWiki: wiki.open } : {}), ...(emb ? { embeds: emb } : {}) }) : el('p', 'muted', __('Noch kein Inhalt.')));
  }
  function show(mode: 'view' | 'edit') {
    root.dataset.mode = mode;
    bView.setAttribute('aria-pressed', String(mode === 'view'));
    bEdit.setAttribute('aria-pressed', String(mode === 'edit'));
    ta.hidden = mode !== 'edit';
    help.hidden = mode !== 'edit';
    view.hidden = mode !== 'view';
    if (mode === 'view') void draw();
    else ta.focus();
  }
  root.append(head, view, ta, help);
  show(initial.trim() ? 'view' : 'edit');
  return () => parse(ta.value);
}

/**
 * n:m-Verknüpfung (ADR-0057): auswählbare Einträge als Chips, oben die gewählten. Ab 8 Einträgen filtert ein Suchfeld die Liste.
 * Verknüpfte Einträge außerhalb der Auswahlliste (z. B. sehr lange Listen) bleiben erhalten und stehen vorne.
 */
function multiReferenceEditor(root: HTMLElement, legend: string, selectedIds: readonly string[], extras: EditorExtras, parse: (ids: string[]) => Result<CanonicalValue | null>): () => Result<CanonicalValue | null> {
  const group = el('fieldset', 'multi multi-ref');
  group.append(el('legend', 'field-label', legend));
  const selected = new Set(selectedIds);
  const options = [...(extras.options ?? [])];
  for (const id of selectedIds) if (!options.some((o) => o.id === id)) options.unshift({ id, label: extras.currentLabels?.[id] ?? __('(verknüpfter Eintrag)') });
  const boxes: { box: HTMLInputElement; chip: HTMLLabelElement; text: string }[] = [];
  const list = el('div', 'chip-list');
  for (const o of options) {
    const c = el('input');
    c.type = 'checkbox';
    c.value = o.id;
    c.checked = selected.has(o.id);
    const l = el('label', 'chip');
    l.append(c, document.createTextNode(o.label || __('(ohne Namen)')));
    boxes.push({ box: c, chip: l, text: (o.label || '').toLowerCase() });
    list.append(l);
  }
  if (options.length >= 8) {
    const search = el('input');
    search.type = 'search';
    search.placeholder = __('Liste filtern');
    search.setAttribute('aria-label', __('{label} filtern', { label: legend.replace(/ \*$/, '') }));
    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      for (const b of boxes) b.chip.hidden = !!q && !b.box.checked && !b.text.includes(q);
    });
    group.append(search);
  }
  if (!options.length) list.append(el('span', 'meta', __('Noch keine Einträge zum Verknüpfen')));
  group.append(list);
  root.append(group);
  return () => parse(boxes.filter((b) => b.box.checked).map((b) => b.box.value));
}

/**
 * Seite als ein Markdown-Dokument (ADR-0063): YAML-Kopf für Eigenschaften, „# Titel“, Inhalt. Ansicht zeigt die Eigenschaften
 * als Liste und den Rest formatiert (Wiki-Verweise anklickbar); Bearbeiten ist ein einziges Textfeld.
 */
export function documentEditor(initial: string, wiki: EditorExtras['wiki'], startIn: 'view' | 'edit', embeds?: Embeds): { root: HTMLElement; read(): string; setError(message: string | null): void; focus(): void } {
  const root = el('div', 'field md-field doc-field');
  root.dataset.role = 'document';
  const ta = el('textarea', 'md-input doc-input');
  ta.id = 'doc-text';
  ta.rows = 20;
  ta.value = initial;
  ta.spellcheck = true;
  ta.dataset.role = 'document-text';
  const label = el('label', 'field-label', __('Seite (Markdown)'));
  label.htmlFor = ta.id;
  const view = el('div', 'md-view doc-view');
  view.tabIndex = -1;
  view.dataset.role = 'document-view';
  const help = el('p', 'field-help', __('Oben zwischen „---“ die Eigenschaften (z. B. „bereich: Projekt“, Listen als [a, b]), dann „# Titel“, darunter der Inhalt in Markdown. [[Seite]] verweist auf eine Seite.'));
  const error = el('p', 'field-error');
  error.setAttribute('role', 'alert');
  const toggle = el('div', 'md-toggle');
  toggle.setAttribute('role', 'group');
  toggle.setAttribute('aria-label', __('Seite: Darstellung'));
  const bView = button(__('Ansicht'), 'ghost small', () => show('view'));
  const bEdit = button(__('Bearbeiten'), 'ghost small', () => show('edit'));
  bView.dataset.role = 'md-view';
  bEdit.dataset.role = 'md-edit';
  toggle.append(bView, bEdit);
  const head = el('div', 'md-head');
  head.append(label, toggle);
  let seq = 0;
  async function draw() {
    const my = ++seq;
    const fm = parseFrontmatter(ta.value);
    const body = fm.ok ? fm.value.body : ta.value;
    const targets = wikiTargets(body);
    const resolved = wiki && targets.length ? await wiki.resolve(targets) : {};
    const cites = await resolveCites(body);
    if (my !== seq) return;
    const parts: Node[] = [];
    const props = fm.ok ? fm.value.entries.filter(([, v]) => v !== null && !(Array.isArray(v) && !v.length)) : [];
    if (props.length) {
      const dl = el('dl', 'doc-props');
      for (const [k, v] of props) dl.append(el('dt', undefined, k), el('dd', undefined, Array.isArray(v) ? v.join(', ') : String(v)));
      parts.push(dl);
    }
    if (!fm.ok) parts.push(el('p', 'form-error', fm.error.message));
    const emb = embeds?.();
    parts.push(body.trim() ? renderMarkdown(body, { resolved, cites, ...(wiki ? { onWiki: wiki.open } : {}), ...(emb ? { embeds: emb } : {}) }) : el('p', 'muted', __('Noch kein Inhalt.')));
    view.replaceChildren(...parts);
  }
  function show(mode: 'view' | 'edit') {
    root.dataset.mode = mode;
    bView.setAttribute('aria-pressed', String(mode === 'view'));
    bEdit.setAttribute('aria-pressed', String(mode === 'edit'));
    ta.hidden = mode !== 'edit';
    help.hidden = mode !== 'edit';
    view.hidden = mode !== 'view';
    if (mode === 'view') void draw();
    else ta.focus();
  }
  root.append(head, view, ta, help, error);
  show(startIn);
  return {
    root,
    read: () => ta.value,
    setError: (m) => {
      error.textContent = m ?? '';
      root.classList.toggle('invalid', !!m);
      if (m) show('edit');
    },
    focus: () => ta.focus(),
  };
}
