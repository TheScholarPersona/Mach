/**
 * Mehrfachbearbeitung (Stufe M1, ADR-0050): markierte Einträge gemeinsam ändern – Feld setzen oder leeren,
 * in den Papierkorb legen, wiederherstellen. Die Vorschau läuft bei jeder Änderung im Dialog; ausgeführt wird in EINER Transaktion.
 */
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { createEditor, isEditable, type Editor } from './editors.ts';
import { dialog, radios } from './exchange.ts';
import { __ } from './i18n.ts';

export interface BulkContext {
  appId: string;
  def: AppDefinition;
  table: TableDef;
  scope: 'alive' | 'trash';
  selected: string[];
  onDone(txId: string | undefined, message: string): Promise<void>;
}

/** Felder, die sich gemeinsam setzen lassen: bearbeitbar, keine Dateien (die brauchen je Eintrag eigene Uploads). */
export const bulkFields = (t: TableDef, def: AppDefinition): FieldDef[] => t.fields.filter((f) => isEditable(f, def) && f.type !== 'file' && f.type !== 'image');

const num = (n: number) => n.toLocaleString('de-DE');

export async function openBulkDialog(api: ForgeApi, ctx: BulkContext): Promise<void> {
  const { d, form } = dialog('bulk-dialog');
  const n = ctx.selected.length;
  const head = el('h2', undefined, (n === 1 ? __('1 markierten Eintrag bearbeiten') : __('{n} markierte Einträge bearbeiten', { n: num(n) })));
  head.id = 'bulk-title';
  d.setAttribute('aria-labelledby', head.id);
  const fields = bulkFields(ctx.table, ctx.def);
  const action = radios(
    'bulk-op',
    __('Aktion'),
    ctx.scope === 'trash'
      ? ([['restore', __('Wiederherstellen')]] as const)
      : ([['set', __('Feld setzen'), !fields.length], ['clear', __('Feld leeren'), !fields.length], ['trash', __('In den Papierkorb legen')]] as const),
    ctx.scope === 'trash' ? 'restore' : fields.length ? 'set' : 'trash',
  );
  const fieldRow = el('label', 'field');
  fieldRow.append(el('span', 'field-label', __('Feld')));
  const fieldSel = el('select');
  fieldSel.dataset.role = 'bulk-field';
  for (const f of fields) {
    const o = el('option', undefined, f.label + (f.unique ? ' (eindeutig)' : ''));
    o.value = f.id;
    fieldSel.append(o);
  }
  fieldRow.append(fieldSel);
  const valueBox = el('div', 'bulk-value');
  const result = el('div', 'bulk-preview');
  result.dataset.role = 'bulk-preview';
  result.setAttribute('aria-live', 'polite');
  const go = el('button', 'primary', __('Anwenden'));
  go.type = 'submit';
  go.disabled = true;
  const actions = el('div', 'actions');
  actions.append(button(__('Abbrechen'), 'ghost', () => d.close()), go);
  form.append(head, action.box, fieldRow, valueBox, result, actions);

  let editor: Editor | null = null;
  async function renderValue(): Promise<void> {
    const op = action.get();
    fieldRow.hidden = op !== 'set' && op !== 'clear';
    valueBox.replaceChildren();
    editor = null;
    if (op !== 'set') return;
    const f = fields.find((x) => x.id === fieldSel.value);
    if (!f) return;
    let extras = {};
    if (f.type === 'reference') {
      const target = ctx.def.relations?.find((r) => r.from.fieldId === f.id)?.to.tableId; // Rückwärtsseiten sind nicht bearbeitbar
      extras = { options: target ? await api.recordOptions(ctx.appId, target) : [] };
    }
    editor = createEditor({ ...f, required: false }, null, extras);
    valueBox.append(editor.root);
  }

  /** Aktion aus dem Dialog; null, wenn der eingegebene Wert ungültig ist. */
  function op(): Parameters<ForgeApi['bulkEdit']>[3] | null {
    const a = action.get();
    if (a === 'trash' || a === 'restore') return { kind: a };
    if (a === 'clear') return { kind: 'set', fieldId: fieldSel.value, value: null };
    const v = editor?.read();
    if (!v || !v.ok) {
      editor?.setError(v && !v.ok ? v.error.message : __('Bitte einen Wert eingeben'));
      return null;
    }
    editor?.setError(null);
    return { kind: 'set', fieldId: fieldSel.value, value: v.value };
  }

  let seq = 0;
  async function preview(): Promise<void> {
    const o = op();
    const mine = ++seq;
    // Knopf bleibt während der Neuberechnung bedienbar: Beim Klick auf „Anwenden“ löst das Verlassen des Eingabefelds
    // zuerst ein change-Ereignis aus; der Dienst prüft beim Ausführen ohnehin erneut.
    if (!o) {
      result.replaceChildren();
      go.disabled = true;
      return;
    }
    const r = await api.bulkEdit(ctx.appId, ctx.table.id, ctx.selected, o, { dryRun: true });
    if (mine !== seq) return; // inzwischen neu eingegeben
    result.replaceChildren();
    if (!r.ok) {
      go.disabled = true;
      return void result.append(el('p', 'form-error', r.error.message));
    }
    const p = r.value;
    const one = p.change === 1;
    const vars = { n: num(p.change) };
    const lines = [o.kind === 'trash' ? (one ? __('1 Eintrag wird in den Papierkorb gelegt') : __('{n} Einträge werden in den Papierkorb gelegt', vars)) : o.kind === 'restore' ? (one ? __('1 Eintrag wird wiederhergestellt') : __('{n} Einträge werden wiederhergestellt', vars)) : one ? __('1 Eintrag wird geändert') : __('{n} Einträge werden geändert', vars)];
    if (p.unchanged) lines.push((p.unchanged === 1 ? __('1 hat den Wert schon') : __('{n} haben den Wert schon', { n: num(p.unchanged) })));
    if (p.skipped) lines.push((p.skipped === 1 ? __('1 Eintrag übersprungen') : __('{n} Einträge übersprungen', { n: num(p.skipped) })) + ' (' + (o.kind === 'restore' ? __('nicht im Papierkorb') : __('im Papierkorb oder nicht mehr vorhanden')) + ')');
    result.append(el('p', 'bulk-summary', lines.join(' · ')));
    if (p.sample.length) result.append(el('p', 'meta', __('z. B. {list}', { list: p.sample.slice(0, 5).join(', ') + (p.change > 5 ? ' …' : '') })));
    if (p.errors.length) {
      const ul = el('ul', 'import-errors');
      for (const e of p.errors.slice(0, 20)) ul.append(el('li', undefined, `${e.label}: ${e.message}`));
      result.append(el('p', 'form-error', __('Mit Fehlern wird nichts geändert:')), ul);
    }
    go.textContent = p.change ? (p.change === 1 ? __('Auf 1 Eintrag anwenden') : __('Auf {n} Einträge anwenden', { n: num(p.change) })) : __('Nichts zu ändern');
    go.disabled = !p.change || p.errors.length > 0;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void preview(), 250);
  };
  form.addEventListener('change', async (e) => {
    const t = e.target as HTMLElement;
    if (t === fieldSel || t.closest('.radio-group')) await renderValue();
    void preview();
  });
  form.addEventListener('input', (e) => {
    if (valueBox.contains(e.target as Node)) later();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const o = op();
    if (!o) return;
    go.disabled = true;
    const r = await api.bulkEdit(ctx.appId, ctx.table.id, ctx.selected, o);
    if (!r.ok) {
      go.disabled = false;
      return void toast(r.error.message, 'bad');
    }
    if (!r.value.executed) return void (await preview());
    d.close();
    const c = r.value.change;
    const vs = { n: num(c) };
    await ctx.onDone(r.value.txId, o.kind === 'trash' ? (c === 1 ? __('1 Eintrag in den Papierkorb gelegt') : __('{n} Einträge in den Papierkorb gelegt', vs)) : o.kind === 'restore' ? (c === 1 ? __('1 Eintrag wiederhergestellt') : __('{n} Einträge wiederhergestellt', vs)) : c === 1 ? __('1 Eintrag geändert') : __('{n} Einträge geändert', vs));
  });
  await renderValue();
  d.showModal();
  await preview();
}
