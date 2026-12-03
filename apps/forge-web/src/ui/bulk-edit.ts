/**
 * Mehrfachbearbeitung (Stufe M1, ADR-0050): markierte Einträge gemeinsam ändern – Feld setzen oder leeren,
 * in den Papierkorb legen, wiederherstellen. Die Vorschau läuft bei jeder Änderung im Dialog; ausgeführt wird in EINER Transaktion.
 */
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { createEditor, isEditable, type Editor } from './editors.ts';
import { dialog, radios } from './exchange.ts';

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

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('de-DE')} ${n === 1 ? one : many}`;

export async function openBulkDialog(api: ForgeApi, ctx: BulkContext): Promise<void> {
  const { d, form } = dialog('bulk-dialog');
  const n = ctx.selected.length;
  const head = el('h2', undefined, `${plural(n, 'markierten Eintrag', 'markierte Einträge')} bearbeiten`);
  head.id = 'bulk-title';
  d.setAttribute('aria-labelledby', head.id);
  const fields = bulkFields(ctx.table, ctx.def);
  const action = radios(
    'bulk-op',
    'Aktion',
    ctx.scope === 'trash'
      ? ([['restore', 'Wiederherstellen']] as const)
      : ([['set', 'Feld setzen', !fields.length], ['clear', 'Feld leeren', !fields.length], ['trash', 'In den Papierkorb legen']] as const),
    ctx.scope === 'trash' ? 'restore' : fields.length ? 'set' : 'trash',
  );
  const fieldRow = el('label', 'field');
  fieldRow.append(el('span', 'field-label', 'Feld'));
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
  const go = el('button', 'primary', 'Anwenden');
  go.type = 'submit';
  go.disabled = true;
  const actions = el('div', 'actions');
  actions.append(button('Abbrechen', 'ghost', () => d.close()), go);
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
      editor?.setError(v && !v.ok ? v.error.message : 'Bitte einen Wert eingeben');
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
    const verb = o.kind === 'trash' ? 'in den Papierkorb' : o.kind === 'restore' ? 'wiederhergestellt' : 'geändert';
    const lines = [`${plural(p.change, 'Eintrag wird', 'Einträge werden')} ${verb}`];
    if (p.unchanged) lines.push(`${plural(p.unchanged, 'hat', 'haben')} den Wert schon`);
    if (p.skipped) lines.push(`${plural(p.skipped, 'Eintrag', 'Einträge')} übersprungen (${o.kind === 'restore' ? 'nicht im Papierkorb' : 'im Papierkorb oder nicht mehr vorhanden'})`);
    result.append(el('p', 'bulk-summary', lines.join(' · ')));
    if (p.sample.length) result.append(el('p', 'meta', `z. B. ${p.sample.slice(0, 5).join(', ')}${p.change > 5 ? ' …' : ''}`));
    if (p.errors.length) {
      const ul = el('ul', 'import-errors');
      for (const e of p.errors.slice(0, 20)) ul.append(el('li', undefined, `${e.label}: ${e.message}`));
      result.append(el('p', 'form-error', 'Mit Fehlern wird nichts geändert:'), ul);
    }
    go.textContent = p.change ? `Auf ${plural(p.change, 'Eintrag', 'Einträge')} anwenden` : 'Nichts zu ändern';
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
    const what = o.kind === 'trash' ? 'in den Papierkorb gelegt' : o.kind === 'restore' ? 'wiederhergestellt' : 'geändert';
    await ctx.onDone(r.value.txId, `${plural(r.value.change, 'Eintrag', 'Einträge')} ${what}`);
  });
  await renderValue();
  d.showModal();
  await preview();
}
