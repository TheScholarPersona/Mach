/**
 * AI Handover (ADR-0062): Markdown mit Auftrag, Kontext, Datenmodell, Regeln, Daten und Antwortformat zum Kopieren in ein Sprachmodell.
 * Vorlagen stehen in der App-Definition (`handovers`) und werden beim Speichern direkt veröffentlicht – nur die Vorlagen ändern sich.
 * Die Vorschau erzeugt der Worker; die Oberfläche setzt nur Text (kein innerHTML).
 */
import type { AppDefinition, HandoverDef, HandoverSection } from '@forge/definition';
import { HANDOVER_DEFAULT_TASK, type HandoverSpec } from '@forge/app-service';
import { addHandover, removeHandover, updateHandover, type HandoverInput } from '@forge/studio-core';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, confirmBox, el, toast } from './dom.ts';
import { deliver } from './files.ts';
import { dialog } from './exchange.ts';

export interface HandoverContext {
  appId: string;
  /** Wird nach dem Speichern einer Vorlage aktualisiert (`handovers`, Revision). */
  def: AppDefinition;
  /** Geöffnet aus einer Tabelle: diese Tabelle (mit der aktuellen Ansicht) ist vorgewählt. */
  tableId?: string;
  viewId?: string | null;
}

const SECTIONS: readonly [HandoverSection, string][] = [
  ['context', 'Kontext (App, Tabellen, Anzahl)'],
  ['model', 'Datenmodell (Felder, Typen, Pflicht, Auswahlwerte, Formeln)'],
  ['rules', 'Regeln (Automationen)'],
  ['data', 'Daten (Einträge)'],
];

/** Vorlagen, die zum Aufruf passen: aus einer Tabelle die mit dieser Tabelle und die für die ganze App; sonst alle. */
export function matchingHandovers(def: AppDefinition, tableId?: string): HandoverDef[] {
  const all = def.handovers ?? [];
  if (!tableId) return all;
  return all.filter((h) => !h.tables?.length || h.tables.some((t) => t.tableId === tableId));
}

function textField(label: string, value: string, rows: number, role: string): { box: HTMLElement; input: HTMLTextAreaElement } {
  const box = el('label', 'field');
  const input = el('textarea');
  input.rows = rows;
  input.value = value;
  input.dataset.role = role;
  box.append(el('span', 'field-label', label), input);
  return { box, input };
}

export function openHandoverDialog(api: ForgeApi, ctx: HandoverContext): void {
  const { d, form } = dialog('handover-dialog');
  form.classList.add('handover');
  const def = ctx.def;
  const tables = def.tables.filter((t) => !t.archived);
  const viewsOf = (tableId: string) => (def.views ?? []).filter((v) => v.tableId === tableId);

  // ---------- Vorlage ----------
  const pick = el('select');
  pick.dataset.role = 'handover-template';
  pick.setAttribute('aria-label', 'Vorlage');
  const fillPick = (selected: string) => {
    pick.replaceChildren();
    const fresh = el('option', undefined, 'Neues Handover (Standard)');
    fresh.value = '';
    pick.append(fresh);
    for (const h of matchingHandovers(def, ctx.tableId)) {
      const o = el('option', undefined, h.name);
      o.value = h.id;
      pick.append(o);
    }
    pick.value = selected;
  };
  const pickBox = el('label', 'field');
  pickBox.append(el('span', 'field-label', 'Vorlage'), pick);

  const nameIn = el('input');
  nameIn.type = 'text';
  nameIn.maxLength = 120;
  nameIn.dataset.role = 'handover-name';
  const nameBox = el('label', 'field');
  nameBox.append(el('span', 'field-label', 'Name der Vorlage'), nameIn);

  // ---------- Tabellen mit Ansicht und Feldern ----------
  const scope = el('fieldset', 'form-section handover-tables');
  scope.append(el('legend', undefined, 'Tabellen'), el('p', 'meta', 'Ohne Auswahl gilt das Handover für alle Tabellen der App. Die Ansicht bestimmt Filter und Sortierung.'));
  const rows = tables.map((t) => {
    const box = el('div', 'handover-table');
    box.dataset.tableId = t.id;
    const lab = el('label', 'check');
    const on = el('input');
    on.type = 'checkbox';
    on.dataset.role = 'handover-table';
    lab.append(on, el('span', 'field-label', t.name));
    const row = el('details');
    const sum = el('summary', undefined, 'Ansicht und Felder');
    const view = el('select');
    view.dataset.role = 'handover-view';
    view.setAttribute('aria-label', `Ansicht für „${t.name}“`);
    const all = el('option', undefined, 'Alle Einträge');
    all.value = '';
    view.append(all);
    for (const v of viewsOf(t.id)) {
      const o = el('option', undefined, `Ansicht „${v.name}“`);
      o.value = v.id;
      view.append(o);
    }
    const fieldsBox = el('div', 'handover-fields');
    const fieldChecks = t.fields
      .filter((f) => !f.archived)
      .map((f) => {
        const lab = el('label', 'check');
        const c = el('input');
        c.type = 'checkbox';
        c.checked = true;
        c.value = f.id;
        c.disabled = f.id === t.primaryFieldId;
        lab.append(c, el('span', 'field-label', f.label));
        fieldsBox.append(lab);
        return c;
      });
    row.append(sum, view, el('p', 'meta', 'Felder (abgewählte werden weder beschrieben noch übergeben):'), fieldsBox);
    box.append(lab, row);
    scope.append(box);
    return { table: t, row, on, view, fieldChecks };
  });

  // ---------- Abschnitte und Umfang ----------
  const secBox = el('fieldset', 'form-section');
  secBox.append(el('legend', undefined, 'Abschnitte'));
  const secChecks = SECTIONS.map(([key, label]) => {
    const lab = el('label', 'check');
    const c = el('input');
    c.type = 'checkbox';
    c.checked = true;
    c.dataset.section = key;
    lab.append(c, el('span', 'field-label', label));
    secBox.append(lab);
    return [key, c] as const;
  });
  const layout = el('select');
  layout.dataset.role = 'handover-layout';
  for (const [v, l] of [['table', 'Daten als Tabelle (kompakt)'], ['sections', 'Daten als Abschnitt je Eintrag']] as const) {
    const o = el('option', undefined, l);
    o.value = v;
    layout.append(o);
  }
  const limit = el('input');
  limit.type = 'number';
  limit.min = '0';
  limit.max = '2000';
  limit.step = '1';
  limit.dataset.role = 'handover-limit';
  const limitBox = el('label', 'field');
  limitBox.append(el('span', 'field-label', 'Höchstens Einträge je Tabelle'), limit);
  const layoutBox = el('label', 'field');
  layoutBox.append(el('span', 'field-label', 'Darstellung'), layout);
  const grid = el('div', 'form-grid');
  grid.append(layoutBox, limitBox);
  secBox.append(grid);

  const task = textField('Auftrag an das Sprachmodell (Platzhalter: {{app}}, {{tabelle}}, {{datum}}, {{anzahl}})', '', 4, 'handover-task');
  const answer = textField('Antwortformat (optional)', '', 3, 'handover-answer');
  const description = textField('Zusätzlicher Kontext (optional)', '', 2, 'handover-description');

  // ---------- Vorschau ----------
  const preview = el('textarea', 'handover-preview');
  preview.readOnly = true;
  preview.rows = 14;
  preview.dataset.role = 'handover-preview';
  preview.setAttribute('aria-label', 'Vorschau des Handovers');
  const stats = el('p', 'meta');
  stats.dataset.role = 'handover-stats';

  // ---------- Zustand lesen und setzen ----------
  const current = (): HandoverInput => {
    const chosen = rows.filter((r) => r.on.checked);
    const excluded = rows.flatMap((r) => r.fieldChecks.filter((c) => !c.checked && !c.disabled).map((c) => c.value));
    const n = Number(limit.value);
    return {
      name: nameIn.value.trim() || 'Handover',
      ...(description.input.value.trim() ? { description: description.input.value.trim() } : {}),
      ...(chosen.length ? { tables: chosen.map((r) => (r.view.value ? { tableId: r.table.id, viewId: r.view.value } : { tableId: r.table.id })) } : {}),
      ...(task.input.value.trim() ? { task: task.input.value.trim() } : {}),
      ...(answer.input.value.trim() ? { answerFormat: answer.input.value.trim() } : {}),
      sections: Object.fromEntries(secChecks.map(([k, c]) => [k, c.checked])),
      limit: Number.isInteger(n) && n >= 0 ? Math.min(n, 2000) : 200,
      layout: layout.value === 'sections' ? 'sections' : 'table',
      ...(excluded.length ? { excludeFieldIds: excluded } : {}),
    };
  };
  const load = (h: HandoverSpec | null) => {
    const tableName = ctx.tableId ? def.tables.find((t) => t.id === ctx.tableId)?.name : undefined;
    nameIn.value = h?.name ?? (tableName ? `${tableName} – Handover` : `${def.app.name} – Handover`);
    description.input.value = h?.description ?? '';
    task.input.value = h?.task ?? HANDOVER_DEFAULT_TASK;
    answer.input.value = h?.answerFormat ?? '';
    for (const [k, c] of secChecks) c.checked = h?.sections?.[k] !== false;
    layout.value = h?.layout ?? 'table';
    limit.value = String(h?.limit ?? 200);
    const excluded = new Set(h?.excludeFieldIds ?? []);
    for (const r of rows) {
      const ref = h ? h.tables?.find((t) => t.tableId === r.table.id) : r.table.id === ctx.tableId ? { tableId: r.table.id, viewId: ctx.viewId ?? undefined } : undefined;
      r.on.checked = !!ref;
      r.view.value = ref?.viewId && viewsOf(r.table.id).some((v) => v.id === ref.viewId) ? ref.viewId : '';
      for (const c of r.fieldChecks) c.checked = c.disabled || !excluded.has(c.value);
    }
    for (const r of rows) r.row.open = r.on.checked && rows.filter((x) => x.on.checked).length === 1;
    del.hidden = !h || !('id' in h) || !h.id;
  };

  let gen = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const render = async () => {
    const my = ++gen;
    stats.textContent = 'Erzeuge Vorschau …';
    try {
      const r = await api.handover(ctx.appId, current());
      if (my !== gen) return;
      preview.value = r.markdown;
      const n = r.counts.map((c) => (c.included < c.total ? `${c.name}: ${c.included} von ${c.total}` : `${c.name}: ${c.total}`)).join(' · ');
      stats.textContent = `≈ ${r.tokens.toLocaleString('de-DE')} Token · ${r.chars.toLocaleString('de-DE')} Zeichen${n ? ` · ${n}` : ''}`;
      lastFile = r.fileName;
    } catch (e) {
      if (my === gen) stats.textContent = `Vorschau fehlgeschlagen: ${(e as Error)?.message ?? String(e)}`;
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void render(), 250);
  };
  let lastFile = 'handover.md';

  // ---------- Aktionen ----------
  const copy = button('Kopieren', 'primary', async () => {
    await render();
    try {
      await navigator.clipboard.writeText(preview.value);
      toast('Handover kopiert – jetzt in das Sprachmodell einfügen');
    } catch {
      preview.focus();
      preview.select();
      toast('Kopieren nicht erlaubt – der Text ist markiert, bitte selbst kopieren', 'bad');
    }
  });
  copy.dataset.role = 'handover-copy';
  const save = button('Als .md speichern', 'ghost', async () => {
    await render();
    const how = await deliver({ bytes: new TextEncoder().encode(preview.value), fileName: lastFile, mime: 'text/markdown' });
    if (how !== 'cancelled') toast(`Gespeichert: ${lastFile}`);
  });
  save.dataset.role = 'handover-download';

  const publish = async (handovers: HandoverDef[], message: string, selected: string) => {
    const r = await api.saveHandovers(ctx.appId, handovers);
    if (!r.ok) return void toast(r.error.message, 'bad');
    if (handovers.length) def.handovers = handovers;
    else delete def.handovers;
    def.app = { ...def.app, revision: r.value.revision };
    fillPick(selected);
    load(selected ? (def.handovers ?? []).find((h) => h.id === selected) ?? null : null);
    toast(message);
    schedule();
  };
  const store = button('Als Vorlage speichern', 'ghost', async () => {
    const input = current();
    const id = pick.value;
    if (id) {
      const r = updateHandover(def, id, input);
      if (!r.ok) return void toast(r.error.message, 'bad');
      await publish(r.value.handovers ?? [], `Vorlage „${input.name}“ gespeichert`, id);
    } else {
      const r = addHandover(def, input);
      if (!r.ok) return void toast(r.error.message, 'bad');
      await publish(r.value.def.handovers ?? [], `Vorlage „${input.name}“ angelegt`, r.value.handoverId);
    }
  }, 'Vorlage in der App-Definition speichern (wird sofort veröffentlicht)');
  store.dataset.role = 'handover-save';
  const del = button('Vorlage löschen', 'ghost danger', async () => {
    const h = (def.handovers ?? []).find((x) => x.id === pick.value);
    if (!h || !(await confirmBox(`Vorlage „${h.name}“ löschen?`, 'Die Vorlage wird aus der App-Definition entfernt. Frühere Revisionen der App enthalten sie weiterhin.', 'Löschen'))) return;
    const r = removeHandover(def, h.id);
    if (!r.ok) return void toast(r.error.message, 'bad');
    await publish(r.value.handovers ?? [], `Vorlage „${h.name}“ gelöscht`, '');
  });
  del.dataset.role = 'handover-delete';

  pick.addEventListener('change', () => {
    load(pick.value ? (def.handovers ?? []).find((h) => h.id === pick.value) ?? null : null);
    schedule();
  });
  form.addEventListener('input', (e) => {
    if (e.target !== preview) schedule();
  });
  form.addEventListener('change', (e) => {
    if (e.target !== pick && e.target !== preview) schedule();
  });
  form.addEventListener('submit', (e) => e.preventDefault());

  const top = el('div', 'form-grid');
  top.append(pickBox, nameBox);
  const more = el('details', 'handover-more');
  more.append(el('summary', undefined, 'Abschnitte, Umfang und Kontext'), secBox, description.box);
  const actions = el('div', 'form-actions');
  actions.append(store, del, el('span', 'spacer'), button('Schließen', 'ghost', () => d.close()), save, copy);
  form.append(
    el('h2', undefined, 'AI Handover'),
    el('p', 'meta', 'Ein Markdown-Dokument zum Kopieren in ein Sprachmodell (z. B. Claude oder ChatGPT). Es verlässt CUONG OS erst, wenn Sie es kopieren oder speichern – prüfen Sie vorher, welche Daten enthalten sind.'),
    top,
    scope,
    task.box,
    answer.box,
    more,
    el('h3', undefined, 'Vorschau'),
    preview,
    stats,
    actions,
  );
  fillPick('');
  load(null);
  d.showModal();
  void render();
}
