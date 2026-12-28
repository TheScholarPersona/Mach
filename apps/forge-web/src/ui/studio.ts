/**
 * CUONG OS Studio (Phase 4, erster Ausbau): Tabellen und Felder einer App bearbeiten.
 * Jede Bearbeitung ändert nur den ENTWURF (sofort gespeichert); Fachdaten ändern sich erst beim Veröffentlichen
 * über den Migrationsplan mit Vorschau und Bestätigung (docs/architecture/08, ADR-0009).
 * Bearbeitungslogik liegt in @forge/studio-core (rein, getestet); hier nur Darstellung.
 */
import { conversionClass, fieldType, type FieldType } from '@forge/field-types';
import { withIcon } from './icons.ts';
import type { AppDefinition, FieldDef, TableDef, RelationDef } from '@forge/definition';
import type { MigrationPlan } from '@forge/data-engine';
import type { Result } from '@forge/foundation';
import {
  changeRelation, tableFromCsv, FIELD_TYPE_CATALOG,
  addField,
  addReferenceField,
  addDashboard,
  setFileLimits,
  addFormulaField,
  addRollupField,
  rollupAggregatesFor,
  rollupSources,
  rollupTargetFields,
  setRollup,
  type RollupInput,
  FORMULA_FUNCTIONS,
  FORMULA_RESULT_TYPES,
  formulaSource,
  previewFormula,
  setFormula,
  type FormulaInput,
  type FormulaResultType,
  isInverseField,
  setRelationOnDelete,
  addTable,
  canBeUnique,
  changeFieldType,
  moveField,
  removeField,
  removeTable,
  renameApp,
  renameTable,
  setChoices,
  setFieldArchived,
  setTableArchived,
  startDraft,
  updateField,
} from '@forge/studio-core';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { checkbox, input, labeled } from './controls.ts';
import { relationGraph } from './graph.ts';
import { formPanel, viewsPanel, type DesignerContext } from './studio-views.ts';
import { dashboardPanel } from './studio-dashboards.ts';
import { automationsPanel } from './studio-automations.ts';
import { csvTableDialog, relationDialog } from './studio-data.ts';
import { openSaveTemplateDialog } from './templates.ts';
import { openAiDraftDialog } from './ai-draft.ts';
import { fieldGroupLabel, fieldTypeLabel } from './labels.ts';
import { __ } from './i18n.ts';

interface StudioState {
  appId: string;
  active: AppDefinition;
  draft: AppDefinition;
  isDraft: boolean;
  tableId: string;
  errors: string[];
  /** Feldliste einer Tabelle oder Beziehungsübersicht. */
  panel: 'table' | 'graph' | 'dashboard' | 'automations';
  /** Gewähltes Dashboard (panel = 'dashboard'). */
  dashboardId: string | null;
  /** Unterbereich einer Tabelle (Stufe C). */
  sub: 'fields' | 'views' | 'form';
}

const SEVERITY_LABEL = { safe: __('sicher'), lossy: __('verlustbehaftet'), destructive: __('destruktiv') };

export async function startStudio(root: HTMLElement, api: ForgeApi, appId: string, onPublished: () => Promise<void>, onDeleted?: () => Promise<void>): Promise<void> {
  const { definition, isDraft } = await api.getDraft(appId);
  const active = await api.getDefinition(appId);
  const state: StudioState = {
    appId,
    active,
    draft: definition,
    isDraft,
    tableId: definition.tables.find((t) => !t.archived)?.id ?? definition.tables[0]!.id,
    errors: [],
    panel: 'table',
    dashboardId: null,
    sub: 'fields',
  };

  const bar = el('div', 'studio-bar');
  const tablesNav = el('nav', 'studio-tables');
  tablesNav.setAttribute('aria-label', __('Tabellen'));
  const main = el('div', 'studio-main');
  const layout = el('div', 'studio-layout');
  layout.append(tablesNav, main);
  const dialog = el('dialog', 'sheet');
  root.replaceChildren(bar, layout, dialog);

  const table = (): TableDef => state.draft.tables.find((t) => t.id === state.tableId) ?? state.draft.tables[0]!;
  const activeTable = (id: string) => state.active.tables.find((t) => t.id === id);
  const activeField = (tableId: string, fieldId: string) => activeTable(tableId)?.fields.find((f) => f.id === fieldId);

  /** Wendet eine studio-core-Operation an und speichert den Entwurf sofort. */
  async function apply<T>(fn: (d: AppDefinition) => Result<T>, pick: (v: T) => AppDefinition = (v) => v as unknown as AppDefinition): Promise<T | null> {
    const base = state.isDraft ? state.draft : startDraft(state.active, { nowIso: () => new Date().toISOString() });
    const r = fn(base);
    if (!r.ok) {
      toast(r.error.message, 'bad');
      return null;
    }
    const next = pick(r.value);
    const saved = await api.saveDraft(state.appId, next);
    if (!saved.ok) {
      toast(saved.error.message, 'bad');
      return null;
    }
    state.draft = next;
    state.isDraft = true;
    state.errors = saved.value.issues.filter((i) => i.severity === 'error').map((i) => `${i.message} (${i.path})`);
    render();
    return r.value;
  }

  function relationActions(rel:RelationDef) {
    const row=el('div','diag-actions');
    const src=state.draft.tables.find(t=>t.id===rel.from.tableId)!;
    const field=src?.fields.find(f=>f.id===rel.from.fieldId);
    const target=state.draft.tables.find(t=>t.id===rel.to.tableId)!;
    if(!src || !field || !target) {row.append(el('p','form-error',__('Unvollständige Beziehungsenden: ')+rel.from.tableId+' · '+rel.from.fieldId+' → '+rel.to.tableId));return row;}
    const edit=(retarget:boolean)=>relationDialog(dialog,api,state.active,state.draft,rel,retarget,async c=>!!await apply(d=>changeRelation(d,c,!!state.active.relations?.some(r=>r.id===c.relationId))));
    row.append(el('strong',undefined,src.name+' · '+field.label+' → '+target.name),button(__('Beziehung lösen'),'ghost',()=>edit(false)),button(__('Zieltabelle ändern'),'ghost',()=>edit(true)));
    return row;
  }
  function render(): void {
    renderBar();
    renderTables();
    if (state.panel === 'graph') {
      main.replaceChildren(
        el('h2', undefined, 'Beziehungen'),
        relationGraph(state.draft, (id) => {
          state.tableId = id;
          state.panel = 'table';
          render();
        }, state.tableId),
        ...(state.draft.relations ?? []).map(relationActions),
      );
    } else if (state.panel === 'dashboard') {
      const dash = (state.draft.dashboards ?? []).find((d) => d.id === state.dashboardId);
      if (!dash) {
        state.panel = 'table';
        return render();
      }
      main.replaceChildren(
        el('h2', undefined, __('Dashboard „{name}“', { name: dash.name })),
        dashboardPanel(
          {
            draft: () => state.draft,
            apply: (fn, pick) => apply(fn, pick),
            dialog,
            confirm: confirmDialog,
            api,
            appId: state.appId,
            onRemoved: () => {
              state.panel = 'table';
              render();
            },
          },
          dash,
        ),
      );
    } else if (state.panel === 'automations') {
      main.replaceChildren(
        el('h2', undefined, 'Automationen'),
        automationsPanel({ draft: () => state.draft, active: () => state.active, apply: (fn, pick) => apply(fn, pick), dialog, confirm: confirmDialog, api, appId: state.appId }),
      );
    } else renderTable();
  }

  function renderBar(): void {
    const title = el('div', 'studio-title');
    const name = el('h1', undefined, state.draft.app.name);
    title.append(el('span', 'eyebrow', __('Studio')), name);
    const status = el('span', `status ${state.isDraft ? 'warn' : 'ok'}`, state.isDraft ? __('Entwurf · Revision {rev}', { rev: state.draft.app.revision }) : __('Veröffentlicht · Revision {rev}', { rev: state.active.app.revision }));
    status.dataset.role = 'draft-status';
    const actions = el('div', 'studio-actions');
    actions.append(
      button(__('App umbenennen'), 'ghost', () =>
        prompt(__('App umbenennen'), state.draft.app.name, (v) => apply((d) => renameApp(d, v))),
      ),
      button(__('Als Vorlage …'), 'ghost', () => openSaveTemplateDialog(api, state.appId, state.active.app.name, state.isDraft)),
    );
    // KI-Entwurf (ADR-0078): nur ergänzen; das Ergebnis wird ein normaler Entwurf (Migrationsplan beim Veröffentlichen)
    const aiBtn = withIcon(
      button(__('Mit KI ergänzen …'), 'ghost', () =>
        openAiDraftDialog({
          api,
          base: state.isDraft ? state.draft : startDraft(state.active, { nowIso: () => new Date().toISOString() }),
          onAccept: async (definition) => {
            const r = await apply(() => ({ ok: true, value: definition }));
            if (r) toast(__('Ergänzung als Entwurf übernommen – zum Abschluss veröffentlichen'));
            return !!r;
          },
        }),
      ),
      'bolt',
    );
    aiBtn.dataset.role = 'studio-ai';
    actions.prepend(aiBtn);
    // App endgültig löschen (Stufe A2): Bestätigung durch den Namen, vorher Schnappschuss
    if (onDeleted) {
      const del = button(__('App löschen …'), 'ghost danger', () => openDeleteApp(api, state.appId, state.active.app.name, onDeleted));
      del.dataset.role = 'app-delete';
      actions.append(del);
    }
    if (state.isDraft) {
      actions.append(
        button(__('Entwurf verwerfen'), 'ghost danger', async () => {
          if (!(await confirmDialog(__('Entwurf verwerfen?'), __('Alle unveröffentlichten Änderungen gehen verloren. Daten sind nicht betroffen.')))) return;
          await api.discardDraft(state.appId);
          state.draft = state.active;
          state.isDraft = false;
          state.errors = [];
          render();
          toast(__('Entwurf verworfen'));
        }),
        button(__('Veröffentlichen …'), 'primary', () => openPublish()),
      );
    }
    bar.replaceChildren(title, status, actions);
    if (state.errors.length) {
      const box = el('div', 'notice bad');
      box.append(el('strong', undefined, __('Der Entwurf kann so noch nicht veröffentlicht werden:')));
      const ul = el('ul');
      for (const e of state.errors.slice(0, 5)) ul.append(el('li', undefined, e));
      box.append(ul);
      bar.append(box);
    }
  }

  function renderTables(): void {
    const items = state.draft.tables.map((t) => {
      const b = withIcon(button(t.name + (t.archived ? __(' (archiviert)') : ''), `studio-table${t.id === state.tableId && state.panel === 'table' ? ' active' : ''}${t.archived ? ' archived' : ''}`, () => {
        state.tableId = t.id;
        state.panel = 'table';
        render();
      }), 'table');
      if (!activeTable(t.id)) b.append(el('span', 'tag', 'neu'));
      return b;
    });
    const graphBtn = withIcon(button(__('Beziehungen'), `studio-table${state.panel === 'graph' ? ' active' : ''}`, () => {
      state.panel = 'graph';
      render();
    }), 'mind');
    graphBtn.dataset.role = 'relations';
    const autoBtn = withIcon(button(__('Automationen') + ((state.draft.automations ?? []).length ? ` (${state.draft.automations!.length})` : ''), `studio-table${state.panel === 'automations' ? ' active' : ''}`, () => {
      state.panel = 'automations';
      render();
    }), 'bolt');
    autoBtn.dataset.role = 'studio-automations';
    const dashItems = (state.draft.dashboards ?? []).map((d) => {
      const b = withIcon(button(d.name, `studio-table${state.panel === 'dashboard' && d.id === state.dashboardId ? ' active' : ''}`, () => {
        state.panel = 'dashboard';
        state.dashboardId = d.id;
        render();
      }), 'dashboard');
      b.dataset.dashboardId = d.id;
      if (!(state.active.dashboards ?? []).some((x) => x.id === d.id)) b.append(el('span', 'tag', 'neu'));
      return b;
    });
    const addDash = button(__('+ Dashboard'), 'ghost small', () =>
      prompt(__('Neues Dashboard'), '', async (v) => {
        const r = await apply(
          (d) => addDashboard(d, v),
          (x) => x.def,
        );
        if (r) {
          state.panel = 'dashboard';
          state.dashboardId = r.dashboardId;
          render();
        }
      }),
    );
    tablesNav.replaceChildren(
      graphBtn,
      autoBtn,
      el('div', 'side-label', __('Dashboards')),
      ...dashItems,
      addDash,
      el('div', 'side-label', __('Tabellen')),
      ...items,
      button(__('Tabelle aus CSV importieren'),'ghost small',()=>csvTableDialog(dialog,async(name,headers,rows)=>{
        const result=await apply(d=>tableFromCsv(d,name,headers,rows),r=>r.def);
        if(!result)return false;
        state.tableId=result.tableId;state.panel='table';render();return true;
      })),
      button(__('+ Tabelle'), 'ghost small', () =>
        prompt(__('Neue Tabelle'), '', async (v) => {
          const r = await apply(
            (d) => addTable(d, v),
            (x) => x.def,
          );
          if (r) {
            state.tableId = r.tableId;
            render();
          }
        }),
      ),
    );
  }

  function renderTable(): void {
    const t = table();
    const head = el('div', 'studio-table-head');
    head.append(el('h2', undefined, t.name));
    const tActions = el('div', 'studio-actions');
    tActions.append(button(__('Umbenennen'), 'ghost small', () => prompt(__('Tabelle umbenennen'), t.name, (v) => apply((d) => renameTable(d, t.id, v)))));
    if (!t.archived) tActions.append(button(__('Archivieren'), 'ghost small', () => {
      const blockers=(state.draft.relations??[]).filter(r=>r.from.tableId===t.id || r.to.tableId===t.id);
      if(!blockers.length) return apply(d=>setTableArchived(d,t.id,true));
      const box=el('div','form');box.append(el('h2',undefined,__('Archivierung von „{table}“ blockiert', { table: t.name })),el('p',undefined,__('Zuerst alle betroffenen Beziehungen lösen oder umstellen.')),...blockers.map(relationActions),button(__('Schließen'),'ghost',()=>dialog.close()));
      dialog.replaceChildren(box);dialog.showModal();
    }));
    else {
      tActions.append(button(__('Wiederherstellen'), 'ghost small', () => apply((d) => setTableArchived(d, t.id, false))));
      const wasArchived = activeTable(t.id)?.archived || !activeTable(t.id);
      if (wasArchived) {
        tActions.append(
          button(__('Endgültig löschen'), 'ghost small danger', async () => {
            if (!(await confirmDialog(__('„{name}“ löschen?', { name: t.name }), __('Die Tabelle und alle ihre Daten werden beim Veröffentlichen endgültig gelöscht. Vorher wird ein Schnappschuss angelegt.')))) return;
            await apply((d) => removeTable(d, t.id));
            state.tableId = state.draft.tables[0]!.id;
            render();
          }),
        );
      }
    }
    head.append(tActions);

    const subnav = el('nav', 'subtabs');
    subnav.setAttribute('aria-label', __('Bereich'));
    for (const [k, label] of [['fields', __('Felder')], ['views', __('Ansichten')], ['form', __('Formular')]] as const) {
      const b = button(label, `tab${state.sub === k ? ' active' : ''}`, () => {
        state.sub = k;
        render();
      });
      b.dataset.sub = k;
      b.setAttribute('aria-current', String(state.sub === k));
      subnav.append(b);
    }
    const designer: DesignerContext = { draft: () => state.draft, apply: (fn, pick) => apply(fn, pick), dialog, confirm: confirmDialog };
    if (state.sub === 'views') return void main.replaceChildren(head, subnav, viewsPanel(designer, t));
    if (state.sub === 'form') return void main.replaceChildren(head, subnav, formPanel(designer, t));
    const list = el('div', 'field-list');
    t.fields.forEach((f, i) => list.append(fieldRow(t, f, i)));
    const add = button(__('+ Feld hinzufügen'), 'primary', () => openFieldDialog(t, null));
    main.replaceChildren(head, subnav, list, add);
  }

  function fieldRow(t: TableDef, f: FieldDef, i: number): HTMLElement {
    const row = el('div', `field-row${f.archived ? ' archived' : ''}`);
    row.dataset.fieldId = f.id;
    const info = el('div', 'field-info');
    info.append(el('span', 'field-name', f.label));
    const tags = el('span', 'tags');
    const tag = (s: string, cls = '') => tags.append(el('span', `tag ${cls}`, s));
    tag(fieldTypeLabel(f.type), 'type');
    if (f.id === t.primaryFieldId) tag(__('Primärfeld'));
    if (f.required) tag(__('Pflicht'));
    if (f.unique) tag(__('eindeutig'));
    if (f.archived) tag('archiviert', 'warn');
    const supported = fieldType(f.type).supported;
    if (!supported) tag('bearbeitbar ab 0.3');
    if (f.type === 'formula') info.append(el('code', 'formula-src', formulaSource(state.draft, t.id, f.id)));
    if (f.type === 'rollup') info.append(el('code', 'formula-src', rollupSummary(t, f)));
    const old = activeField(t.id, f.id);
    if (!old) tag('neu', 'new');
    else if (old.type !== f.type || JSON.stringify(old.options ?? {}) !== JSON.stringify(f.options ?? {})) tag('geändert', 'new');
    info.append(tags);
    const actions = el('div', 'field-actions');
    actions.append(
      button('↑', 'ghost small', () => apply((d) => moveField(d, t.id, f.id, -1)), __('„{name}“ nach oben', { name: f.label })),
      button('↓', 'ghost small', () => apply((d) => moveField(d, t.id, f.id, 1)), __('„{name}“ nach unten', { name: f.label })),
    );
    if (!f.archived && supported) actions.append(button(__('Bearbeiten'), 'ghost small', () => openFieldDialog(t, f)));
    if (f.id !== t.primaryFieldId && f.type !== 'reference') {
      if (!f.archived) actions.append(button(__('Archivieren'), 'ghost small', () => apply((d) => setFieldArchived(d, t.id, f.id, true))));
      else actions.append(button(__('Wiederherstellen'), 'ghost small', () => apply((d) => setFieldArchived(d, t.id, f.id, false))));
    }
    // Endgültig löschen: nur wenn das Feld bereits archiviert VERÖFFENTLICHT ist oder nie veröffentlicht wurde.
    if (f.archived && (!old || old.archived)) {
      actions.append(
        button(__('Löschen'), 'ghost small danger', async () => {
          if (old && !(await confirmDialog(__('„{name}“ endgültig löschen?', { name: f.label }), __('Alle Werte dieses Feldes werden beim Veröffentlichen gelöscht. Vorher wird ein Schnappschuss angelegt.')))) return;
          await apply((d) => removeField(d, t.id, f.id));
        }),
      );
    }
    row.append(info, actions);
    void i;
    return row;
  }

  // ---------- Felddialog ----------
  function openFieldDialog(t: TableDef, f: FieldDef | null): void {
    const form = el('form', 'form');
    form.noValidate = true;
    form.append(el('h2', undefined, f ? __('Feld „{name}“', { name: f.label }) : __('Neues Feld in „{table}“', { table: t.name })));
    const grid = el('div', 'form-grid');

    const labelInput = input('text', f?.label ?? '');
    grid.append(labeled(__('Bezeichnung'), labelInput));

    const typeSel = el('select');
    const allowed = FIELD_TYPE_CATALOG.filter((c) => !f || c.type === f.type || conversionClass(f.type, c.type) !== null);
    let group = '';
    let og: HTMLOptGroupElement | null = null;
    for (const c of allowed) {
      if (c.group !== group) {
        og = el('optgroup');
        group = c.group;
        og.label = fieldGroupLabel(c.group);
        typeSel.append(og);
      }
      const o = el('option', undefined, fieldTypeLabel(c.type));
      o.value = c.type;
      o.selected = (f?.type ?? 'text') === c.type;
      og!.append(o);
    }
    grid.append(labeled(f ? __('Typ (nur verträgliche Typen)') : __('Typ'), typeSel));

    const req = checkbox(__('Pflichtfeld'), !!f?.required);
    const uniq = checkbox(__('Eindeutig (keine doppelten Werte)'), !!f?.unique);
    grid.append(req.root, uniq.root);

    const opts = el('div', 'type-options');
    grid.append(opts);
    let targetSel: HTMLSelectElement | null = null;
    let inverseInput: HTMLInputElement | null = null;
    let cardSel: HTMLSelectElement | null = null;
    let ruleSel: HTMLSelectElement | null = null;
    const relOf = f ? (state.draft.relations ?? []).find((r) => r.from.fieldId === f.id) : undefined;
    let choiceRows: { id?: string; input: HTMLInputElement }[] = [];
    let scaleInput: HTMLInputElement | null = null;
    let currencyInput: HTMLInputElement | null = null;
    let formulaRead: (() => FormulaInput) | null = null;
    let rollupRead: (() => RollupInput | null) | null = null;
    let maxFilesInput: HTMLInputElement | null = null;
    let maxSizeInput: HTMLInputElement | null = null;

    const renderOptions = () => {
      const type = typeSel.value as FieldType;
      uniq.root.hidden = !canBeUnique(type);
      req.root.hidden = type === 'created_at' || type === 'updated_at' || type === 'formula' || type === 'rollup';
      opts.replaceChildren();
      scaleInput = currencyInput = null;
      formulaRead = null;
      rollupRead = null;
      maxFilesInput = maxSizeInput = null;
      if (type === 'file' || type === 'image') {
        maxFilesInput = input('number', String(f?.type === type && typeof f!.options?.maxFiles === 'number' ? f!.options.maxFiles : 10));
        maxFilesInput.min = '1';
        maxFilesInput.max = '50';
        maxSizeInput = input('number', String(f?.type === type && typeof f!.options?.maxSizeMB === 'number' ? f!.options.maxSizeMB : 25));
        maxSizeInput.min = '1';
        maxSizeInput.max = '100';
        opts.append(labeled(type === 'image' ? __('Höchstens Bilder je Eintrag') : __('Höchstens Dateien je Eintrag'), maxFilesInput), labeled(__('Höchstgröße je Datei (MB)'), maxSizeInput));
        if (type === 'image') opts.append(el('p', 'meta', __('Erlaubt: PNG, JPEG, GIF, WebP, AVIF. Auf iPhone/iPad sind Kamera und Fotomediathek wählbar.')));
      }
      if (type === 'formula') {
        formulaRead = formulaEditor(opts, t, f);
        return;
      }
      if (type === 'rollup') {
        rollupRead = rollupEditor(opts, t, f);
        return;
      }
      const same = f && f.type === type;
      if (type === 'decimal' || type === 'percent' || type === 'currency') {
        scaleInput = input('number', String(same && typeof f!.options?.scale === 'number' ? f!.options.scale : 2));
        scaleInput.min = '0';
        scaleInput.max = '6';
        opts.append(labeled(type === 'percent' ? __('Nachkommastellen des Anteils') : __('Nachkommastellen'), scaleInput));
        if (type === 'currency') {
          currencyInput = input('text', same ? String(f!.options?.currency ?? 'EUR') : 'EUR');
          currencyInput.maxLength = 3;
          opts.append(labeled(__('Währung (ISO, z. B. EUR)'), currencyInput));
        }
      }
      if (type === 'reference' && !(f && isInverseField(state.draft, f.id))) {
        if (!f) {
          targetSel = el('select');
          for (const x of state.draft.tables.filter((y) => !y.archived)) {
            const o = el('option', undefined, x.name);
            o.value = x.id;
            targetSel.append(o);
          }
          opts.append(labeled(__('Verknüpft mit Tabelle'), targetSel));
          // n:m (ADR-0057): mehrere Einträge der Zieltabelle je Eintrag
          cardSel = el('select');
          cardSel.dataset.role = 'reference-cardinality';
          for (const [v, l] of [['one', __('genau ein Eintrag (n:1)')], ['many', __('mehrere Einträge (n:m)')]] as const) {
            const o = el('option', undefined, l);
            o.value = v;
            cardSel.append(o);
          }
          opts.append(labeled(__('Je Eintrag verknüpft'), cardSel));
          inverseInput = input('text', t.name);
          opts.append(labeled(__('Rückwärtsfeld in der Zieltabelle (leer = keins)'), inverseInput));
        } else {
          const target = state.draft.tables.find((x) => x.id === relOf?.to.tableId);
          opts.append(el('p', 'meta', __('Verknüpft mit „{table}“', { table: target?.name ?? '?' }) + (relOf?.kind === 'many_to_many' ? __(' · mehrere Einträge (n:m)') : '')));
          if(relOf) opts.append(relationActions(relOf));
        }
        ruleSel = el('select');
        for (const [v, l] of [['restrict', __('Löschen blockieren, solange verknüpft')], ['set_null', __('Verknüpfung leeren')], ['cascade', __('Mitlöschen (Papierkorb)')]] as const) {
          const o = el('option', undefined, l);
          o.value = v;
          o.selected = (relOf?.onDelete ?? 'restrict') === v;
          ruleSel.append(o);
        }
        opts.append(labeled(__('Wenn der verknüpfte Eintrag gelöscht wird'), ruleSel));
      }
      if (type === 'single_select' || type === 'multi_select') {
        const box = el('div', 'choices');
        box.append(el('span', 'field-label', __('Auswahloptionen')));
        const list = el('div', 'choice-list');
        const existing = f && (f.type === 'single_select' || f.type === 'multi_select') ? (f.options?.choices ?? []).filter((c) => !c.archived) : [];
        choiceRows = [];
        const addRow = (id: string | undefined, label: string) => {
          const r = el('div', 'choice-row');
          const i = input('text', label);
          i.setAttribute('aria-label', __('Option'));
          const entry = { ...(id ? { id } : {}), input: i };
          choiceRows.push(entry);
          r.append(
            i,
            button('✕', 'ghost small', () => {
              choiceRows = choiceRows.filter((x) => x !== entry);
              r.remove();
            }, __('Option entfernen (wird archiviert)')),
          );
          list.append(r);
        };
        for (const c of existing) addRow(c.id, c.label);
        if (!existing.length) addRow(undefined, '');
        box.append(list, button(__('+ Option'), 'ghost small', () => addRow(undefined, '')));
        opts.append(box);
      }
    };
    typeSel.addEventListener('change', renderOptions);
    renderOptions();

    const err = el('div', 'form-error');
    const actions = el('div', 'form-actions');
    const save = el('button', 'primary', f ? __('Übernehmen') : __('Hinzufügen'));
    save.type = 'submit';
    actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => dialog.close()), save);
    form.append(grid, err, actions);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const type = typeSel.value as FieldType;
      const options: Record<string, unknown> = {};
      if (scaleInput) options.scale = Math.max(0, Math.min(6, Number(scaleInput.value) || 0));
      if (currencyInput) options.currency = currencyInput.value.trim().toUpperCase();
      const choices = choiceRows.map((c) => ({ ...(c.id ? { id: c.id } : {}), label: c.input.value })).filter((c) => c.label.trim());
      const isSelect = type === 'single_select' || type === 'multi_select';
      if (isSelect) options.choices = choices.map((c) => ({ id: c.id ?? '', label: c.label.trim() }));
      const limits = maxFilesInput && maxSizeInput ? { maxFiles: Math.round(Number(maxFilesInput.value) || 10), maxSizeMB: Number(maxSizeInput.value) || 25 } : null;
      if (limits && !f) Object.assign(options, limits);

      const ok = await apply((d): Result<{ def: AppDefinition }> => {
        if (type === 'formula' && formulaRead) {
          const fi = formulaRead();
          if (!f) {
            const a = addFormulaField(d, t.id, labelInput.value, fi);
            return a.ok ? { ok: true, value: { def: a.value.def } } : a;
          }
          const r1 = updateField(d, t.id, f.id, { label: labelInput.value });
          const r2 = r1.ok ? setFormula(r1.value, t.id, f.id, fi) : r1;
          return r2.ok ? { ok: true, value: { def: r2.value } } : r2;
        }
        if (type === 'rollup' && rollupRead) {
          const ri = rollupRead();
          if (!ri) return { ok: false, error: { code: 'studio.rollup_source', message: __('Diese Tabelle hat keine Verknüpfung, über die sich Einträge zusammenfassen lassen.') } } as Result<never>;
          if (!f) {
            const a = addRollupField(d, t.id, labelInput.value, ri);
            return a.ok ? { ok: true, value: { def: a.value.def } } : a;
          }
          const r1 = updateField(d, t.id, f.id, { label: labelInput.value });
          const r2 = r1.ok ? setRollup(r1.value, t.id, f.id, ri) : r1;
          return r2.ok ? { ok: true, value: { def: r2.value } } : r2;
        }
        if (!f && type === 'reference') {
          const a = addReferenceField(d, t.id, {
            label: labelInput.value,
            targetTableId: targetSel!.value,
            required: req.box.checked,
            inverseLabel: inverseInput!.value.trim() || null,
            onDelete: ruleSel!.value as 'restrict' | 'set_null' | 'cascade',
            ...(cardSel?.value === 'many' ? { multiple: true } : {}),
          });
          return a.ok ? { ok: true, value: { def: a.value.def } } : a;
        }
        if (!f) {
          const a = addField(d, t.id, { label: labelInput.value, type, required: req.box.checked, unique: uniq.box.checked, ...(Object.keys(options).length ? { options } : {}) });
          return a.ok ? { ok: true, value: { def: a.value.def } } : a;
        }
        let r = updateField(d, t.id, f.id, { label: labelInput.value, required: req.box.checked, unique: uniq.box.checked });
        if (!r.ok) return r;
        const cur = r.value.tables.find((x) => x.id === t.id)!.fields.find((x) => x.id === f.id)!;
        const storageChanged = cur.type !== type || (options.scale !== undefined && options.scale !== cur.options?.scale) || (options.currency !== undefined && options.currency !== cur.options?.currency);
        if (storageChanged) {
          const { choices: _c, ...rest } = options;
          r = changeFieldType(r.value, t.id, f.id, type, isSelect ? undefined : (rest as never));
          if (!r.ok) return r;
        }
        if (isSelect) r = setChoices(r.value, t.id, f.id, choices);
        if (r.ok && limits) r = setFileLimits(r.value, t.id, f.id, limits);
        if (r.ok && relOf && ruleSel) r = setRelationOnDelete(r.value, relOf.id, ruleSel.value as 'restrict' | 'set_null' | 'cascade');
        return r.ok ? { ok: true as const, value: { def: r.value } } : r;
      }, (v) => v.def);
      if (ok) dialog.close();
      else err.textContent = __('Änderung nicht übernommen – siehe Meldung.');
    });
    dialog.replaceChildren(form);
    dialog.showModal();
    labelInput.focus();
  }

  // ---------- Zusammenfassung (ADR-0087) ----------
  const AGGREGATE_LABELS: Record<string, string> = {
    count: __('Anzahl'),
    count_values: __('Anzahl ausgefüllt'),
    sum: __('Summe'),
    min: __('Minimum'),
    max: __('Maximum'),
    count_true: __('Anzahl „Ja“'),
    all_true: __('Alle „Ja“'),
    any_true: __('Mindestens ein „Ja“'),
  };

  function rollupSummary(t: TableDef, f: FieldDef): string {
    const src = rollupSources(state.draft, t.id).find((s) => s.relationId === f.options?.relationId);
    const target = src && state.draft.tables.find((x) => x.id === src.tableId)?.fields.find((x) => x.id === f.options?.fieldId);
    const agg = AGGREGATE_LABELS[String(f.options?.aggregate)] ?? '?';
    return target ? __('{aggregate} von „{field}“ in {table}', { aggregate: agg, field: target.label, table: src!.tableName }) : __('{aggregate} in {table}', { aggregate: agg, table: src?.tableName ?? '?' });
  }

  function rollupEditor(box: HTMLElement, t: TableDef, f: FieldDef | null): () => RollupInput | null {
    const same = f?.type === 'rollup' ? f.options : undefined;
    const sources = rollupSources(state.draft, t.id);
    if (!sources.length) {
      box.append(el('p', 'meta', __('Diese Tabelle hat keine Verknüpfung, über die sich Einträge zusammenfassen lassen. Lege zuerst in einer anderen Tabelle eine Verknüpfung auf „{table}“ an – oder hier eine mit mehreren Einträgen (n:m).', { table: t.name })));
      return () => null;
    }
    const srcSel = el('select');
    srcSel.dataset.role = 'rollup-source';
    for (const s of sources) {
      const o = el('option', undefined, __('{table} (über „{field}“)', { table: s.tableName, field: s.viaLabel }));
      o.value = s.relationId;
      o.selected = same?.relationId === s.relationId;
      srcSel.append(o);
    }
    const fieldSel = el('select');
    fieldSel.dataset.role = 'rollup-field';
    const aggSel = el('select');
    aggSel.dataset.role = 'rollup-aggregate';
    const fillAggregates = () => {
      const target = rollupTargetFields(state.draft, t.id, srcSel.value).find((x) => x.id === fieldSel.value);
      const keep = aggSel.value || String(same?.aggregate ?? '');
      aggSel.replaceChildren();
      for (const a of rollupAggregatesFor(target)) {
        const o = el('option', undefined, AGGREGATE_LABELS[a.aggregate] ?? a.label);
        o.value = a.aggregate;
        o.selected = keep === a.aggregate;
        aggSel.append(o);
      }
    };
    const fillFields = () => {
      const keep = fieldSel.value || String(same?.fieldId ?? '');
      fieldSel.replaceChildren();
      const none = el('option', undefined, __('Einträge zählen'));
      none.value = '';
      fieldSel.append(none);
      for (const x of rollupTargetFields(state.draft, t.id, srcSel.value)) {
        const o = el('option', undefined, x.label);
        o.value = x.id;
        o.selected = keep === x.id;
        fieldSel.append(o);
      }
      fillAggregates();
    };
    srcSel.addEventListener('change', () => {
      fieldSel.value = '';
      fillFields();
    });
    fieldSel.addEventListener('change', fillAggregates);
    fillFields();
    box.append(
      labeled(__('Verknüpfte Einträge aus'), srcSel),
      labeled(__('Feld'), fieldSel),
      labeled(__('Zusammenfassung'), aggSel),
      el('p', 'meta', __('Wird beim Anzeigen berechnet; Einträge im Papierkorb zählen nicht. Filtern und Sortieren nach dem Ergebnis ist möglich.')),
    );
    return () => ({ relationId: srcSel.value, aggregate: aggSel.value as RollupInput['aggregate'], ...(fieldSel.value ? { fieldId: fieldSel.value } : {}) });
  }

  // ---------- Formeleditor (Stufe B) ----------
  /** Baut den Editor in `box` und liefert eine Funktion, die die aktuelle Eingabe ausliest. Prüfung live über @forge/studio-core. */
  function formulaEditor(box: HTMLElement, t: TableDef, f: FieldDef | null): () => FormulaInput {
    const same = f?.type === 'formula';
    const src = el('textarea', 'formula-input');
    src.rows = 3;
    src.spellcheck = false;
    src.setAttribute('aria-label', __('Formel'));
    src.placeholder = __('z. B. [Kaufpreis] / [Kilometerstand]');
    src.value = same ? formulaSource(state.draft, t.id, f!.id) : '';

    const resSel = el('select');
    resSel.setAttribute('aria-label', __('Ergebnistyp'));
    for (const r of FORMULA_RESULT_TYPES) {
      const o = el('option', undefined, r.label);
      o.value = r.type;
      o.selected = (same ? f!.options?.resultType : 'decimal') === r.type;
      resSel.append(o);
    }
    const scale = input('number', String(same && typeof f!.options?.scale === 'number' ? f!.options.scale : 2));
    scale.min = '0';
    scale.max = '6';
    scale.setAttribute('aria-label', __('Nachkommastellen'));
    const cur = input('text', same ? String(f!.options?.currency ?? 'EUR') : 'EUR');
    cur.maxLength = 3;
    cur.setAttribute('aria-label', __('Währung'));
    const scaleRow = labeled(__('Nachkommastellen'), scale);
    const curRow = labeled(__('Währung'), cur);

    // Einfügehilfen: Felder der Tabelle, Felder verknüpfter Tabellen, Funktionen
    const insert = (text: string) => {
      const a = src.selectionStart ?? src.value.length;
      const b = src.selectionEnd ?? a;
      src.value = src.value.slice(0, a) + text + src.value.slice(b);
      src.focus();
      src.selectionStart = src.selectionEnd = a + text.length;
      check();
    };
    const fieldSel = el('select');
    fieldSel.setAttribute('aria-label', __('Feld einfügen'));
    const first = el('option', undefined, __('Feld einfügen …'));
    first.value = '';
    fieldSel.append(first);
    const addOpt = (parent: HTMLElement, label: string, value: string) => {
      const o = el('option', undefined, label);
      o.value = value;
      parent.append(o);
    };
    const own = el('optgroup');
    own.label = t.name;
    for (const x of t.fields) if (!x.archived && x.id !== f?.id) addOpt(own, x.label, `[${x.label}]`);
    fieldSel.append(own);
    for (const r of state.draft.relations ?? []) {
      const forward = r.from.tableId === t.id;
      const backward = r.to.tableId === t.id && r.to.inverseFieldId;
      if (!forward && !backward) continue;
      const refField = t.fields.find((x) => x.id === (forward ? r.from.fieldId : r.to.inverseFieldId));
      const other = state.draft.tables.find((x) => x.id === (forward ? r.to.tableId : r.from.tableId));
      if (!refField || !other) continue;
      const g = el('optgroup');
      g.label = forward ? `${refField.label} → ${other.name}` : __('{table} (mehrere – mit SUM, COUNT …)', { table: other.name });
      for (const x of other.fields) {
        if (x.archived || x.type === 'formula' || x.type === 'reference') continue;
        const ref = `[${refField.label}].[${x.label}]`;
        addOpt(g, x.label, forward ? ref : `SUM(${ref})`);
      }
      fieldSel.append(g);
    }
    fieldSel.addEventListener('change', () => {
      if (fieldSel.value) insert(fieldSel.value);
      fieldSel.value = '';
    });
    const fnSel = el('select');
    fnSel.setAttribute('aria-label', __('Funktion einfügen'));
    addOpt(fnSel, __('Funktion einfügen …'), '');
    for (const x of FORMULA_FUNCTIONS) addOpt(fnSel, x.help, `${x.name}(`);
    fnSel.addEventListener('change', () => {
      if (fnSel.value) insert(fnSel.value);
      fnSel.value = '';
    });

    const status = el('div', 'formula-status');
    status.setAttribute('role', 'status');
    const read = (): FormulaInput => {
      const resultType = resSel.value as FormulaResultType;
      return {
        source: src.value,
        resultType,
        ...(['decimal', 'currency', 'percent'].includes(resultType) ? { scale: Math.max(0, Math.min(6, Number(scale.value) || 0)) } : {}),
        ...(resultType === 'currency' ? { currency: cur.value.trim().toUpperCase() || 'EUR' } : {}),
      };
    };
    const check = () => {
      const rt = resSel.value;
      scaleRow.hidden = !['decimal', 'currency', 'percent'].includes(rt);
      curRow.hidden = rt !== 'currency';
      if (!src.value.trim()) {
        status.className = 'formula-status';
        status.textContent = __('Felder in [eckigen Klammern], Texte in "Anführungszeichen", Argumente mit ; trennen.');
        return;
      }
      const r = previewFormula(state.draft, t.id, read(), f?.id);
      status.className = `formula-status ${r.ok ? 'ok' : 'bad'}`;
      status.textContent = r.ok ? __('✓ Formel gültig: {formula}', { formula: r.normalized ?? '' }) : r.issues.map((i) => i.message).join(' · ');
    };
    src.addEventListener('input', check);
    resSel.addEventListener('change', check);
    const tools = el('div', 'formula-tools');
    tools.append(fieldSel, fnSel);
    const row = el('div', 'formula-row');
    row.append(labeled(__('Ergebnistyp'), resSel), scaleRow, curRow);
    const wrap = el('div', 'formula-editor');
    wrap.append(labeled(__('Formel'), src), tools, status, row);
    box.append(wrap);
    check();
    return read;
  }

  // ---------- Veröffentlichen ----------
  async function openPublish(): Promise<void> {
    const r = await api.planPublish(state.appId);
    const box = el('div', 'form');
    box.append(el('h2', undefined, __('Revision {rev} veröffentlichen', { rev: state.draft.app.revision })));
    if (!r.ok) {
      box.append(el('p', 'form-error', r.error.message), button('Schließen', 'ghost', () => dialog.close()));
      dialog.replaceChildren(box);
      dialog.showModal();
      return;
    }
    const plan: MigrationPlan = r.value;
    const confirms: { id: string; box: HTMLInputElement }[] = [];
    const list = el('ul', 'plan-steps');
    for (const s of plan.steps) {
      const li = el('li', `plan-step ${s.severity}`);
      li.append(el('span', `badge-sev ${s.severity}`, SEVERITY_LABEL[s.severity]), el('span', undefined, s.description));
      if (s.op === 'change_type' && s.samples.length) {
        const t = el('table', 'kv samples');
        const h = el('tr');
        for (const x of [__('Vorher'), __('Nachher'), __('Hinweis')]) h.append(el('th', undefined, x));
        t.append(h);
        for (const smp of s.samples) {
          const tr = el('tr');
          tr.append(el('td', undefined, smp.before), el('td', undefined, smp.after ?? __('— (leer)')), el('td', undefined, smp.reason));
          t.append(tr);
        }
        li.append(t);
      }
      if (s.severity !== 'safe') {
        const c = checkbox(s.op === 'relation_edit' ? __('Ich bestätige die Beziehungsänderung mit Schnappschuss') : s.severity === 'destructive' ? __('Ich bestätige das endgültige Löschen') : __('Ich bestätige die Umwandlung (Originale bleiben in einer Schattenspalte erhalten)'), false);
        c.box.dataset.step = s.id;
        confirms.push({ id: s.id, box: c.box });
        li.append(c.root);
      }
      list.append(li);
    }
    if (!plan.steps.length) list.append(el('li', 'muted', __('Keine Änderungen gegenüber der veröffentlichten Revision.')));
    box.append(list);
    for (const w of plan.warnings) box.append(el('p', 'meta', __('Hinweis: {text}', { text: w.message })));
    if (plan.errors.length) {
      const errBox = el('div', 'notice bad');
      errBox.append(el('strong', undefined, __('Veröffentlichen nicht möglich:')));
      const ul = el('ul');
      for (const e of plan.errors) ul.append(el('li', undefined, e.message));
      errBox.append(ul);
      box.append(errBox);
    }
    box.append(el('p', 'meta', __('Vor dem Veröffentlichen wird automatisch ein Schnappschuss angelegt.')));
    const status = el('div', 'form-error');
    const go = button(__('Jetzt veröffentlichen'), plan.severity === 'safe' ? 'primary' : 'danger solid', async () => {
      go.disabled = true;
      const res = await api.publish(state.appId, plan.definitionHash, confirms.filter((c) => c.box.checked).map((c) => c.id));
      go.disabled = false;
      if (!res.ok) return void (status.textContent = res.error.message);
      dialog.close();
      toast(__('Revision {rev} veröffentlicht', { rev: res.value.revision }));
      state.active = await api.getDefinition(state.appId);
      state.draft = state.active;
      state.isDraft = false;
      state.errors = [];
      render();
      await onPublished();
    });
    const update = () => (go.disabled = plan.errors.length > 0 || confirms.some((c) => !c.box.checked));
    for (const c of confirms) c.box.addEventListener('change', update);
    update();
    const actions = el('div', 'form-actions');
    actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => dialog.close()), go);
    box.append(status, actions);
    dialog.replaceChildren(box);
    dialog.showModal();
  }

  // ---------- kleine Dialoge ----------
  function prompt(title: string, value: string, onOk: (v: string) => void | Promise<unknown>): void {
    const form = el('form', 'form');
    form.append(el('h2', undefined, title));
    const i = input('text', value);
    form.append(labeled(__('Name'), i));
    const actions = el('div', 'form-actions');
    const ok = el('button', 'primary', 'OK');
    ok.type = 'submit';
    const cancel = button(__('Abbrechen'), 'ghost', () => dialog.close());
    actions.append(el('span', 'spacer'), cancel, ok);
    form.append(actions);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      // Offen bis zum Ende des Speicherns: Ein Klick auf eine andere Tabelle würde sonst danach überschrieben, und Felder landeten in der falschen
      const hold = (c: Event) => c.preventDefault();
      dialog.addEventListener('cancel', hold);
      ok.disabled = cancel.disabled = true;
      try {
        await onOk(i.value);
      } finally {
        dialog.removeEventListener('cancel', hold);
        dialog.close();
      }
    });
    dialog.replaceChildren(form);
    dialog.showModal();
    i.select();
  }

  function confirmDialog(title: string, text: string): Promise<boolean> {
    return new Promise((resolve) => {
      const box = el('div', 'form');
      box.append(el('h2', undefined, title), el('p', undefined, text));
      const actions = el('div', 'form-actions');
      const done = (v: boolean) => {
        dialog.close();
        resolve(v);
      };
      actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => done(false)), button(__('Bestätigen'), 'danger solid', () => done(true)));
      box.append(actions);
      dialog.replaceChildren(box);
      dialog.showModal();
    });
  }

  render();
}

/** Dialog „App löschen“ (Stufe A2, ADR-0048): Name eintippen, dann löschen; vorher legt CUONG OS einen Schnappschuss an. */
function openDeleteApp(api: ForgeApi, appId: string, name: string, onDeleted: () => Promise<void>): void {
  const d = el('dialog', 'sheet');
  d.dataset.role = 'app-delete-dialog';
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  const form = el('form', 'form');
  form.noValidate = true;
  const input = el('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', __('Name der App zur Bestätigung'));
  const go = el('button', 'danger solid', __('Endgültig löschen'));
  go.type = 'submit';
  go.disabled = true;
  input.addEventListener('input', () => {
    go.disabled = input.value.trim() !== name;
  });
  const lab = el('label', 'field');
  lab.append(el('span', 'field-label', __('Zur Bestätigung „{name}“ eintippen', { name })), input);
  const actions = el('div', 'form-actions');
  actions.append(el('span', 'spacer'), button(__('Abbrechen'), 'ghost', () => d.close()), go);
  const ul = el('ul');
  for (const t of [__('alle Einträge, Dateiverweise und Verknüpfungen der App'), __('Tabellen, Ansichten, Formulare, Dashboards und den Entwurf'), __('den Verlauf der App im Journal'), __('Freigaben von HTML-Apps und REST-API sowie Verbindungen auf diese App')]) ul.append(el('li', undefined, t));
  form.append(
    el('h2', undefined, __('App „{name}“ löschen?', { name })),
    el('p', undefined, __('Gelöscht werden:')),
    ul,
    el('p', 'notice-text', __('Vorher legt CUONG OS automatisch einen Schnappschuss an – unter „Daten & Sicherung → Schnappschüsse“ lässt sich der Stand vor dem Löschen wiederherstellen.')),
    lab,
    actions,
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    go.disabled = true;
    const r = await api.deleteApp(appId, { confirmName: input.value });
    if (!r.ok) {
      go.disabled = false;
      return void toast(r.error.message, 'bad');
    }
    d.close();
    toast((r.value.records === 1 ? __('App „{name}“ gelöscht (1 Eintrag)', { name: r.value.name }) : __('App „{name}“ gelöscht ({n} Einträge)', { name: r.value.name, n: r.value.records })) + (r.value.snapshot ? __(' – Schnappschuss unter „Daten & Sicherung“') : ''));
    await onDeleted();
  });
  d.append(form);
  d.showModal();
  input.focus();
}
