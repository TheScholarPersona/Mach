/**
 * Export und Import (Stufe E5/E6, ADR-0044): JSON (forge.data) hin und zurück, Markdown nur hinaus, CSV wie bisher.
 * Umfang: aktuelle Ansicht, markierte Einträge, ganze Tabelle, ganze App. Import mit Vorschau, drei Modi und Zuordnung.
 */
import type { AppDefinition, TableDef } from '@forge/definition';
import type { QuerySpec } from '@forge/data-engine';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { deliver, pickFile } from './files.ts';

export interface ExchangeContext {
  appId: string;
  def: AppDefinition;
  table: TableDef;
  viewName: string | null;
  /** Abfrage der aktuellen Ansicht (Filter, Suche, Sortierung, sichtbarer Zeitraum). */
  spec(): QuerySpec;
  /** Angezeigte Spalten (Feld-IDs). */
  columns(): string[];
  selected(): string[];
  onImported(txId: string | undefined, message: string): Promise<void>;
}

type Scope = 'view' | 'selected' | 'table' | 'app';

function radios<T extends string>(name: string, legend: string, options: readonly (readonly [T, string, boolean?])[], value: T): { box: HTMLFieldSetElement; get(): T } {
  const box = el('fieldset', 'form-section radio-group');
  box.append(el('legend', undefined, legend));
  const inputs: HTMLInputElement[] = [];
  for (const [v, label, disabled] of options) {
    const lab = el('label', 'check');
    const input = el('input');
    input.type = 'radio';
    input.name = name;
    input.value = v;
    input.checked = v === value;
    input.disabled = !!disabled;
    inputs.push(input);
    lab.append(input, el('span', 'field-label', label));
    box.append(lab);
  }
  return { box, get: () => (inputs.find((i) => i.checked)?.value ?? value) as T };
}

function dialog(role: string): { d: HTMLDialogElement; form: HTMLFormElement } {
  const d = el('dialog', 'sheet');
  d.dataset.role = role;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  const form = el('form', 'form');
  form.noValidate = true;
  d.append(form);
  return { d, form };
}

/** Export: Format, Umfang und (Markdown) Darstellung wählen. */
export function openExportDialog(api: ForgeApi, ctx: ExchangeContext): void {
  const { d, form } = dialog('export-dialog');
  const n = ctx.selected().length;
  const format = radios('fmt', 'Format', [['json', 'JSON – zum Austausch und Wiedereinlesen'], ['markdown', 'Markdown – zum Lesen, für Berichte und Notizen'], ['csv', 'CSV – für Tabellenkalkulationen (ganze Tabelle)']] as const, 'json');
  const scope = radios<Scope>('scope', 'Umfang', [['view', `Aktuelle Ansicht${ctx.viewName ? ` („${ctx.viewName}“)` : ''} mit Filter und Suche`], ['selected', `Markierte Einträge (${n})`, n === 0], ['table', `Ganze Tabelle „${ctx.table.name}“`], ['app', 'Ganze App (alle Tabellen)']], n ? 'selected' : 'view');
  const layout = radios('layout', 'Darstellung (Markdown)', [['table', 'Tabelle – kompakt, eine Zeile je Eintrag'], ['sections', 'Abschnitte – Überschrift und Feldliste je Eintrag']] as const, 'table');
  const fmLab = el('label', 'check');
  const fm = el('input');
  fm.type = 'checkbox';
  fmLab.append(fm, el('span', 'field-label', 'YAML-Kopf (z. B. für Obsidian)'));
  layout.box.append(fmLab);
  const sync = () => {
    const f = format.get();
    layout.box.hidden = f !== 'markdown';
    scope.box.hidden = f === 'csv';
  };
  form.addEventListener('change', sync);
  sync();
  const actions = el('div', 'form-actions');
  const go = el('button', 'primary', 'Exportieren');
  go.type = 'submit';
  actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => d.close()), go);
  form.append(el('h2', undefined, 'Exportieren'), format.box, scope.box, layout.box, actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const s = scope.get();
    const where = s === 'view' ? { query: ctx.spec() } : s === 'selected' ? { tableId: ctx.table.id, recordIds: ctx.selected() } : s === 'table' ? { tableId: ctx.table.id } : {};
    let out;
    if (format.get() === 'csv') out = await api.exportCsv(ctx.appId, ctx.table.id);
    else if (format.get() === 'json') out = await api.exportData(ctx.appId, where);
    else out = await api.exportMarkdown(ctx.appId, { ...where, layout: layout.get(), frontmatter: fm.checked, ...(s === 'view' || s === 'selected' ? { columns: ctx.columns() } : {}), ...(s === 'view' && ctx.viewName ? { title: `${ctx.table.name} – ${ctx.viewName}` } : {}) });
    d.close();
    const how = await deliver(out);
    if (how !== 'cancelled') toast(`Exportiert: ${out.fileName}`);
  });
  d.showModal();
}

/** Ein einzelner Eintrag als Markdown (aus dem Formular). */
export async function exportRecordMarkdown(api: ForgeApi, appId: string, tableId: string, recordId: string): Promise<void> {
  const out = await api.exportMarkdown(appId, { tableId, recordIds: [recordId], layout: 'sections' });
  const how = await deliver(out);
  if (how !== 'cancelled') toast(`Exportiert: ${out.fileName}`);
}

/** Import: Datei wählen, Ziel, Modus und Zuordnung festlegen, Vorschau ansehen, dann ausführen. */
export async function openImportDialog(api: ForgeApi, ctx: ExchangeContext): Promise<void> {
  const file = await pickFile('.json,application/json');
  if (!file) return;
  let input: unknown;
  try {
    input = JSON.parse(await file.text());
  } catch {
    return void toast('Die Datei ist kein gültiges JSON', 'bad');
  }
  const isList = Array.isArray(input);
  const fileTables: TableDef[] = isList
    ? [ctx.table]
    : ((input as { tables?: { id?: string; key?: string; name?: string }[] }).tables ?? []).map((t) => ctx.def.tables.find((x) => !x.archived && (x.id === t.id || x.key === t.key || x.name === t.name))).filter((t): t is TableDef => !!t);
  const { d, form } = dialog('import-dialog');
  form.append(el('h2', undefined, `Importieren: ${file.name}`));
  let target = ctx.table.id;
  if (isList) {
    const box = el('fieldset', 'form-section');
    box.append(el('legend', undefined, 'Zieltabelle'));
    const sel = el('select');
    sel.setAttribute('aria-label', 'Zieltabelle');
    for (const t of ctx.def.tables.filter((x) => !x.archived)) {
      const o = el('option', undefined, t.name);
      o.value = t.id;
      sel.append(o);
    }
    sel.value = target;
    sel.addEventListener('change', () => {
      target = sel.value;
      void preview();
    });
    box.append(el('p', 'meta', 'Die Datei ist eine Liste von Objekten – Feldnamen oder Bezeichnungen als Schlüssel.'), sel);
    form.append(box);
  }
  const mode = radios('mode', 'Modus', [['add', 'Nur hinzufügen – vorhandene Einträge bleiben unberührt'], ['upsert', 'Hinzufügen und aktualisieren'], ['sync', 'Abgleich – wie oben, und Einträge, die in der Datei fehlen, gehen in den Papierkorb']] as const, 'upsert');
  form.append(mode.box);
  // Zuordnung je Tabelle: ID oder ein Feld
  const matchBox = el('fieldset', 'form-section');
  matchBox.append(el('legend', undefined, 'Zuordnung vorhandener Einträge'));
  const matchSel = new Map<string, HTMLSelectElement>();
  const renderMatch = () => {
    matchBox.replaceChildren(matchBox.firstChild!);
    matchSel.clear();
    const tables = isList ? ctx.def.tables.filter((t) => t.id === target) : fileTables;
    for (const t of tables) {
      const lab = el('label', 'grant-row');
      const sel = el('select');
      sel.setAttribute('aria-label', `Zuordnung ${t.name}`);
      const o = el('option', undefined, 'über die Eintrags-ID');
      o.value = 'id';
      sel.append(o);
      for (const f of t.fields.filter((x) => !x.archived && ['text', 'email', 'phone', 'url', 'integer', 'date'].includes(x.type))) {
        const fo = el('option', undefined, `über „${f.label}“`);
        fo.value = f.key;
        sel.append(fo);
      }
      if (isList) sel.value = t.fields.find((f) => f.id === t.primaryFieldId)?.key ?? 'id';
      sel.addEventListener('change', () => void preview());
      lab.append(el('span', undefined, t.name), sel);
      matchBox.append(lab);
      matchSel.set(t.id, sel);
    }
  };
  renderMatch();
  form.append(matchBox);
  const result = el('div', 'import-preview');
  result.dataset.role = 'import-preview';
  form.append(result);
  const confirmLab = el('label', 'check');
  const confirm = el('input');
  confirm.type = 'checkbox';
  confirm.dataset.role = 'import-confirm-remove';
  confirmLab.hidden = true;
  const confirmText = el('span', 'field-label');
  confirmLab.append(confirm, confirmText);
  form.append(confirmLab);
  const actions = el('div', 'form-actions');
  const go = el('button', 'primary', 'Importieren');
  go.type = 'submit';
  go.disabled = true;
  actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => d.close()), go);
  form.append(actions);
  const opts = () => ({ mode: mode.get(), ...(isList ? { target } : {}), match: Object.fromEntries([...matchSel].map(([id, s]) => [id, s.value])) });
  let removes = 0;
  async function preview(): Promise<void> {
    if (isList) renderMatch();
    const r = await api.importData(ctx.appId, input, { ...opts(), dryRun: true });
    result.replaceChildren();
    if (!r.ok) {
      result.append(el('p', 'form-error', r.error.message));
      go.disabled = true;
      return;
    }
    const tbl = el('table', 'kv import-summary');
    const head = el('tr');
    for (const h of ['Tabelle', 'neu', 'geändert', 'unverändert', 'übersprungen', 'Papierkorb', 'Fehler']) head.append(el('th', undefined, h));
    tbl.append(head);
    let errors = 0;
    removes = 0;
    for (const t of r.value.tables) {
      const tr = el('tr');
      tr.dataset.tableId = t.tableId;
      for (const v of [t.name, t.create, t.update, t.unchanged, t.skipped, t.remove, t.errors.length]) tr.append(el('td', undefined, String(v)));
      tbl.append(tr);
      errors += t.errors.length;
      removes += t.remove;
    }
    result.append(tbl);
    const errs = r.value.tables.flatMap((t) => t.errors.map((e) => `${t.name}, Zeile ${e.row || '–'}: ${e.message}`));
    if (errs.length) {
      const ul = el('ul', 'import-errors');
      for (const e of errs.slice(0, 20)) ul.append(el('li', undefined, e));
      if (errs.length > 20) ul.append(el('li', undefined, `… und ${errs.length - 20} weitere`));
      result.append(el('p', 'form-error', 'Mit Fehlern wird nichts importiert – bitte die Datei korrigieren:'), ul);
    }
    const samples = r.value.tables.flatMap((t) => t.removeSample);
    confirmLab.hidden = removes === 0;
    confirmText.textContent = `Ich bestätige: ${removes} ${removes === 1 ? 'Eintrag geht' : 'Einträge gehen'} in den Papierkorb${samples.length ? ` (z. B. ${samples.slice(0, 3).join(', ')})` : ''}`;
    go.disabled = errors > 0;
  }
  form.addEventListener('change', (e) => {
    if ((e.target as HTMLElement).closest('.radio-group')) void preview();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (removes && !confirm.checked) return void toast('Bitte das Verschieben in den Papierkorb bestätigen', 'bad');
    const r = await api.importData(ctx.appId, input, { ...opts(), ...(removes ? { confirmRemove: true } : {}) });
    if (!r.ok) return void toast(r.error.message, 'bad');
    if (!r.value.executed) return void (await preview());
    d.close();
    const t = r.value.tables.reduce((a, x) => ({ c: a.c + x.create, u: a.u + x.update, d: a.d + x.remove }), { c: 0, u: 0, d: 0 });
    await ctx.onImported(r.value.txId, `Importiert: ${t.c} neu, ${t.u} geändert${t.d ? `, ${t.d} in den Papierkorb` : ''}`);
  });
  d.showModal();
  await preview();
}
