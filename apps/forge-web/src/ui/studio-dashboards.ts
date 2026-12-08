/**
 * Studio (Stufe D4): Dashboards und Widgets bearbeiten. Logik in @forge/studio-core (rein, getestet),
 * Werte der Vorschau aus der Data Engine (aktive Revision) über die RPC-Schnittstelle.
 */
import type { DashboardDef, DashboardFilterDef, PeriodPreset, TableDef, WidgetDef } from '@forge/definition';
import type { WidgetOutcome } from '@forge/app-service';
import {
  addDashboardFilter,
  filterFieldsFor,
  removeDashboardFilter,
  updateDashboardFilter,
  addWidget,
  checkWidget,
  conditionsToFilter,
  groupFieldsForWidget,
  isDateField,
  measureFieldsOf,
  moveWidget,
  removeDashboard,
  removeWidget,
  updateDashboard,
  updateWidget,
} from '@forge/studio-core';
import { fieldType } from '@forge/field-types';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el } from './dom.ts';
import { input, labeled } from './controls.ts';
import { renderWidget, tooltip } from './dashboard.ts';
import { filterBuilder, type DesignerContext } from './studio-views.ts';
import { __ } from './i18n.ts';
import { BUCKET_NAMES, MEASURE_NAMES, PERIOD_NAMES, WIDGET_LABELS } from './labels.ts';

export interface DashboardDesignerContext extends DesignerContext {
  api: ForgeApi;
  appId: string;
  /** Nach dem Löschen des Dashboards (zur Tabellenansicht zurück). */
  onRemoved(): void;
}

const zone = () => ({ zoneOffsetMinutes: -new Date().getTimezoneOffset() });
const PREVIEW_ID = 'wdg_vorschau0000';

function select(options: { value: string; label: string }[], value: string | undefined, aria: string): HTMLSelectElement {
  const s = el('select');
  s.setAttribute('aria-label', aria);
  for (const o of options) {
    const opt = el('option', undefined, o.label);
    opt.value = o.value;
    opt.selected = o.value === value;
    s.append(opt);
  }
  return s;
}

/** Vorschau-Hinweis statt Fehler, wenn das Widget Felder/Tabellen nutzt, die erst mit dem Veröffentlichen existieren. */
function previewOutcome(o: WidgetOutcome): WidgetOutcome {
  if (!o.ok && (o.error.code === 'widget.field' || o.error.code === 'widget.table' || o.error.code.startsWith('query.'))) {
    return { ...o, error: { ...o.error, message: __('Vorschau nach dem Veröffentlichen – das Widget nutzt Felder oder Tabellen aus dem Entwurf.') } };
  }
  return o;
}

export function dashboardPanel(ctx: DashboardDesignerContext, dash: DashboardDef): HTMLElement {
  const box = el('div', 'designer');
  box.dataset.dashboardId = dash.id;

  // Kopf: Name, Beschreibung, Löschen
  const head = el('div', 'inline-row');
  const name = input('text', dash.name);
  name.addEventListener('change', () => ctx.apply((d) => updateDashboard(d, dash.id, { name: name.value })));
  const desc = input('text', dash.description ?? '');
  desc.placeholder = 'optional';
  desc.addEventListener('change', () => ctx.apply((d) => updateDashboard(d, dash.id, { description: desc.value })));
  head.append(labeled(__('Name'), name), labeled(__('Beschreibung'), desc));
  box.append(head);

  // Widgets
  const list = el('div', 'field-list');
  if (!dash.widgets.length) list.append(el('p', 'meta pad', __('Noch keine Widgets.')));
  for (const w of dash.widgets) {
    const row = el('div', 'field-row');
    row.dataset.widgetId = w.id;
    const info = el('div', 'field-info');
    info.append(el('span', 'field-name', w.title));
    const tags = el('span', 'tags');
    const t = ctx.draft().tables.find((x) => x.id === w.source.tableId);
    tags.append(el('span', 'tag type', WIDGET_LABELS[w.type]), el('span', 'tag', `${MEASURE_NAMES[w.measure.fn]} · ${t?.name ?? '?'}`), el('span', 'tag', __('Breite {n}', { n: w.width ?? 1 })));
    if (w.source.filter) tags.append(el('span', 'tag', 'gefiltert'));
    info.append(tags);
    const actions = el('div', 'field-actions');
    actions.append(
      button('↑', 'ghost small', () => ctx.apply((d) => moveWidget(d, dash.id, w.id, -1)), __('„{name}“ nach vorn', { name: w.title })),
      button('↓', 'ghost small', () => ctx.apply((d) => moveWidget(d, dash.id, w.id, 1)), __('„{name}“ nach hinten', { name: w.title })),
      button(__('Bearbeiten'), 'ghost small', () => openWidgetDialog(ctx, dash, w)),
      button(__('Löschen'), 'ghost small danger', async () => {
        if (await ctx.confirm(__('Widget „{name}“ löschen?', { name: w.title }), __('Nur das Widget wird entfernt – Daten bleiben unverändert.'))) await ctx.apply((d) => removeWidget(d, dash.id, w.id));
      }),
    );
    row.append(info, actions);
    list.append(row);
  }
  const tools = el('div', 'studio-actions');
  tools.append(
    button(__('+ Widget'), 'primary', () => openWidgetDialog(ctx, dash, null)),
    button(__('Dashboard löschen'), 'ghost danger', async () => {
      if (!(await ctx.confirm(__('Dashboard „{name}“ löschen?', { name: dash.name }), __('Das Dashboard wird beim Veröffentlichen entfernt. Daten bleiben unverändert.')))) return;
      const r = await ctx.apply((d) => removeDashboard(d, dash.id));
      if (r) ctx.onRemoved();
    }),
  );
  box.append(list, tools);

  // Filter für das ganze Dashboard (Stufe D5)
  const fsec = el('section', 'form-designer-section');
  fsec.append(el('h3', undefined, __('Filter für das ganze Dashboard')), el('p', 'meta', __('Ein Filter wirkt auf alle Widgets seiner Tabelle. Die Auswahl treffen die Betrachter; hier legen Sie die Voreinstellung fest.')));
  for (const f of dash.filters ?? []) {
    const t = ctx.draft().tables.find((x) => x.id === f.tableId);
    const field = t?.fields.find((x) => x.id === f.fieldId);
    const row = el('div', 'fds-item');
    row.dataset.filterId = f.id;
    const affected = dash.widgets.filter((w) => w.source.tableId === f.tableId).length;
    row.append(
      el('span', 'field-name', f.label),
      el('span', 'tag type', f.kind === 'period' ? __('Zeitraum') : __('Auswahl')),
      el('span', 'tag', `${t?.name ?? '?'} · ${field?.label ?? '?'}`),
      ...(f.kind === 'period' ? [el('span', 'tag', PERIOD_NAMES[f.defaultPeriod ?? 'all'])] : []),
      el('span', `tag${affected ? '' : ' warn'}`, affected === 1 ? __('wirkt auf 1 Widget') : affected ? __('wirkt auf {n} Widgets', { n: affected }) : __('wirkt auf kein Widget')),
    );
    const act = el('div', 'field-actions');
    act.append(
      button(__('Bearbeiten'), 'ghost small', () => openFilterDialog(ctx, dash, f)),
      button(__('Löschen'), 'ghost small danger', () => ctx.apply((d) => removeDashboardFilter(d, dash.id, f.id))),
    );
    row.append(act);
    fsec.append(row);
  }
  fsec.append(button(__('+ Filter'), 'ghost small', () => openFilterDialog(ctx, dash, null)));
  box.append(fsec);

  // Vorschau aller Widgets (Daten der aktiven Revision)
  if (dash.widgets.length) {
    const pv = el('section', 'dash-preview');
    pv.append(el('h3', undefined, __('Vorschau mit den aktuellen Daten')));
    const page = el('div', 'dashboard');
    const grid = el('div', 'dash-grid');
    const tip = tooltip(page);
    page.append(grid);
    pv.append(page);
    box.append(pv);
    grid.replaceChildren(...dash.widgets.map((w) => renderWidget(ctx.draft(), w, undefined, tip)));
    void Promise.all(dash.widgets.map((w) => ctx.api.widgetPreview(ctx.appId, w, zone()))).then((outs) => {
      grid.replaceChildren(...dash.widgets.map((w, i) => renderWidget(ctx.draft(), w, previewOutcome(outs[i]!), tip)));
    });
  }
  return box;
}

function openWidgetDialog(ctx: DashboardDesignerContext, dash: DashboardDef, w: WidgetDef | null): void {
  const { dialog } = ctx;
  const draft = ctx.draft();
  const tables = draft.tables.filter((t) => !t.archived);
  const form = el('form', 'form widget-dialog');
  form.noValidate = true;
  form.append(el('h2', undefined, w ? __('Widget „{name}“', { name: w.title }) : __('Neues Widget in „{name}“', { name: dash.name })));

  const grid = el('div', 'form-grid');
  const title = input('text', w?.title ?? '');
  const typeSel = select(Object.entries(WIDGET_LABELS).map(([value, label]) => ({ value, label })), w?.type ?? 'kpi', __('Darstellung'));
  const tableSel = select(tables.map((t) => ({ value: t.id, label: t.name })), w?.source.tableId ?? tables[0]?.id, __('Tabelle'));
  const fnSel = select(Object.entries(MEASURE_NAMES).map(([value, label]) => ({ value, label })), w?.measure.fn ?? 'count', __('Kennzahl'));
  const widthSel = select([1, 2, 3, 4].map((n) => ({ value: String(n), label: n === 4 ? __('volle Breite') : __('{n} von 4', { n }) })), String(w?.width ?? 1), __('Breite'));
  grid.append(labeled(__('Titel'), title), labeled(__('Darstellung'), typeSel), labeled(__('Tabelle'), tableSel), labeled(__('Breite'), widthSel), labeled(__('Kennzahl'), fnSel));

  const dyn = el('div', 'type-options');
  grid.append(dyn);
  let fieldSel: HTMLSelectElement | null = null;
  let groupSel: HTMLSelectElement | null = null;
  let bucketSel: HTMLSelectElement | null = null;
  let sortSel: HTMLSelectElement | null = null;
  let limitIn: HTMLInputElement | null = null;
  const filterHost = el('div');
  let readFilter: () => ReturnType<ReturnType<typeof filterBuilder>['read']> = () => [];
  let lastTable = '';

  const table = (): TableDef => draft.tables.find((t) => t.id === tableSel.value)!;
  const renderDyn = () => {
    const t = table();
    const keep = { f: fieldSel?.value ?? w?.measure.fieldId, g: groupSel?.value ?? w?.groupBy?.fieldId, b: bucketSel?.value ?? w?.groupBy?.bucket, s: sortSel?.value ?? w?.sort, l: limitIn?.value ?? String(w?.limit ?? 12) };
    if (t.id !== lastTable && lastTable) {
      keep.f = undefined;
      keep.g = undefined;
    }
    dyn.replaceChildren();
    fieldSel = groupSel = bucketSel = sortSel = null;
    limitIn = null;
    const fn = fnSel.value;
    const nums = measureFieldsOf(t);
    if (fn === 'count') fieldSel = select([{ value: '', label: __('Einträge') }, ...t.fields.filter((f) => !f.archived && fieldType(f.type).supported && f.type !== 'formula').map((f) => ({ value: f.id, label: __('gefüllte Werte: {field}', { field: f.label }) }))], keep.f ?? '', __('Gezählt werden'));
    else fieldSel = select(nums.map((f) => ({ value: f.id, label: f.label })), keep.f, __('Zahlenfeld'));
    dyn.append(labeled(fn === 'count' ? __('Gezählt werden') : __('Zahlenfeld'), fieldSel));
    if (fn !== 'count' && !nums.length) dyn.append(el('p', 'form-error', __('„{table}“ hat kein Zahlenfeld – bitte „Anzahl“ wählen.', { table: t.name })));
    if (typeSel.value !== 'kpi') {
      const gs = groupFieldsForWidget(draft, t).filter((f) => typeSel.value !== 'line' || isDateField(f));
      groupSel = select(gs.map((f) => ({ value: f.id, label: f.label })), keep.g, __('Gruppieren nach'));
      dyn.append(labeled(typeSel.value === 'line' ? __('Zeitachse') : __('Gruppieren nach'), groupSel));
      if (!gs.length) dyn.append(el('p', 'form-error', typeSel.value === 'line' ? __('Für einen Verlauf braucht die Tabelle ein Datumsfeld.') : __('Keine Felder zum Gruppieren.')));
      const g = t.fields.find((f) => f.id === groupSel!.value);
      if (isDateField(g)) {
        bucketSel = select(Object.entries(BUCKET_NAMES).map(([value, label]) => ({ value, label })), keep.b ?? 'month', __('Zeitraster'));
        dyn.append(labeled(__('Zeitraster'), bucketSel));
      }
      if (typeSel.value !== 'line') {
        sortSel = select([{ value: 'value_desc', label: __('größte zuerst') }, { value: 'value_asc', label: __('kleinste zuerst') }, { value: 'label', label: __('nach Bezeichnung') }], keep.s ?? 'value_desc', __('Sortierung'));
        dyn.append(labeled(__('Sortierung'), sortSel));
      }
      limitIn = input('number', keep.l);
      limitIn.min = '1';
      limitIn.max = '100';
      dyn.append(labeled(typeSel.value === 'line' ? __('Anzahl Zeiträume') : __('Höchstens Gruppen'), limitIn));
      groupSel.addEventListener('change', () => {
        renderDyn();
        schedule();
      });
    }
    if (t.id !== lastTable) {
      const fb = filterBuilder(t.fields.filter((f) => !f.archived && fieldType(f.type).supported), t.id === w?.source.tableId ? w?.source.filter : undefined, () => schedule(), __('Nur Einträge, bei denen …'));
      readFilter = fb.read;
      filterHost.replaceChildren(fb.root);
      lastTable = t.id;
    }
  };

  /** Aktuelle Eingabe als Widget (ohne ID); wirft bei ungültigen Filterwerten. */
  const read = (): Omit<WidgetDef, 'id'> => {
    const conds = readFilter();
    const filter = conds === null ? w?.source.filter : (conditionsToFilter(conds) ?? undefined);
    return {
      type: typeSel.value as WidgetDef['type'],
      title: title.value,
      width: Number(widthSel.value),
      source: { tableId: tableSel.value, ...(filter ? { filter } : {}) },
      measure: { fn: fnSel.value as WidgetDef['measure']['fn'], ...(fieldSel?.value ? { fieldId: fieldSel.value } : {}) },
      ...(groupSel?.value ? { groupBy: { fieldId: groupSel.value, ...(bucketSel ? { bucket: bucketSel.value as never } : {}) } } : {}),
      ...(sortSel ? { sort: sortSel.value as WidgetDef['sort'] } : {}),
      ...(limitIn ? { limit: Number(limitIn.value) || 12 } : {}),
    };
  };

  // Live-Prüfung und Vorschau
  const problems = el('ul', 'widget-problems');
  problems.setAttribute('role', 'status');
  const preview = el('div', 'widget-preview dashboard');
  const tip = tooltip(preview);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void refreshPreview(), 250);
  };
  const refreshPreview = async () => {
    let cur: Omit<WidgetDef, 'id'>;
    try {
      cur = read();
    } catch (e) {
      problems.replaceChildren(el('li', undefined, (e as Error).message));
      return;
    }
    const ps = checkWidget(draft, cur);
    problems.replaceChildren(...ps.map((p) => el('li', undefined, p.message)));
    const widget = { id: PREVIEW_ID, ...cur, title: cur.title || __('Vorschau') } as WidgetDef;
    if (ps.some((p) => p.code !== 'widget.title')) {
      preview.replaceChildren(renderWidget(draft, widget, undefined, tip));
      preview.querySelector('.widget-body')!.replaceChildren(el('p', 'meta', __('Vorschau erscheint, sobald die Angaben vollständig sind.')));
      return;
    }
    const my = ++seq;
    const o = previewOutcome(await ctx.api.widgetPreview(ctx.appId, widget, zone()));
    if (my !== seq) return; // veraltete Antwort
    preview.replaceChildren(renderWidget(draft, widget, o, tip));
  };
  for (const c of [typeSel, tableSel, fnSel]) c.addEventListener('change', () => {
    renderDyn();
    schedule();
  });
  form.addEventListener('change', schedule);
  title.addEventListener('input', schedule);
  renderDyn();

  const err = el('div', 'form-error');
  const actions = el('div', 'form-actions');
  const save = el('button', 'primary', w ? __('Übernehmen') : __('Hinzufügen'));
  save.type = 'submit';
  actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => dialog.close()), save);
  const side = el('div', 'widget-side');
  side.append(el('h3', undefined, __('Vorschau')), preview, problems);
  const cols = el('div', 'widget-dialog-cols');
  const left = el('div');
  left.append(grid, filterHost);
  cols.append(left, side);
  form.append(cols, err, actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    let cur: Omit<WidgetDef, 'id'>;
    try {
      cur = read();
    } catch (x) {
      err.textContent = (x as Error).message;
      return;
    }
    const r = w ? await ctx.apply((d) => updateWidget(d, dash.id, w.id, cur)) : await ctx.apply((d) => addWidget(d, dash.id, cur), (x) => x.def);
    if (r) dialog.close();
    else err.textContent = __('Nicht übernommen – siehe Meldung.');
  });
  dialog.replaceChildren(form);
  dialog.showModal();
  title.focus();
  void refreshPreview();
}

function openFilterDialog(ctx: DashboardDesignerContext, dash: DashboardDef, f: DashboardFilterDef | null): void {
  const { dialog } = ctx;
  const draft = ctx.draft();
  // Tabellen, die Widgets nutzen, zuerst
  const used = new Set(dash.widgets.map((w) => w.source.tableId));
  const tables = draft.tables.filter((t) => !t.archived).sort((a, b) => Number(used.has(b.id)) - Number(used.has(a.id)));
  const form = el('form', 'form');
  form.noValidate = true;
  form.append(el('h2', undefined, f ? __('Filter „{name}“', { name: f.label }) : __('Neuer Filter in „{name}“', { name: dash.name })));
  const grid = el('div', 'form-grid');
  const label = input('text', f?.label ?? '');
  const kindSel = select([{ value: 'period', label: __('Zeitraum') }, { value: 'choice', label: __('Auswahl') }], f?.kind ?? 'period', __('Art'));
  const tableSel = select(tables.map((t) => ({ value: t.id, label: t.name })), f?.tableId ?? tables[0]?.id, __('Tabelle'));
  grid.append(labeled(__('Bezeichnung'), label), labeled(__('Art'), kindSel), labeled(__('Tabelle'), tableSel));
  const dyn = el('div', 'type-options');
  grid.append(dyn);
  let fieldSel: HTMLSelectElement | null = null;
  let periodSel: HTMLSelectElement | null = null;
  const renderDyn = () => {
    dyn.replaceChildren();
    const t = draft.tables.find((x) => x.id === tableSel.value)!;
    const fields = filterFieldsFor(draft, t, kindSel.value as DashboardFilterDef['kind']);
    fieldSel = select(fields.map((x) => ({ value: x.id, label: x.label })), f?.fieldId, __('Feld'));
    dyn.append(labeled(__('Feld'), fieldSel));
    if (!fields.length) dyn.append(el('p', 'form-error', kindSel.value === 'period' ? __('„{table}“ hat kein Datumsfeld.', { table: t.name }) : __('„{table}“ hat kein Auswahl-, Ja/Nein- oder Verknüpfungsfeld.', { table: t.name })));
    periodSel = null;
    if (kindSel.value === 'period') {
      periodSel = select(Object.entries(PERIOD_NAMES).map(([value, l]) => ({ value, label: l })), f?.defaultPeriod ?? 'all', __('Voreinstellung'));
      dyn.append(labeled(__('Voreinstellung'), periodSel));
    }
    if (!used.has(t.id)) dyn.append(el('p', 'meta', __('Hinweis: Kein Widget dieses Dashboards nutzt diese Tabelle – der Filter hätte keine Wirkung.')));
    if (!label.value.trim() && fieldSel.selectedOptions[0]) label.placeholder = fieldSel.selectedOptions[0].textContent ?? '';
  };
  kindSel.addEventListener('change', renderDyn);
  tableSel.addEventListener('change', renderDyn);
  renderDyn();
  const err = el('div', 'form-error');
  const actions = el('div', 'form-actions');
  const save = el('button', 'primary', f ? __('Übernehmen') : __('Hinzufügen'));
  save.type = 'submit';
  actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => dialog.close()), save);
  form.append(grid, err, actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input0 = {
      kind: kindSel.value as DashboardFilterDef['kind'],
      label: label.value.trim() || label.placeholder,
      tableId: tableSel.value,
      fieldId: fieldSel?.value ?? '',
      ...(periodSel ? { defaultPeriod: periodSel.value as PeriodPreset } : {}),
    };
    const r = f ? await ctx.apply((d) => updateDashboardFilter(d, dash.id, f.id, input0)) : await ctx.apply((d) => addDashboardFilter(d, dash.id, input0), (x) => x.def);
    if (r) dialog.close();
    else err.textContent = __('Nicht übernommen – siehe Meldung.');
  });
  dialog.replaceChildren(form);
  dialog.showModal();
  label.focus();
}
