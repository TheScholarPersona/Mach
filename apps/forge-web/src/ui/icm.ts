/**
 * ICM-Workflow (ADR-0075): Stage-Contracts eines Workflows als CONTEXT.md-Dateien ansehen, kopieren, als eine Markdown-Datei
 * speichern oder (Chrome/Edge) in einen Ordner schreiben. Gelesen wird nur über den Worker; Text nur über textContent.
 */
import type { IcmContracts } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { dialog } from './exchange.ts';
import { deliver } from './files.ts';
import { folderLinkSupported, pickFolder, writeFolderFiles, type FolderHandle } from './folder-link.ts';
import { __ } from './i18n.ts';

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(__('In die Zwischenablage kopiert'));
  } catch {
    toast(__('Kopieren nicht erlaubt – bitte den Text selbst markieren'), 'bad');
  }
}

/** Alle Dateien in einem Markdown-Text, jede mit Pfad und in einem Codeblock (~~~~, damit ``` im Inhalt erlaubt ist). */
export function contractsMarkdown(c: IcmContracts): string {
  const parts = [`# ${__('Stage-Contracts: {name}', { name: c.name })}`, ''];
  for (const f of c.files) parts.push(`## ${f.path}`, '', '~~~~markdown', f.text.trimEnd(), '~~~~', '');
  return parts.join('\n');
}

export async function openIcmDialog(api: ForgeApi, appId: string, workflowId: string): Promise<void> {
  const r = await api.icmContracts(appId, workflowId);
  if (!r.ok) return void toast(r.error.message, 'bad');
  const c = r.value;
  const { d, form } = dialog('icm-contracts');
  form.append(el('h2', undefined, __('Stage-Contracts')));
  form.append(el('p', 'meta', __('Ordner „{folder}“ mit {n} Dateien nach ICM: CONTEXT.md des Workflows und je Stage stages/NN_name/CONTEXT.md. Ein Agent liest zuerst den Workflow, dann nur die Stage, an der er arbeitet.', { folder: c.folder, n: c.files.length })));
  if (c.problems.length) {
    const box = el('div', 'icm-problems');
    box.dataset.role = 'icm-problems';
    box.append(el('p', 'form-error', __('Lücken, bei denen ein Agent raten müsste:')));
    const ul = el('ul');
    for (const p of c.problems) ul.append(el('li', undefined, p));
    box.append(ul);
    form.append(box);
  }
  const list = el('div', 'icm-files');
  for (const f of c.files) {
    const item = el('details', 'icm-file');
    item.dataset.path = f.path;
    const sum = el('summary');
    sum.append(el('code', undefined, f.path));
    const copy = button(__('Kopieren'), 'link-button', () => void copyText(f.text));
    copy.addEventListener('click', (e) => e.preventDefault());
    sum.append(' ', copy);
    const pre = el('pre', 'icm-text');
    pre.textContent = f.text;
    item.append(sum, pre);
    list.append(item);
  }
  (list.firstElementChild as HTMLDetailsElement | null)?.setAttribute('open', '');
  form.append(list);
  const status = el('p', 'meta');
  status.dataset.role = 'icm-status';
  status.setAttribute('aria-live', 'polite');
  form.append(status);
  const bar = el('div', 'actions');
  const copyAll = button(__('Alles als Markdown kopieren'), 'ghost', () => void copyText(contractsMarkdown(c)));
  const save = button(__('Speichern'), 'ghost', async () => {
    const fileName = `${c.folder}-stage-contracts.md`;
    const how = await deliver({ bytes: new TextEncoder().encode(contractsMarkdown(c)), fileName, mime: 'text/markdown' });
    if (how !== 'cancelled') toast(__('Gespeichert: {file}', { file: fileName }));
  });
  save.dataset.role = 'icm-save';
  bar.append(button(__('Schließen'), 'ghost', () => d.close()), copyAll, save);
  if (folderLinkSupported()) {
    let target: FolderHandle | null = null;
    let replace = false;
    const write = button(__('In Ordner schreiben …'), 'primary', async () => {
      target ??= await pickFolder();
      if (!target) return;
      try {
        const res = await writeFolderFiles(target, c.files, replace);
        if (res.conflicts.length && !replace) {
          replace = true;
          write.textContent = __('Ersetzen');
          status.textContent = __('{n} Dateien gibt es in „{folder}“ schon mit anderem Inhalt: {files}. „Ersetzen“ überschreibt sie; die übrigen sind geschrieben.', { n: res.conflicts.length, folder: target.name, files: res.conflicts.join(', ') });
          return;
        }
        replace = false;
        write.textContent = __('In Ordner schreiben …');
        status.textContent = __('In „{folder}“: {w} geschrieben, {u} unverändert.', { folder: target.name, w: res.written.length, u: res.unchanged.length });
      } catch (e) {
        status.textContent = (e as Error).message;
      }
    });
    write.dataset.role = 'icm-write';
    bar.append(write);
  }
  form.append(bar);
  form.addEventListener('submit', (e) => e.preventDefault());
  d.showModal();
}
