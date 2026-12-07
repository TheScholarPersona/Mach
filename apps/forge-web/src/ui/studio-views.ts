/**
 * Studio (Stufe C): Ansichten und Formularlayout einer Tabelle bearbeiten.
 * Logik in @forge/studio-core (rein, getestet); hier nur Darstellung. Jede Änderung ändert den Entwurf.
 */
import { fieldType } from '@forge/field-types';
import type { AppDefinition, FieldDef, Filter, TableDef, ViewDef, ViewType } from '@forge/definition';
import { isRelativeDate, relativeDateLabel, RELATIVE_DATE_OPS } from '@forge/definition';
import type { Result } from '@forge/foundation';
import {
  STUDIO_VIEW_TYPES,
  addSection,
  addView,
  conditionsToFilter,
  dateFieldsOf,
  endDateFieldsOf,
  ensureForm,
  fieldsNotInForm,
  filterToConditions,
  groupFieldsOf,
  hideFormField,
  moveSection,
  moveView,
  operatorsFor,
  placeFormField,
  removeSection,
  removeView,
  setFormItem,
  updateSection,
  updateView,
  type Condition,
} from '@forge/studio-core';
import { fieldTypeLabel, OPERATOR_NAMES, viewTypeLabel } from './labels.ts';
import { button, el } from './dom.ts';
import { checkbox, input, labeled } from './controls.ts';
import { __ } from './i18n.ts';

export interface DesignerContext {
  draft(): AppDefinition;
  apply<T>(fn: (d: AppDefinition) => Result<T>, pick?: (v: T) => AppDefinition): Promise<T | null>;
  dialog: HTMLDialogElement;
  confirm(title: string, text: string): Promise<boolean>;
}

const LOCALE = 'de-DE';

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
const fieldOptions = (fs: FieldDef[]) => fs.map((f) => ({ value: f.id, label: f.label }));

// ====================== Ansichten ======================

export function viewsPanel(ctx: DesignerContext, t: TableDef): HTMLElement {
  const box = el('div', 'designer');
  const views = (ctx.draft().views ?? []).filter((v) => v.tableId === t.id);
  const list = el('div', 'field-list');
  if (!views.length) list.append(el('p', 'meta pad', __('Noch keine gespeicherten Ansichten – die App zeigt eine Standardtabelle.')));
  for (const v of views) {
    const row = el('div', 'field-row');
    row.dataset.viewId = v.id;
    const info = el('div', 'field-info');
    info.append(el('span', 'field-name', v.name));
    const tags = el('span', 'tags');
    tags.append(el('span', 'tag type', viewTypeLabel(v.type) ?? v.type));
    if (v.config?.filter) tags.append(el('span', 'tag', 'gefiltert'));
    if (v.config?.sort?.length) tags.append(el('span', 'tag', 'sortiert'));
    if (!viewTypeLabel(v.type)) tags.append(el('span', 'tag warn', __('als Tabelle angezeigt')));
    info.append(tags);
    const actions = el('div', 'field-actions');
    actions.append(
      button('↑', 'ghost small', () => ctx.apply((d) => moveView(d, v.id, -1)), __('„{name}“ nach oben', { name: v.name })),
      button('↓', 'ghost small', () => ctx.apply((d) => moveView(d, v.id, 1)), __('„{name}“ nach unten', { name: v.name })),
      button(__('Bearbeiten'), 'ghost small', () => openViewDialog(ctx, t, v)),
      button(__('Löschen'), 'ghost small danger', async () => {
        if (await ctx.confirm(__('Ansicht „{name}“ löschen?', { name: v.name }), __('Nur die Ansicht wird entfernt – Daten bleiben unverändert.'))) await ctx.apply((d) => removeView(d, v.id));
      }),
    );
    row.append(info, actions);
    list.append(row);
  }
  box.append(list, button(__('+ Ansicht'), 'primary', () => openViewDialog(ctx, t, null)));
  return box;
}

function openViewDialog(ctx: DesignerContext, t: TableDef, v: ViewDef | null): void {
  const { dialog } = ctx;
  const form = el('form', 'form');
  form.noValidate = true;
  form.append(el('h2', undefined, v ? __('Ansicht „{name}“', { name: v.name }) : __('Neue Ansicht für „{table}“', { table: t.name })));
  const grid = el('div', 'form-grid');
  const name = input('text', v?.name ?? '');
  grid.append(labeled(__('Name'), name));
  const typeOptions = STUDIO_VIEW_TYPES.map((x) => ({ value: x.type, label: viewTypeLabel(x.type) ?? x.label }));
  const typeSel = select(v && !STUDIO_VIEW_TYPES.some((x) => x.type === v.type) ? [...typeOptions, { value: v.type, label: v.type }] : typeOptions, v?.type ?? 'table', __('Ansichtstyp'));
  typeSel.disabled = !!v; // Typ einer bestehenden Ansicht bleibt (neue Ansicht anlegen)
  grid.append(labeled(__('Darstellung'), typeSel));

  const cfgBox = el('div', 'type-options');
  grid.append(cfgBox);
  let groupSel: HTMLSelectElement | null = null;
  let dateSel: HTMLSelectElement | null = null;
  let endSel: HTMLSelectElement | null = null;
  const renderCfg = () => {
    cfgBox.replaceChildren();
    groupSel = dateSel = endSel = null;
    const type = typeSel.value as ViewType;
    if (type === 'kanban') {
      const gs = groupFieldsOf(t);
      if (!gs.length) cfgBox.append(el('p', 'form-error', __('Für Kanban braucht die Tabelle ein Einfachauswahl-Feld.')));
      else cfgBox.append(labeled(__('Spalten nach'), (groupSel = select(fieldOptions(gs), v?.config?.groupFieldId, __('Spalten nach')))));
    }
    if (type === 'calendar' || type === 'timeline' || type === 'gantt') {
      const ds = dateFieldsOf(t);
      if (!ds.length) cfgBox.append(el('p', 'form-error', __('Dafür braucht die Tabelle ein Datumsfeld.')));
      else {
        cfgBox.append(labeled(__('Datum (Beginn)'), (dateSel = select(fieldOptions(ds), v?.config?.dateFieldId, __('Datum (Beginn)')))));
        cfgBox.append(labeled(__('Ende (optional)'), (endSel = select([{ value: '', label: __('— kein Ende —') }, ...fieldOptions(endDateFieldsOf(t))], v?.config?.endDateFieldId ?? '', __('Ende (optional)')))));
      }
    }
  };
  typeSel.addEventListener('change', renderCfg);
  renderCfg();

  // Nur beim Bearbeiten: Felder, Sortierung, Filter
  let readCols: (() => string[]) | null = null;
  let readSort: (() => { fieldId: string; dir: 'asc' | 'desc' }[]) | null = null;
  let readFilter: (() => Condition[] | null) | null = null;
  const extra = el('div', 'designer-extra');
  if (v) {
    const usable = t.fields.filter((f) => !f.archived && (fieldType(f.type).supported || f.type === 'formula'));
    // Felder
    const colsBox = el('fieldset', 'form-section');
    colsBox.append(el('legend', undefined, __('Angezeigte Felder')));
    const selected = new Set((v.config?.columns ?? []).filter((c) => !c.hidden).map((c) => c.fieldId));
    const order = [...(v.config?.columns ?? []).map((c) => c.fieldId), ...usable.map((f) => f.id)].filter((id, i, a) => a.indexOf(id) === i && usable.some((f) => f.id === id));
    const checks: { id: string; box: HTMLInputElement }[] = [];
    const colGrid = el('div', 'check-grid');
    for (const id of order) {
      const f = usable.find((x) => x.id === id)!;
      const c = checkbox(f.label, selected.size ? selected.has(id) : false);
      c.box.dataset.fieldId = id;
      checks.push({ id, box: c.box });
      colGrid.append(c.root);
    }
    colsBox.append(el('p', 'meta', __('Keine Auswahl = die ersten Felder der Tabelle.')), colGrid);
    readCols = () => checks.filter((c) => c.box.checked).map((c) => c.id);

    // Sortierung
    const sortable = usable.filter((f) => !['formula', 'multi_select', 'long_text'].includes(f.type));
    const s0 = v.config?.sort?.[0];
    const sortField = select([{ value: '', label: __('— Primärfeld —') }, ...fieldOptions(sortable)], s0?.fieldId ?? '', __('Sortieren nach'));
    const sortDir = select([{ value: 'asc', label: 'aufsteigend' }, { value: 'desc', label: 'absteigend' }], s0?.dir ?? 'asc', __('Richtung'));
    const sortRow = el('div', 'inline-row');
    sortRow.append(labeled(__('Sortieren nach'), sortField), labeled(__('Richtung'), sortDir));
    readSort = () => (sortField.value ? [{ fieldId: sortField.value, dir: sortDir.value as 'asc' | 'desc' }] : []);

    // Filter (UND-Liste)
    const fb = filterBuilder(usable, v.config?.filter);
    const filterBox = fb.root;
    readFilter = fb.read;
    extra.append(colsBox, sortRow, filterBox);
  }

  const err = el('div', 'form-error');
  const actions = el('div', 'form-actions');
  const save = el('button', 'primary', v ? __('Übernehmen') : __('Anlegen'));
  save.type = 'submit';
  actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => dialog.close()), save);
  form.append(grid, extra, err, actions);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const cfg = {
      ...(groupSel ? { groupFieldId: groupSel.value } : {}),
      ...(dateSel ? { dateFieldId: dateSel.value } : {}),
    };
    let ok: unknown;
    if (!v) {
      ok = await ctx.apply(
        (d) => addView(d, t.id, { name: name.value, type: typeSel.value as ViewType, ...cfg, ...(endSel?.value ? { endDateFieldId: endSel.value } : {}) }),
        (x) => x.def,
      );
    } else {
      let conds: Condition[] | null;
      try {
        conds = readFilter ? readFilter() : null;
      } catch (x) {
        err.textContent = (x as Error).message;
        return;
      }
      ok = await ctx.apply((d) =>
        updateView(d, v.id, {
          name: name.value,
          ...cfg,
          ...(endSel ? { endDateFieldId: endSel.value || null } : {}),
          ...(readCols ? { columns: readCols() } : {}),
          ...(readSort ? { sort: readSort() } : {}),
          ...(conds !== null ? { filter: conditionsToFilter(conds) } : {}),
        }),
      );
    }
    if (ok) dialog.close();
    else err.textContent = __('Nicht übernommen – siehe Meldung.');
  });
  dialog.replaceChildren(form);
  dialog.showModal();
  name.focus();
}

/**
 * Filter-Baukasten (UND-Liste von Bedingungen) – für Ansichten und Dashboard-Widgets.
 * `read()` liefert die Bedingungen, `null` bei einem zu komplexen (unverändert bleibenden) Filter; wirft bei ungültigen Werten.
 */
export function filterBuilder(fields: FieldDef[], filter: Filter | undefined, onChange?: () => void, legend = __('Filter (alle Bedingungen müssen zutreffen)')): { root: HTMLElement; read: () => Condition[] | null } {
  const filterBox = el('fieldset', 'form-section');
  filterBox.append(el('legend', undefined, legend));
  const conds = filterToConditions(filter);
  const filterable = fields.filter((f) => f.type !== 'formula' && operatorsFor(f).length);
  let readFilter: () => Condition[] | null = () => null;
  if (conds === null) {
    filterBox.append(el('p', 'meta', __('Dieser Filter ist zu komplex für den Baukasten und bleibt unverändert.')));
  } else {
    const rows: (() => Condition | null | 'invalid')[] = [];
    const list = el('div', 'cond-list');
    const addRow = (c?: Condition) => {
      const row = el('div', 'cond-row');
      const fSel = select(fieldOptions(filterable), c?.fieldId ?? filterable[0]?.id, __('Feld'));
      const opSel = el('select');
      opSel.setAttribute('aria-label', __('Bedingung'));
      const valWrap = el('span', 'cond-value');
      let readVal: () => { ok: true; value: unknown } | { ok: false } = () => ({ ok: true, value: undefined });
      const renderValue = (init?: unknown) => {
        const f = filterable.find((x) => x.id === fSel.value)!;
        valWrap.replaceChildren();
        if (['is_empty', 'is_not_empty'].includes(opSel.value)) {
          readVal = () => ({ ok: true, value: undefined });
          return;
        }
        const m = fieldType(f.type);
        const spec = { type: f.type, options: f.options as never, validation: f.validation };
        if (f.type === 'boolean' || f.type === 'single_select') {
          const opts = f.type === 'boolean' ? [{ value: 'true', label: __('Ja') }, { value: 'false', label: __('Nein') }] : (f.options?.choices ?? []).filter((x) => !x.archived).map((x) => ({ value: x.id, label: x.label }));
          const s = select(opts, init === undefined ? undefined : String(init), __('Wert'));
          valWrap.append(s);
          readVal = () => ({ ok: true, value: f.type === 'boolean' ? s.value === 'true' : s.value });
          return;
        }
        if (f.type === 'date' && RELATIVE_DATE_OPS.includes(opSel.value)) {
          // Datum: fester Tag oder relativ zu heute (ADR-0034) – „überfällig“ bleibt so jeden Tag richtig
          const mode = select([{ value: 'fixed', label: __('am Datum') }, { value: 'rel', label: __('heute ± Tage') }], isRelativeDate(init) ? 'rel' : 'fixed', __('Art des Datums'));
          mode.dataset.role = 'date-mode';
          const day = input('date', typeof init === 'string' ? init : '');
          day.setAttribute('aria-label', __('Wert'));
          const days = input('number', isRelativeDate(init) ? String(init.days ?? 0) : '0');
          days.step = '1';
          days.setAttribute('aria-label', __('Tage ab heute (negativ = Vergangenheit)'));
          days.dataset.role = 'rel-days';
          const hint = el('span', 'meta');
          const sync = () => {
            day.hidden = mode.value !== 'fixed';
            days.hidden = mode.value !== 'rel';
            const n = Number.parseInt(days.value || '0', 10);
            hint.textContent = mode.value === 'rel' && Number.isFinite(n) ? relativeDateLabel({ rel: 'today', days: n }) : '';
          };
          mode.addEventListener('change', sync);
          days.addEventListener('input', sync);
          sync();
          valWrap.append(mode, day, days, hint);
          readVal = () => {
            if (mode.value === 'rel') {
              const n = Number(days.value || '0');
              const v = { rel: 'today' as const, ...(n ? { days: n } : {}) };
              if (!isRelativeDate(v)) {
                days.classList.add('invalid');
                return { ok: false };
              }
              days.classList.remove('invalid');
              return { ok: true, value: v };
            }
            const p = m.parse(day.value, spec, { locale: LOCALE });
            if (!p.ok || p.value === null) {
              day.classList.add('invalid');
              return { ok: false };
            }
            day.classList.remove('invalid');
            return { ok: true, value: m.toJson(p.value, spec) };
          };
          return;
        }
        const i = input(f.type === 'date' ? 'date' : 'text', init === undefined || init === null ? '' : String(init).replace('.', f.type === 'currency' || f.type === 'decimal' ? ',' : '.'));
        i.setAttribute('aria-label', __('Wert'));
        valWrap.append(i);
        readVal = () => {
          const p = m.parse(i.value, spec, { locale: LOCALE });
          if (!p.ok || p.value === null) {
            i.classList.add('invalid');
            return { ok: false };
          }
          i.classList.remove('invalid');
          return { ok: true, value: m.toJson(p.value, spec) };
        };
      };
      const renderOps = (op?: string) => {
        const f = filterable.find((x) => x.id === fSel.value)!;
        opSel.replaceChildren(...operatorsFor(f).map((o) => {
          const opt = el('option', undefined, OPERATOR_NAMES[o] ?? o);
          opt.value = o;
          opt.selected = o === op;
          return opt;
        }));
      };
      renderOps(c?.op);
      renderValue(c?.value);
      fSel.addEventListener('change', () => {
        renderOps();
        renderValue();
      });
      opSel.addEventListener('change', () => renderValue());
      const read = () => {
        if (!row.isConnected) return null;
        const val = readVal();
        if (!val.ok) return 'invalid' as const;
        return { fieldId: fSel.value, op: opSel.value, ...(val.value !== undefined ? { value: val.value } : {}) };
      };
      rows.push(read);
      row.append(fSel, opSel, valWrap, button('✕', 'ghost small', () => {
        row.remove();
        onChange?.();
      }, __('Bedingung entfernen')));
      row.addEventListener('change', () => onChange?.());
      row.addEventListener('input', () => onChange?.());
      list.append(row);
    };
    for (const c of conds) addRow(c);
    filterBox.append(list);
    if (filterable.length) filterBox.append(button(__('+ Bedingung'), 'ghost small', () => {
      addRow();
      onChange?.();
    }));
    readFilter = () => {
      const out: Condition[] = [];
      for (const r of rows) {
        const x = r();
        if (x === 'invalid') throw new Error(__('Bitte die Werte der Filterbedingungen prüfen.'));
        if (x) out.push(x);
      }
      return out;
    };
  }
  return { root: filterBox, read: () => readFilter() };
}

// ====================== Formular ======================

export function formPanel(ctx: DesignerContext, t: TableDef): HTMLElement {
  const box = el('div', 'designer');
  const draft = ctx.draft();
  const form = draft.forms?.find((f) => f.tableId === t.id);
  if (!form) {
    box.append(
      el('p', 'meta', __('Noch kein eigenes Formular – die App zeigt alle Felder in Tabellenreihenfolge.')),
      button(__('Formular gestalten'), 'primary', () => ctx.apply((d) => ensureForm(d, t.id), (x) => x.def)),
    );
    return box;
  }
  const byId = new Map(t.fields.map((f) => [f.id, f] as const));
  const secs = form.layout.sections;
  secs.forEach((s, si) => {
    const card = el('section', 'form-designer-section');
    card.dataset.sectionId = s.id;
    const head = el('div', 'fds-head');
    const title = input('text', s.title ?? '');
    title.placeholder = __('Abschnitt ohne Titel');
    title.setAttribute('aria-label', __('Abschnittstitel'));
    title.addEventListener('change', () => ctx.apply((d) => updateSection(d, form.id, s.id, { title: title.value })));
    const cols = select([1, 2, 3, 4].map((n) => ({ value: String(n), label: n > 1 ? __('{n} Spalten', { n }) : __('1 Spalte') })), String(s.columns ?? 1), __('Spalten'));
    cols.addEventListener('change', () => ctx.apply((d) => updateSection(d, form.id, s.id, { columns: Number(cols.value) })));
    head.append(
      title,
      cols,
      button('↑', 'ghost small', () => ctx.apply((d) => moveSection(d, form.id, s.id, -1)), __('Abschnitt nach oben')),
      button('↓', 'ghost small', () => ctx.apply((d) => moveSection(d, form.id, s.id, 1)), __('Abschnitt nach unten')),
    );
    if (secs.length > 1) head.append(button('✕', 'ghost small danger', () => ctx.apply((d) => removeSection(d, form.id, s.id)), __('Abschnitt entfernen (Felder wandern in den Nachbarabschnitt)')));
    const items = el('div', 'fds-items');
    s.items.forEach((it, ii) => {
      const f = byId.get(it.fieldId);
      if (!f) return;
      const row = el('div', 'fds-item');
      row.dataset.fieldId = f.id;
      const name = el('span', 'field-name', `${f.type === 'formula' ? 'ƒ ' : ''}${f.label}${f.required ? ' *' : ''}`);
      const tag = el('span', 'tag type', fieldTypeLabel(f.type));
      const ctl = el('div', 'field-actions');
      ctl.append(
        button('↑', 'ghost small', () => ctx.apply((d) => (ii > 0 ? placeFormField(d, form.id, f.id, s.id, ii - 1) : si > 0 ? placeFormField(d, form.id, f.id, secs[si - 1]!.id, 999) : { ok: true, value: d })), __('„{name}“ nach oben', { name: f.label })),
        button('↓', 'ghost small', () => ctx.apply((d) => (ii < s.items.length - 1 ? placeFormField(d, form.id, f.id, s.id, ii + 2) : si < secs.length - 1 ? placeFormField(d, form.id, f.id, secs[si + 1]!.id, 0) : { ok: true, value: d })), __('„{name}“ nach unten', { name: f.label })),
      );
      if ((s.columns ?? 1) > 1) {
        const span = select(Array.from({ length: s.columns ?? 1 }, (_, k) => ({ value: String(k + 1), label: k === 0 ? __('schmal') : __('{n} Spalten breit', { n: k + 1 }) })), String(it.span ?? 1), __('Breite von „{name}“', { name: f.label }));
        span.addEventListener('change', () => ctx.apply((d) => setFormItem(d, form.id, f.id, { span: Number(span.value) })));
        ctl.append(span);
      }
      if (f.type !== 'formula') {
        const ro = checkbox('nur lesen', !!it.readOnly);
        ro.box.addEventListener('change', () => ctx.apply((d) => setFormItem(d, form.id, f.id, { readOnly: ro.box.checked })));
        ctl.append(ro.root);
      }
      if (!f.required) ctl.append(button(__('Ausblenden'), 'ghost small', () => ctx.apply((d) => hideFormField(d, form.id, f.id))));
      row.append(name, tag, ctl);
      items.append(row);
    });
    if (!s.items.length) items.append(el('p', 'meta pad', __('Leer – Felder mit ↑/↓ oder unten hinzufügen.')));
    card.append(head, items);
    box.append(card);
  });
  box.append(button(__('+ Abschnitt'), 'ghost', () => ctx.apply((d) => addSection(d, form.id, __('Neuer Abschnitt')), (x) => x.def)));
  const missing = fieldsNotInForm(draft, form.id);
  if (missing.length) {
    const hidden = el('section', 'form-designer-section');
    hidden.append(el('h3', undefined, __('Nicht im Formular')));
    for (const f of missing) {
      const row = el('div', 'fds-item');
      row.dataset.fieldId = f.id;
      row.append(
        el('span', 'field-name', f.label),
        el('span', 'tag type', fieldTypeLabel(f.type)),
        button(__('Hinzufügen'), 'ghost small', () => ctx.apply((d) => placeFormField(d, form.id, f.id, secs[secs.length - 1]!.id, 999))),
      );
      hidden.append(row);
    }
    box.append(hidden);
  }
  return box;
}
