/**
 * Dateibetrachter und Versionen (Stufe F2).
 * Bilder als <img>, Textdateien als Text (textContent, nie HTML). PDFs und andere Formate: Öffnen über den Teilen-Dialog
 * bzw. Download im Systembetrachter – eine Anzeige in der App würde die CSP lockern oder eine große Bibliothek erfordern (ADR-0028).
 */
import { decodeFileRef, type FileRef } from '@forge/field-types';
import type { FieldVersion } from '@forge/data-engine';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { deliver } from './files.ts';
import { formatBytes, isImageRef, thumb, type FileApi } from './filestore.ts';
import { __ } from './i18n.ts';

const TEXT_MIME = /^(text\/(plain|csv|markdown|tab-separated-values)|application\/json)$/;
const TEXT_EXT = /\.(txt|csv|tsv|md|markdown|json|log)$/i;
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const LOCALE = 'de-DE';

function overlay(): HTMLDialogElement {
  const d = el('dialog', 'sheet viewer');
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  return d;
}

export async function openViewer(api: ForgeApi, files: FileApi, ref: FileRef): Promise<void> {
  const d = overlay();
  const head = el('div', 'viewer-head');
  head.append(el('h2', undefined, ref.name), el('span', 'meta', `${formatBytes(ref.size)} · ${ref.mime}`));
  const body = el('div', 'viewer-body');
  const actions = el('div', 'form-actions');
  const open = async () => {
    const bytes = await api.getFile(ref.sha256);
    if (!bytes) return toast(__('Datei fehlt oder ist beschädigt'), 'bad');
    await deliver({ bytes, fileName: ref.name, mime: ref.mime });
  };
  actions.append(button(__('Schließen'), 'ghost', () => d.close()), el('span', 'spacer'), button(__('Herunterladen'), 'ghost', () => files.download(ref)), button(__('Öffnen / Teilen'), 'primary', open));
  d.append(head, body, actions);
  d.showModal();

  if (isImageRef(ref)) {
    const u = await files.url(ref);
    if (!u) return void body.append(el('p', 'form-error', __('Datei fehlt oder ist beschädigt.')));
    const img = el('img', 'viewer-img');
    img.src = u;
    img.alt = ref.name;
    body.append(img);
    return;
  }
  if ((TEXT_MIME.test(ref.mime) || TEXT_EXT.test(ref.name)) && ref.size <= MAX_TEXT_BYTES) {
    const bytes = await api.getFile(ref.sha256);
    if (!bytes) return void body.append(el('p', 'form-error', __('Datei fehlt oder ist beschädigt.')));
    body.append(el('pre', 'viewer-text', new TextDecoder('utf-8').decode(bytes)));
    return;
  }
  body.append(
    el('div', 'viewer-none', ref.mime === 'application/pdf'
      ? __('PDF-Dateien öffnen sich im Systembetrachter („Öffnen / Teilen“). Auf iPhone/iPad erscheint die Vorschau direkt im Teilen-Dialog.')
      : __('Für dieses Format gibt es keine Vorschau in CUONG OS. „Öffnen / Teilen“ übergibt die Datei an eine passende App.')),
  );
}

/** Versionen eines Datei-/Bildfelds; „Übernehmen“ setzt die Fassung ins Formular (gespeichert wird mit „Speichern“). */
export async function openVersions(api: ForgeApi, files: FileApi, label: string, history: FieldVersion[], current: readonly string[], apply: (refs: string[]) => void): Promise<void> {
  const d = overlay();
  d.append(el('h2', undefined, __('Versionen: {label}', { label })));
  const list = el('ol', 'version-list');
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  history.forEach((v, i) => {
    const li = el('li', 'version');
    const when = v.at ? new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v.at)) : '';
    const head = el('div', 'version-head');
    head.append(el('strong', undefined, i === 0 ? __('{when} (neueste)', { when }) : when), el('span', 'meta', (v.kind === 'record.insert' ? __('angelegt von {who}', { who: v.actor.replace(/^user:/, '') }) : __('geändert von {who}', { who: v.actor.replace(/^user:/, '') }))));
    li.append(head);
    const refs = v.refs.map((s) => decodeFileRef(s)).filter((x): x is FileRef => !!x);
    if (!refs.length) li.append(el('p', 'meta', __('(Feld geleert)')));
    for (const r of refs) {
      const row = el('div', 'version-file');
      row.append(thumb(files, r, 'thumb small'), el('span', 'file-name', r.name), el('span', 'file-size', formatBytes(r.size)), button(__('Ansehen'), 'ghost small', () => openViewer(api, files, r)));
      li.append(row);
    }
    if (same(v.refs, current)) li.append(el('span', 'tag', __('aktuell im Formular')));
    else
      li.append(
        button(__('Diese Version übernehmen'), 'ghost small', () => {
          apply([...v.refs]);
          d.close();
          toast(__('Version übernommen – mit „Speichern“ bestätigen'));
        }),
      );
    list.append(li);
  });
  if (!history.length) list.append(el('p', 'meta', __('Noch keine Versionen.')));
  const actions = el('div', 'form-actions');
  actions.append(el('span', 'spacer'), button(__('Schließen'), 'ghost', () => d.close()));
  d.append(list, actions);
  d.showModal();
}
