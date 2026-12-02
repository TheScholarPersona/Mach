/**
 * Automationen im Studio (ADR-0051): Liste, Dialog (Auslöser → Bedingung → Aktionen) und Protokoll der Läufe.
 * Automationen gehören zur App-Definition: Änderungen sind Entwurf, wirksam nach dem Veröffentlichen.
 */
import { fieldType } from '@forge/field-types';
import { automationWritable, referenceTarget, triggerLabel, type AppDefinition, type AutomationAction, type AutomationAssignment, type AutomationDef, type FieldDef, type TableDef } from '@forge/definition';
import { addAutomation, conditionsToFilter, removeAutomation, setAutomationEnabled, updateAutomation, type AutomationInput, type Condition } from '@forge/studio-core';
import type { AutomationRun } from '@forge/app-service';
import type { ForgeApi } from '../worker/protocol.ts';
import { button, el, toast } from './dom.ts';
import { checkbox, input, labeled } from './controls.ts';
import { createEditor, specOf, type Editor } from './editors.ts';
import { filterBuilder, type DesignerContext } from './studio-views.ts';

export interface AutomationContext extends DesignerContext {
  api: ForgeApi;
  appId: string;
  /** Veröffentlichte Definition – nur deren Automationen laufen. */
  active(): AppDefinition;
}

const LOCALE = 'de-DE';
const ACTION_LABELS: Record<AutomationAction['kind'], string> = { set_fields: 'Felder setzen', create_record: 'Eintrag anlegen', webhook: 'Webhook senden' };
type Source = 'value' | 'fromField' | 'today' | 'now' | 'trigger';
const SOURCE_LABELS: Record<Source, string> = { value: 'fester Wert', fromField: 'aus Feld des Eintrags', today: 'heute', now: 'jetzt', trigger: 'der auslösende Eintrag' };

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

function actionSummary(def: AppDefinition, a: AutomationDef): string {
  return a.actions
    .map((x) => {
      if (x.kind === 'webhook') return `Webhook an ${(() => { try { return new URL(x.url).host; } catch { return x.url; } })()}`;
      const t = def.tables.find((tb) => tb.id === (x.kind === 'create_record' ? x.tableId : a.tableId));
      const names = x.values.map((v) => t?.fields.find((f) => f.id === v.fieldId)?.label ?? '?');
      return x.kind === 'create_record' ? `Eintrag in „${t?.name ?? '?'}“ anlegen` : `${names.map((n) => `„${n}“`).join(', ')} setzen`;
    })
    .join(' · ');
}

export function automationsPanel(ctx: AutomationContext): HTMLElement {
  const box = el('div', 'designer automations');
  box.dataset.role = 'automations';
  const draft = ctx.draft();
  const active = ctx.active();
  box.append(
    el('p', 'muted', 'Wenn … dann …: Automationen ändern Einträge, legen neue an oder melden Änderungen per Webhook (z. B. an Node-RED). Sie laufen, solange CUONG OS geöffnet ist, und wirken erst nach dem Veröffentlichen. Änderungen durch Automationen und Importe lösen keine Automationen aus.'),
  );
  const add = button('+ Automation', 'primary', () => openAutomationDialog(ctx, null));
  add.dataset.role = 'automation-add';
  const list = el('div', 'field-list');
  for (const a of draft.automations ?? []) {
    const row = el('div', `field-row${a.enabled === false ? ' archived' : ''}`);
    row.dataset.automationId = a.id;
    const main = el('div', 'field-main');
    const t = draft.tables.find((x) => x.id === a.tableId);
    const title = el('strong', undefined, a.name);
    main.append(title, el('span', 'meta', `${triggerLabel(a, t)}${a.condition ? ' · mit Bedingung' : ''} → ${actionSummary(draft, a)}`));
    if (a.enabled === false) main.append(el('span', 'tag', 'aus'));
    const published = (active.automations ?? []).find((x) => x.id === a.id);
    if (!published) main.append(el('span', 'tag', 'neu'));
    else if (JSON.stringify(published) !== JSON.stringify(a)) main.append(el('span', 'tag', 'geändert'));
    const actions = el('div', 'row-actions');
    actions.append(button('Bearbeiten', 'ghost small', () => openAutomationDialog(ctx, a)));
    actions.append(button(a.enabled === false ? 'Einschalten' : 'Ausschalten', 'ghost small', () => ctx.apply((d) => setAutomationEnabled(d, a.id, a.enabled === false))));
    if (a.trigger.kind === 'schedule' && published) {
      const run = button('Jetzt ausführen', 'ghost small', async () => {
        const r = await ctx.api.runAutomationNow(ctx.appId, a.id);
        if (!r.ok) return void toast(r.error.message, 'bad');
        toast(`${a.name}: ${r.value.message}`, r.value.ok ? 'ok' : 'bad');
        await renderRuns();
      });
      run.dataset.role = 'automation-run';
      actions.append(run);
    }
    actions.append(
      button('Löschen', 'ghost small danger', async () => {
        if (await ctx.confirm('Automation löschen?', `„${a.name}“ wird aus dem Entwurf entfernt; nach dem Veröffentlichen läuft sie nicht mehr.`)) await ctx.apply((d) => removeAutomation(d, a.id));
      }),
    );
    row.append(main, actions);
    list.append(row);
  }
  if (!(draft.automations ?? []).length) list.append(el('p', 'meta', 'Noch keine Automationen.'));
  const runsBox = el('section', 'automation-runs');
  runsBox.dataset.role = 'automation-runs';
  async function renderRuns(): Promise<void> {
    const runs = (await ctx.api.automationRuns(ctx.appId)).slice(0, 20);
    runsBox.replaceChildren(el('h3', undefined, 'Protokoll'));
    if (!runs.length) return void runsBox.append(el('p', 'meta', 'Noch keine Läufe.'));
    const ul = el('ul', 'run-list');
    for (const r of runs) ul.append(runItem(ctx, r, renderRuns));
    runsBox.append(ul);
  }
  void renderRuns();
  box.append(add, list, runsBox);
  return box;
}

function runItem(ctx: AutomationContext, r: AutomationRun, refresh: () => Promise<void>): HTMLElement {
  const li = el('li', `run ${r.ok ? 'ok' : 'bad'}`);
  li.dataset.automationId = r.automationId;
  const when = new Date(r.at).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' });
  li.append(el('span', `status ${r.ok ? 'ok' : 'warn'}`, r.ok ? 'erfolgreich' : 'Fehler'), el('span', undefined, ` ${when} · ${r.name}${r.label ? ` · „${r.label}“` : ''}${r.records > 1 ? ` · ${r.records} Einträge` : ''}: ${r.message}`));
  if (r.txIds.length) {
    li.append(
      button('Rückgängig', 'ghost small', async () => {
        for (const tx of [...r.txIds].reverse()) {
          const u = await ctx.api.undo(tx);
          if (!u.ok && u.error.code !== 'undo.already') return void toast(u.error.message, 'bad');
        }
        toast('Lauf rückgängig gemacht');
        await refresh();
      }),
    );
  }
  return li;
}

/** Zeile „Feld ← Quelle“ einer Aktion; liefert die Zuweisung oder wirft mit verständlicher Meldung. */
function assignmentRow(ctx: AutomationContext, def: AppDefinition, target: TableDef, source: TableDef, a: AutomationAssignment | null, onRemove: () => void): { root: HTMLElement; read: () => AutomationAssignment } {
  const row = el('div', 'assign-row');
  const fields = target.fields.filter((f) => automationWritable(def, f));
  const fSel = select(fields.map((f) => ({ value: f.id, label: f.label })), a?.fieldId ?? fields[0]?.id, 'Feld');
  const srcSel = el('select');
  srcSel.setAttribute('aria-label', 'Quelle');
  const valueBox = el('span', 'assign-value');
  let editor: Editor | null = null;
  let fromSel: HTMLSelectElement | null = null;
  const field = (): FieldDef | undefined => fields.find((f) => f.id === fSel.value);
  const sourcesFor = (f: FieldDef | undefined): Source[] => {
    const out: Source[] = ['value', 'fromField'];
    if (f?.type === 'date') out.push('today');
    if (f?.type === 'datetime') out.push('now');
    if (f?.type === 'reference' && referenceTarget(def, f) === source.id) out.push('trigger');
    return out;
  };
  const current = (): Source => (a?.special ?? (a && 'fromField' in a && a.fromField ? 'fromField' : 'value')) as Source;
  const renderSources = (keep?: Source) => {
    const f = field();
    const opts = sourcesFor(f);
    srcSel.replaceChildren(...opts.map((s) => {
      const o = el('option', undefined, SOURCE_LABELS[s]);
      o.value = s;
      o.selected = s === (keep && opts.includes(keep) ? keep : opts[0]);
      return o;
    }));
  };
  let seq = 0;
  const renderValue = async (initial?: AutomationAssignment | null) => {
    const mine = ++seq;
    valueBox.replaceChildren();
    editor = null;
    fromSel = null;
    const f = field();
    if (!f) return;
    if (srcSel.value === 'value') {
      let extras = {};
      if (f.type === 'reference') {
        const tgt = referenceTarget(def, f);
        extras = { options: tgt ? await ctx.api.recordOptions(ctx.appId, tgt) : [] };
        if (mine !== seq) return; // inzwischen anderes Feld gewählt – sonst überschriebe der alte Editor den neuen
      }
      let v = null;
      if (initial && 'value' in initial && initial.value !== null && initial.fieldId === f.id) {
        const r = fieldType(f.type).fromJson(initial.value, specOf(f));
        v = r.ok ? r.value : null;
      }
      editor = createEditor({ ...f, required: false, label: `Wert für „${f.label}“` }, v, extras);
      editor.root.classList.add('compact');
      valueBox.append(editor.root);
    } else if (srcSel.value === 'fromField') {
      fromSel = select(source.fields.filter((x) => !x.archived && x.type !== 'file' && x.type !== 'image').map((x) => ({ value: x.id, label: x.label })), initial?.fromField, 'Quellfeld');
      valueBox.append(fromSel);
    }
  };
  fSel.addEventListener('change', () => {
    renderSources(srcSel.value as Source);
    void renderValue();
  });
  srcSel.addEventListener('change', () => void renderValue());
  renderSources(a ? current() : undefined);
  void renderValue(a);
  const rm = button('×', 'ghost small icon-button', onRemove, 'Zuweisung entfernen');
  rm.setAttribute('aria-label', 'Zuweisung entfernen');
  row.append(fSel, el('span', 'meta', '←'), srcSel, valueBox, rm);
  return {
    root: row,
    read: () => {
      const f = field();
      if (!f) throw new Error('Bitte ein Feld wählen');
      const s = srcSel.value as Source;
      if (s === 'fromField') return { fieldId: f.id, fromField: fromSel!.value };
      if (s !== 'value') return { fieldId: f.id, special: s };
      const r = editor?.read();
      if (!r || !r.ok) throw new Error(`„${f.label}“: ${r && !r.ok ? r.error.message : 'ungültiger Wert'}`);
      return { fieldId: f.id, value: r.value === null ? null : fieldType(f.type).toJson(r.value, specOf(f)) };
    },
  };
}

function actionBox(ctx: AutomationContext, def: AppDefinition, trigger: () => TableDef, act: AutomationAction, onRemove: () => void): { root: HTMLElement; read: () => AutomationAction } {
  const root = el('fieldset', 'form-section action-box');
  root.dataset.action = act.kind;
  const legend = el('legend', undefined, ACTION_LABELS[act.kind]);
  const rm = button('Aktion entfernen', 'ghost small action-remove', onRemove);
  root.append(legend);
  if (act.kind === 'webhook') {
    const url = input('url', act.url);
    url.placeholder = 'http://localhost:1880/forge';
    root.append(labeled('Adresse (POST mit dem Eintrag als JSON)', url), el('p', 'field-help', 'Die Adresse muss unter „Integrationen → Netz-Freigaben“ freigegeben sein. Keine Zugangsdaten in die Adresse schreiben.'), rm);
    return { root, read: () => ({ kind: 'webhook', url: url.value.trim() }) };
  }
  let tableSel: HTMLSelectElement | null = null;
  if (act.kind === 'create_record') {
    tableSel = select(def.tables.filter((t) => !t.archived).map((t) => ({ value: t.id, label: t.name })), act.tableId, 'Tabelle');
    root.append(labeled('In Tabelle', tableSel));
  }
  const rowsBox = el('div', 'assign-list');
  const rows: ({ read: () => AutomationAssignment } | null)[] = [];
  const target = () => def.tables.find((t) => t.id === (tableSel ? tableSel.value : trigger().id))!;
  const addRow = (a: AutomationAssignment | null) => {
    const i = rows.length;
    const r = assignmentRow(ctx, def, target(), trigger(), a, () => {
      r.root.remove();
      rows[i] = null;
    });
    rows.push(r);
    rowsBox.append(r.root);
  };
  const reset = (values: AutomationAssignment[]) => {
    rowsBox.replaceChildren();
    rows.length = 0;
    if (values.length) values.forEach((v) => addRow(v));
    else addRow(null);
  };
  reset(act.values);
  tableSel?.addEventListener('change', () => reset([]));
  const bar = el('div', 'row-actions');
  bar.append(button('+ Feld', 'ghost small', () => addRow(null)), rm);
  root.append(rowsBox, bar);
  return {
    root,
    read: () => {
      const values = rows.filter((r): r is { read: () => AutomationAssignment } => !!r).map((r) => r.read());
      return act.kind === 'create_record' ? { kind: 'create_record', tableId: tableSel!.value, values } : { kind: 'set_fields', values };
    },
  };
}

export function openAutomationDialog(ctx: AutomationContext, a: AutomationDef | null): void {
  const { dialog } = ctx;
  const def = ctx.draft();
  const form = el('form', 'form automation-form');
  form.noValidate = true;
  form.dataset.role = 'automation-dialog';
  const head = el('h2', undefined, a ? `Automation „${a.name}“` : 'Neue Automation');
  const name = input('text', a?.name ?? '');
  const tables = def.tables.filter((t) => !t.archived);
  const tableSel = select(tables.map((t) => ({ value: t.id, label: t.name })), a?.tableId ?? tables[0]?.id, 'Tabelle');
  const table = () => def.tables.find((t) => t.id === tableSel.value)!;
  const enabled = checkbox('Eingeschaltet', a?.enabled !== false);

  // Auslöser
  const trig = el('fieldset', 'form-section');
  trig.append(el('legend', undefined, 'Wenn …'));
  const kindSel = select([{ value: 'record_created', label: 'ein Eintrag angelegt wird' }, { value: 'record_updated', label: 'ein Eintrag geändert wird' }, { value: 'schedule', label: 'zu einer bestimmten Zeit' }], a?.trigger.kind ?? 'record_updated', 'Auslöser');
  kindSel.dataset.role = 'automation-trigger';
  const trigOpts = el('div', 'trigger-options');
  let readTrigger: () => AutomationDef['trigger'] = () => ({ kind: 'record_created' });
  const renderTrigger = () => {
    trigOpts.replaceChildren();
    const kind = kindSel.value as AutomationDef['trigger']['kind'];
    if (kind === 'record_created') readTrigger = () => ({ kind: 'record_created' });
    else if (kind === 'record_updated') {
      const watched = new Set(a?.trigger.kind === 'record_updated' ? (a.trigger.fields ?? []) : []);
      const boxes = table().fields.filter((f) => !f.archived && fieldType(f.type).supported && !fieldType(f.type).system).map((f) => ({ f, c: checkbox(f.label, watched.has(f.id)) }));
      const grid = el('div', 'check-grid');
      grid.append(...boxes.map((b) => b.c.root));
      trigOpts.append(el('p', 'field-help', 'Nur bei Änderung dieser Felder (keins gewählt: bei jeder Änderung):'), grid);
      readTrigger = () => ({ kind: 'record_updated', fields: boxes.filter((b) => b.c.box.checked).map((b) => b.f.id) });
    } else {
      const every = select([{ value: 'day', label: 'täglich' }, { value: 'hour', label: 'stündlich' }], a?.trigger.kind === 'schedule' ? a.trigger.every : 'day', 'Wie oft');
      const at = input('time', a?.trigger.kind === 'schedule' ? (a.trigger.at ?? '07:00') : '07:00');
      const atWrap = labeled('Uhrzeit', at);
      const sync = () => (atWrap.hidden = every.value !== 'day');
      every.addEventListener('change', sync);
      sync();
      trigOpts.append(labeled('Wie oft', every), atWrap, el('p', 'field-help', 'Bearbeitet alle Einträge, die die Bedingung erfüllen (höchstens 500 je Lauf). War CUONG OS zur Zeit geschlossen, wird der Lauf beim nächsten Öffnen einmal nachgeholt.'));
      readTrigger = () => (every.value === 'day' ? { kind: 'schedule', every: 'day', at: at.value || '07:00' } : { kind: 'schedule', every: 'hour' });
    }
  };
  kindSel.addEventListener('change', renderTrigger);
  trig.append(labeled('Auslöser', kindSel), trigOpts);

  // Bedingung (Filter-Baukasten der Ansichten, inkl. relativer Datumswerte)
  const condBox = el('div');
  let readCond: () => Condition[] | null = () => null;
  const renderCond = (initial = a?.tableId === tableSel.value ? a?.condition : undefined) => {
    const fb = filterBuilder(table().fields.filter((f) => !f.archived), initial, undefined, '… und diese Bedingungen zutreffen (optional) …');
    readCond = fb.read;
    condBox.replaceChildren(fb.root);
  };

  // Aktionen
  const actBox = el('fieldset', 'form-section');
  actBox.append(el('legend', undefined, '… dann'));
  const actList = el('div', 'action-list');
  const actions: ({ read: () => AutomationAction } | null)[] = [];
  const addAction = (act: AutomationAction) => {
    const i = actions.length;
    const b = actionBox(ctx, def, table, act, () => {
      b.root.remove();
      actions[i] = null;
    });
    actions.push(b);
    actList.append(b.root);
  };
  const addBtns = el('div', 'row-actions');
  const mk = (kind: AutomationAction['kind'], label: string, role: string) => {
    const b = button(label, 'ghost small', () => addAction(kind === 'webhook' ? { kind, url: '' } : kind === 'create_record' ? { kind, tableId: tables.find((t) => t.id !== tableSel.value)?.id ?? tableSel.value, values: [] } : { kind, values: [] }));
    b.dataset.role = role;
    return b;
  };
  addBtns.append(mk('set_fields', '+ Felder setzen', 'automation-add-set'), mk('create_record', '+ Eintrag anlegen', 'automation-add-create'), mk('webhook', '+ Webhook', 'automation-add-webhook'));
  actBox.append(actList, addBtns);
  const resetActions = (list: AutomationAction[]) => {
    actList.replaceChildren();
    actions.length = 0;
    list.forEach(addAction);
  };
  tableSel.addEventListener('change', () => {
    renderTrigger();
    renderCond(undefined);
    resetActions([]);
  });
  renderTrigger();
  renderCond();
  resetActions(a?.actions ?? []);

  const errBox = el('p', 'form-error');
  errBox.setAttribute('role', 'alert');
  const save = el('button', 'primary', 'Übernehmen');
  save.type = 'submit';
  const bar = el('div', 'actions');
  bar.append(button('Abbrechen', 'ghost', () => dialog.close()), save);
  form.append(head, labeled('Name', name), labeled('Tabelle', tableSel), enabled.root, trig, condBox, actBox, errBox, bar);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errBox.textContent = '';
    let input: AutomationInput;
    try {
      const conds = readCond();
      const condition = conds === null ? (a?.tableId === tableSel.value ? a?.condition : undefined) : (conditionsToFilter(conds) ?? undefined);
      input = {
        name: name.value,
        tableId: tableSel.value,
        trigger: readTrigger(),
        ...(condition ? { condition } : {}),
        ...(enabled.box.checked ? {} : { enabled: false }),
        ...(a?.description ? { description: a.description } : {}),
        actions: actions.filter((x): x is { read: () => AutomationAction } => !!x).map((x) => x.read()),
      };
    } catch (x) {
      errBox.textContent = (x as Error).message;
      return;
    }
    const ok = a ? await ctx.apply((d) => updateAutomation(d, a.id, input)) : await ctx.apply((d) => addAutomation(d, input), (r) => r.def);
    if (ok) dialog.close();
    else errBox.textContent = 'Nicht übernommen – siehe Meldung.';
  });
  dialog.replaceChildren(form);
  dialog.showModal();
  name.focus();
}
