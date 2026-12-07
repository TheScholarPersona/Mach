/**
 * Obsidian (ADR-0067): Einstellungen je Tabelle (Vault-Name, Ordner im Vault, Unterordner-Feld) und „In Obsidian öffnen“.
 * Die Einstellungen sind gerätebezogen (Name des Vaults auf diesem Gerät) und liegen deshalb im Browser, nicht in der App.
 */
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';
import type { RecordData } from '@forge/data-engine';
import { noteLayout, notePath } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { __ } from './i18n.ts';

export interface ObsidianSettings {
  /** Name des Vaults in Obsidian. */
  vault: string;
  /** Ordner im Vault, in den der Export entpackt wurde (leer = oberste Ebene). */
  base: string;
  /** Feld, nach dem Unterordner gebildet werden (Feld-ID, leer = keine). */
  folderField: string;
}

const key = (appId: string, tableId: string) => JSON.stringify(['cuong.obsidian', appId, tableId]);

export function loadObsidian(appId: string, tableId: string): ObsidianSettings | null {
  try {
    const raw = JSON.parse(localStorage.getItem(key(appId, tableId)) ?? 'null') as Partial<ObsidianSettings> | null;
    if (!raw || typeof raw !== 'object') return null;
    return { vault: String(raw.vault ?? ''), base: String(raw.base ?? ''), folderField: String(raw.folderField ?? '') };
  } catch {
    return null;
  }
}

export function saveObsidian(appId: string, tableId: string, s: ObsidianSettings): void {
  try {
    localStorage.setItem(key(appId, tableId), JSON.stringify(s));
  } catch {
    /* ohne Speicher gilt die Einstellung nur jetzt */
  }
}

/** Felder, die sich als Unterordner eignen: Text, Einfachauswahl, einfache Verknüpfung. */
export function folderCandidates(t: TableDef): FieldDef[] {
  const layout = noteLayout(t);
  return (layout?.props ?? []).filter((f) => f.type === 'text' || f.type === 'single_select' || (f.type === 'reference' && f.options?.multiple !== true));
}

/** Vorschlag ohne gespeicherte Einstellung: ein Feld namens Ordner/Bereich, sonst keines. */
export function defaultFolderField(t: TableDef): string {
  return folderCandidates(t).find((f) => ['ordner', 'folder', 'bereich'].includes(f.key.toLowerCase()))?.id ?? '';
}

/** Auswahlliste „Unterordner nach“ für Export und Import. */
export function folderSelect(t: TableDef, value: string): { box: HTMLElement; get(): string } {
  const box = el('label', 'field');
  const sel = el('select');
  sel.dataset.role = 'obsidian-folder-field';
  sel.setAttribute('aria-label', __('Unterordner nach'));
  const none = el('option', undefined, __('Keine Unterordner'));
  none.value = '';
  sel.append(none);
  for (const f of folderCandidates(t)) {
    const o = el('option', undefined, f.label);
    o.value = f.id;
    sel.append(o);
  }
  sel.value = folderCandidates(t).some((f) => f.id === value) ? value : '';
  box.append(el('span', 'field-label', __('Unterordner nach')), sel);
  return { box, get: () => sel.value };
}

/** Text-Eingabe für die Einstellungen (beschriftet, mindestens 24 px hoch durch die Formular-Stile). */
function textField(label: string, value: string, role: string): { box: HTMLElement; input: HTMLInputElement } {
  const box = el('label', 'field');
  const input = el('input');
  input.type = 'text';
  input.value = value;
  input.maxLength = 200;
  input.dataset.role = role;
  input.setAttribute('aria-label', label);
  box.append(el('span', 'field-label', label), input);
  return { box, input };
}

/** Eingaben für Vault und Ordner (im Export-Dialog und beim ersten „In Obsidian öffnen“). */
export function vaultFields(current: ObsidianSettings | null): { box: HTMLElement; read(): Pick<ObsidianSettings, 'vault' | 'base'> } {
  const box = el('div', 'form-grid');
  const vault = textField(__('Name des Vaults (für „In Obsidian öffnen“)'), current?.vault ?? '', 'obsidian-vault');
  const base = textField(__('Ordner im Vault (leer = oberste Ebene)'), current?.base ?? '', 'obsidian-base');
  box.append(vault.box, base.box);
  return { box, read: () => ({ vault: vault.input.value.trim(), base: base.input.value.trim().replace(/^\/+|\/+$/g, '') }) };
}

/** Dialog für die Einstellungen; null = abgebrochen. */
function askSettings(t: TableDef, current: ObsidianSettings | null, confirmLabel: string): Promise<ObsidianSettings | null> {
  return new Promise((resolve) => {
    const d = el('dialog', 'sheet');
    d.dataset.role = 'obsidian-settings';
    const form = el('form', 'form');
    form.noValidate = true;
    const fields = vaultFields(current);
    const folder = folderSelect(t, current?.folderField ?? defaultFolderField(t));
    const error = el('p', 'form-error');
    const actions = el('div', 'form-actions');
    const ok = el('button', 'primary', confirmLabel);
    ok.type = 'submit';
    let result: ObsidianSettings | null = null;
    actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => d.close()), ok);
    form.append(
      el('h2', undefined, 'Obsidian'),
      el('p', 'meta', __('Die Seiten von „{table}“ müssen als Markdown-Ordner exportiert und im Vault entpackt sein. Die Angaben gelten nur auf diesem Gerät.', { table: t.name })),
      fields.box, folder.box, error, actions,
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = fields.read();
      if (!v.vault) return void (error.textContent = __('Bitte den Namen des Vaults angeben, wie er in Obsidian erscheint.'));
      result = { ...v, folderField: folder.get() };
      d.close();
    });
    d.addEventListener('close', () => {
      d.remove();
      resolve(result);
    });
    d.append(form);
    document.body.append(d);
    d.showModal();
  });
}

/** obsidian://-Adresse einer Notiz. */
export function obsidianUrl(s: ObsidianSettings, path: string): string {
  const file = s.base ? `${s.base}/${path}` : path;
  return `obsidian://open?vault=${encodeURIComponent(s.vault)}&file=${encodeURIComponent(file)}`;
}

/** Wert des Unterordner-Felds eines Eintrags als Text (Auswahl als Bezeichnung, Verknüpfung als Name). */
async function folderValue(api: ForgeApi, appId: string, def: AppDefinition, t: TableDef, record: RecordData, fieldId: string): Promise<string | null> {
  const f = t.fields.find((x) => x.id === fieldId);
  const v = f ? record.values[f.id] : null;
  if (!f || v === null || v === undefined || v === '') return null;
  if (f.type === 'single_select') return f.options?.choices?.find((c) => c.id === v)?.label ?? null;
  if (f.type === 'reference' && typeof v === 'string') {
    const rel = (def.relations ?? []).find((r) => r.id === f.options?.relationId);
    const target = rel ? (rel.from.fieldId === f.id ? rel.to.tableId : rel.from.tableId) : null;
    return target ? ((await api.lookupLabels(appId, target, [v]))[v] ?? null) : null;
  }
  return typeof v === 'string' ? v : null;
}

/** Öffnet die Notiz des Eintrags in Obsidian; fragt beim ersten Mal nach Vault und Ordner. */
export async function openInObsidian(api: ForgeApi, appId: string, def: AppDefinition, t: TableDef, record: RecordData): Promise<void> {
  let s = loadObsidian(appId, t.id);
  if (!s?.vault) {
    s = await askSettings(t, s, __('Speichern und öffnen'));
    if (!s) return;
    saveObsidian(appId, t.id, s);
  }
  const title = String(record.values[t.primaryFieldId] ?? '').trim();
  if (!title) return void toast(__('Der Eintrag hat noch keinen Titel'), 'bad');
  const folder = s.folderField ? await folderValue(api, appId, def, t, record, s.folderField) : null;
  const url = obsidianUrl(s, notePath(title, folder));
  // Über einen Link öffnen – so übergibt Safari (auch auf iPhone/iPad) die Adresse an die Obsidian-App
  const a = el('a');
  a.href = url;
  a.rel = 'noopener';
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  toast(__('Öffne in Obsidian: {path}', { path: notePath(title, folder) }));
}

/** Einstellungen ändern (Knopf neben „In Obsidian öffnen“). */
export async function editObsidianSettings(appId: string, t: TableDef): Promise<void> {
  const s = await askSettings(t, loadObsidian(appId, t.id), __('Speichern'));
  if (s) saveObsidian(appId, t.id, s);
}
