/**
 * Export und Import (Stufe E5/E6, ADR-0044): JSON (forge.data) hin und zurück, Markdown nur hinaus, CSV wie bisher.
 * Umfang: aktuelle Ansicht, markierte Einträge, ganze Tabelle, ganze App. Import mit Vorschau, drei Modi und Zuordnung.
 */
import type { AppDefinition, TableDef } from '@forge/definition';
import type { QuerySpec } from '@forge/data-engine';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { deliver, pickFiles } from './files.ts';
import { noteLayout } from '@forge/app-service';
import { defaultFolderField, folderSelect, loadObsidian, saveObsidian, vaultFields } from './obsidian.ts';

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

export function radios<T extends string>(name: string, legend: string, options: readonly (readonly [T, string, boolean?])[], value: T): { box: HTMLFieldSetElement; get(): T } {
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

export function dialog(role: string): { d: HTMLDialogElement; form: HTMLFormElement } {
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
  const isDoc = !!noteLayout(ctx.table);
  const format = radios('fmt', 'Format', [['json', 'JSON – zum Austausch und Wiedereinlesen'], ['markdown', 'Markdown – zum Lesen, für Berichte und Notizen'], ['csv', 'CSV – für Excel, Numbers und andere Tabellenkalkulationen'], ...(isDoc ? [['mdfolder', `Markdown-Ordner (.zip) – eine .md-Datei je Eintrag von „${ctx.table.name}“ mit Anhängen, z. B. für Obsidian; wieder einlesbar`] as const] : [])] as const, 'json');
  // Obsidian (ADR-0066): Unterordner nach einem Feld; Vault und Ordner für „In Obsidian öffnen“ (nur auf diesem Gerät)
  const obs = loadObsidian(ctx.appId, ctx.table.id);
  const obsBox = el('fieldset', 'form-section');
  obsBox.dataset.role = 'obsidian-export';
  obsBox.append(el('legend', undefined, 'Obsidian'));
  const folder = folderSelect(ctx.table, obs ? obs.folderField : defaultFolderField(ctx.table));
  const vault = vaultFields(obs);
  obsBox.append(el('p', 'meta', 'Verknüpfungen erscheinen als [[Name]], Dateien und Bilder im Ordner „attachments“. Die .zip im Vault entpacken.'), folder.box, vault.box);
  const scope = radios<Scope>('scope', 'Umfang', [['view', `Aktuelle Ansicht${ctx.viewName ? ` („${ctx.viewName}“)` : ''} mit Filter und Suche`], ['selected', `Markierte Einträge (${n})`, n === 0], ['table', `Ganze Tabelle „${ctx.table.name}“`], ['app', 'Ganze App (alle Tabellen)']], n ? 'selected' : 'view');
  const layout = radios('layout', 'Darstellung (Markdown)', [['table', 'Tabelle – kompakt, eine Zeile je Eintrag'], ['sections', 'Abschnitte – Überschrift und Feldliste je Eintrag']] as const, 'table');
  const fmLab = el('label', 'check');
  const fm = el('input');
  fm.type = 'checkbox';
  fmLab.append(fm, el('span', 'field-label', 'YAML-Kopf (z. B. für Obsidian)'));
  layout.box.append(fmLab);
  // CSV: Spalte „ID“ zum Wiedereinlesen (Zuordnung über die ID)
  const csvBox = el('fieldset', 'form-section');
  csvBox.append(el('legend', undefined, 'CSV'));
  const idLab = el('label', 'check');
  const idCol = el('input');
  idCol.type = 'checkbox';
  idCol.checked = true;
  idCol.name = 'idColumn';
  idLab.append(idCol, el('span', 'field-label', 'Spalte „ID“ mitschreiben (zum Wiedereinlesen)'));
  csvBox.append(el('p', 'meta', 'Semikolon als Trennzeichen, Werte wie angezeigt (z. B. „24.999,90 €“), Verknüpfungen mit Namen.'), idLab);
  const appOption = scope.box.querySelector<HTMLInputElement>('input[value="app"]')!;
  const sync = () => {
    const f = format.get();
    layout.box.hidden = f !== 'markdown';
    csvBox.hidden = f !== 'csv';
    // CSV kennt nur eine Tabelle
    appOption.disabled = f === 'csv';
    scope.box.hidden = f === 'mdfolder';
    obsBox.hidden = f !== 'mdfolder';
    if (f === 'csv' && appOption.checked) scope.box.querySelector<HTMLInputElement>('input[value="table"]')!.checked = true;
  };
  form.addEventListener('change', sync);
  sync();
  const actions = el('div', 'form-actions');
  const go = el('button', 'primary', 'Exportieren');
  go.type = 'submit';
  actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => d.close()), go);
  form.append(el('h2', undefined, 'Exportieren'), format.box, scope.box, layout.box, csvBox, obsBox, actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const s = scope.get();
    const where = s === 'view' ? { query: ctx.spec() } : s === 'selected' ? { tableId: ctx.table.id, recordIds: ctx.selected() } : s === 'table' ? { tableId: ctx.table.id } : {};
    let out;
    let note = '';
    if (format.get() === 'mdfolder') {
      const folderField = folder.get();
      saveObsidian(ctx.appId, ctx.table.id, { ...vault.read(), folderField });
      const r = await api.exportDocuments(ctx.appId, ctx.table.id, folderField ? { folderField } : {});
      out = r;
      if (r.attachments) note = ` – ${r.attachments} ${r.attachments === 1 ? 'Anhang' : 'Anhänge'}`;
      if (r.missingFiles) note += `; ${r.missingFiles} fehlende Dateien übersprungen`;
    }
    else if (format.get() === 'csv') out = await api.exportCsv(ctx.appId, ctx.table.id, { ...(s === 'view' ? { query: ctx.spec() } : s === 'selected' ? { recordIds: ctx.selected() } : {}), idColumn: idCol.checked });
    else if (format.get() === 'json') out = await api.exportData(ctx.appId, where);
    else out = await api.exportMarkdown(ctx.appId, { ...where, layout: layout.get(), frontmatter: fm.checked, ...(s === 'view' || s === 'selected' ? { columns: ctx.columns() } : {}), ...(s === 'view' && ctx.viewName ? { title: `${ctx.table.name} – ${ctx.viewName}` } : {}) });
    d.close();
    const how = await deliver(out);
    if (how !== 'cancelled') toast(`Exportiert: ${out.fileName}${note}`);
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
  const isDoc = !!noteLayout(ctx.table);
  const picked = await pickFiles(`.json,.csv,.tsv,.txt,application/json,text/csv${isDoc ? ',.md,.markdown,.zip,text/markdown,application/zip' : ''}`);
  if (!picked.length) return;
  if (isDoc && picked.every((f) => /\.(md|markdown|zip)$/i.test(f.name))) return openDocumentImport(api, ctx, picked);
  if (picked.length > 1) return void toast(isDoc ? 'Mehrere Dateien nur als .md oder .zip' : 'Bitte nur eine Datei wählen', 'bad');
  const file = picked[0]!;
  // CSV (Stufe E7): Datei geht unverändert an den Dienst (Zeichensatz, Trennzeichen, Anführungszeichen dort)
  const isCsv = /\.(csv|tsv|txt)$/i.test(file.name) || file.type === 'text/csv';
  const csvBytes = isCsv ? new Uint8Array(await file.arrayBuffer()) : null;
  let input: unknown = null;
  if (!isCsv) {
    try {
      input = JSON.parse(await file.text());
    } catch {
      return void toast('Die Datei ist weder gültiges JSON noch CSV', 'bad');
    }
  }
  const isList = isCsv || Array.isArray(input);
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
    box.append(el('p', 'meta', isCsv ? 'CSV-Tabelle – die Kopfzeile nennt Felder (Bezeichnung oder Schlüssel), optional eine Spalte „ID“.' : 'Die Datei ist eine Liste von Objekten – Feldnamen oder Bezeichnungen als Schlüssel.'), sel);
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
  const zoneOffsetMinutes = -new Date().getTimezoneOffset();
  const run = (extra: { dryRun?: boolean; confirmRemove?: boolean }) => {
    if (!csvBytes) return api.importData(ctx.appId, input, { ...opts(), ...extra });
    const { target: _t, ...rest } = opts();
    // Kopie: die RPC-Schicht überträgt Bytes an den Worker (Transfer) – das Original bliebe danach leer
    return api.importCsv(ctx.appId, target, csvBytes.slice(), { ...rest, zoneOffsetMinutes, ...extra });
  };
  let removes = 0;
  async function preview(): Promise<void> {
    if (isList) renderMatch();
    const r = await run({ dryRun: true });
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
    const ignored = (r.value as { ignoredColumns?: string[] }).ignoredColumns ?? [];
    if (ignored.length) result.append(el('p', 'meta', `Ohne passendes Feld, wird ignoriert: ${ignored.map((c) => `„${c}“`).join(', ')}`));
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
    let r: Awaited<ReturnType<typeof run>>;
    try {
      r = await run(removes ? { confirmRemove: true } : {});
    } catch (err) {
      return void toast(`Import fehlgeschlagen: ${(err as Error).message}`, 'bad');
    }
    if (!r.ok) return void toast(r.error.message, 'bad');
    if (!r.value.executed) return void (await preview());
    d.close();
    const t = r.value.tables.reduce((a, x) => ({ c: a.c + x.create, u: a.u + x.update, d: a.d + x.remove }), { c: 0, u: 0, d: 0 });
    await ctx.onImported(r.value.txId, `Importiert: ${t.c} neu, ${t.u} geändert${t.d ? `, ${t.d} in den Papierkorb` : ''}`);
  });
  d.showModal();
  await preview();
}

/** Wiki als Markdown (ADR-0063): .md-Dateien oder .zip als Seiten einlesen – Vorschau, Modus, eine Transaktion. */
async function openDocumentImport(api: ForgeApi, ctx: ExchangeContext, files: File[]): Promise<void> {
  const payload = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })));
  const { d, form } = dialog('document-import-dialog');
  form.append(el('h2', undefined, `Seiten einlesen: ${files.length === 1 ? files[0]!.name : `${files.length} Dateien`}`));
  form.append(el('p', 'meta', `Jede .md-Datei wird eine Seite in „${ctx.table.name}“. Zuordnung: „forge_id“ im YAML-Kopf, sonst gleicher Titel; sonst neue Seite. Titel: „# Überschrift“ oder Dateiname.`));
  const mode = radios('mode', 'Modus', [['add', 'Nur neue Seiten – vorhandene bleiben unberührt'], ['upsert', 'Neue anlegen, vorhandene aktualisieren'], ['sync', 'Abgleich – wie oben, und Seiten, die in den Dateien fehlen, gehen in den Papierkorb']] as const, 'upsert');
  // Obsidian (ADR-0066): Unterordner füllen ein Feld, wenn die Eigenschaft im Kopf fehlt
  const obs = loadObsidian(ctx.appId, ctx.table.id);
  const folder = folderSelect(ctx.table, obs ? obs.folderField : defaultFolderField(ctx.table));
  const result = el('div', 'import-preview');
  result.dataset.role = 'import-preview';
  const confirmLab = el('label', 'check');
  const confirm = el('input');
  confirm.type = 'checkbox';
  confirm.dataset.role = 'import-confirm-remove';
  const confirmText = el('span', 'field-label');
  confirmLab.append(confirm, confirmText);
  confirmLab.hidden = true;
  const actions = el('div', 'form-actions');
  const go = el('button', 'primary', 'Einlesen');
  go.type = 'submit';
  go.disabled = true;
  actions.append(el('span', 'spacer'), button('Abbrechen', 'ghost', () => d.close()), go);
  form.append(mode.box, folder.box, result, confirmLab, actions);
  // Kopie je Aufruf: die Bytes werden an den Worker übertragen
  const run = (extra: { dryRun?: boolean; confirmRemove?: boolean }) => api.importDocuments(ctx.appId, ctx.table.id, payload.map((p) => ({ name: p.name, bytes: p.bytes.slice() })), { mode: mode.get(), ...(folder.get() ? { folderField: folder.get() } : {}), ...extra });
  let removes = 0;
  async function preview(): Promise<void> {
    const r = await run({ dryRun: true });
    result.replaceChildren();
    if (!r.ok) {
      result.append(el('p', 'form-error', r.error.message));
      go.disabled = true;
      return;
    }
    const v = r.value;
    const t = v.tables[0];
    const tbl = el('table', 'kv import-summary');
    const head = el('tr');
    for (const h of ['Dateien', 'neu', 'geändert', 'unverändert', 'übersprungen', 'Papierkorb', 'Fehler']) head.append(el('th', undefined, h));
    const row = el('tr');
    row.dataset.tableId = ctx.table.id;
    for (const x of [v.files, t?.create ?? 0, t?.update ?? 0, t?.unchanged ?? 0, t?.skipped ?? 0, t?.remove ?? 0, v.fileErrors.length + (t?.errors.length ?? 0)]) row.append(el('td', undefined, String(x)));
    tbl.append(head, row);
    result.append(tbl);
    if (v.ignored.length) result.append(el('p', 'meta', `Eigenschaften ohne passendes Feld, werden übergangen: ${v.ignored.map((c) => `„${c}“`).join(', ')}`));
    if (v.attachments) result.append(el('p', 'meta', `${v.attachments} ${v.attachments === 1 ? 'Anhang wird' : 'Anhänge werden'} übernommen (Bilder und Dateien aus der .zip).`));
    if (v.missingFiles?.length) result.append(el('p', 'meta', `Nicht gefunden, wird übergangen: ${v.missingFiles.slice(0, 10).map((c) => `„${c}“`).join(', ')}${v.missingFiles.length > 10 ? ' …' : ''}`));
    const errs = [...v.fileErrors.map((e) => `${e.file}: ${e.message}`), ...(t?.errors ?? []).map((e) => `${e.file || `Datei ${e.row}`}: ${e.message}`)];
    if (errs.length) {
      const ul = el('ul', 'import-errors');
      for (const e of errs.slice(0, 20)) ul.append(el('li', undefined, e));
      if (errs.length > 20) ul.append(el('li', undefined, `… und ${errs.length - 20} weitere`));
      result.append(el('p', 'form-error', 'Mit Fehlern wird nichts eingelesen – bitte die Dateien korrigieren:'), ul);
    }
    removes = t?.remove ?? 0;
    confirmLab.hidden = removes === 0;
    confirmText.textContent = `Ich bestätige: ${removes} ${removes === 1 ? 'Seite geht' : 'Seiten gehen'} in den Papierkorb${t?.removeSample.length ? ` (z. B. ${t.removeSample.slice(0, 3).join(', ')})` : ''}`;
    go.disabled = errs.length > 0;
  }
  form.addEventListener('change', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('.radio-group') || target.dataset.role === 'obsidian-folder-field') void preview();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (removes && !confirm.checked) return void toast('Bitte das Verschieben in den Papierkorb bestätigen', 'bad');
    const r = await run(removes ? { confirmRemove: true } : {});
    if (!r.ok) return void toast(r.error.message, 'bad');
    if (!r.value.executed) return void (await preview());
    d.close();
    const t = r.value.tables[0];
    await ctx.onImported(r.value.txId, `Eingelesen: ${t?.create ?? 0} neu, ${t?.update ?? 0} geändert${t?.remove ? `, ${t.remove} in den Papierkorb` : ''}`);
  });
  d.showModal();
  await preview();
}
