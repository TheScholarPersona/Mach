/**
 * Runtime-Oberfläche (Vorschau, Stand Phase 2): Tabellenansicht mit Suche, Sortierung, Papierkorb und
 * automatisch erzeugtem Formular. Schreibt nie SQL – alles über die ForgeApi (RPC zum Worker).
 */
import { fieldType, type CanonicalValue } from '@forge/field-types';
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';
import type { FieldValues, QuerySpec, RecordData } from '@forge/data-engine';
import type { ForgeApi, InitInfo } from '../worker/protocol.ts';
import { button, el, newOpId, toast } from './dom.ts';
import { deliver } from './files.ts';
import { LOCALE, createEditor, isEditable, isInverse, specOf, type Editor } from './editors.ts';

interface State {
  appId: string;
  def: AppDefinition;
  tableId: string;
  search: string;
  sort: { fieldId: string; dir: 'asc' | 'desc' } | null;
  scope: 'alive' | 'trash';
  records: RecordData[];
  total: number;
  /** Anzeigenamen verknüpfter Datensätze: fieldId → recordId → Name. */
  labels: Record<string, Record<string, string>>;
}

const PAGE = 500;

export async function startApp(root: HTMLElement, api: ForgeApi, appId: string, info: InitInfo, below: HTMLElement[], headerExtras: HTMLElement[] = []): Promise<void> {
  const def = await api.getDefinition(appId);
  const firstTable = def.tables.find((t) => !t.archived)!;
  const state: State = { appId, def, tableId: firstTable.id, search: '', sort: null, scope: 'alive', records: [], total: 0, labels: {} };

  const header = el('header', 'topbar');
  const title = el('div', 'title');
  title.append(el('span', 'brand', 'FORGE'), el('span', 'app-name', def.app.name));
  const status = el('span', `status ${info.persistent ? 'ok' : 'warn'}`, info.persistent ? 'Dauerhaft gespeichert' : 'Nur Arbeitsspeicher');
  status.title = info.persistent ? 'Daten liegen im Browserspeicher (OPFS) dieser Adresse.' : `Keine dauerhafte Speicherung: ${info.fallbackReason ?? 'unbekannt'}`;
  const pills = el('div', 'pills');
  pills.append(...headerExtras, status);
  header.append(title, pills);

  const tabs = el('nav', 'tabs');
  tabs.setAttribute('aria-label', 'Tabellen');
  const toolbar = el('div', 'toolbar');
  const search = el('input', 'search');
  search.type = 'search';
  search.placeholder = 'Suchen …';
  search.setAttribute('aria-label', 'Suchen');
  const count = el('span', 'count');
  const trashBtn = button('Papierkorb', 'ghost', async () => {
    state.scope = state.scope === 'alive' ? 'trash' : 'alive';
    trashBtn.classList.toggle('active', state.scope === 'trash');
    trashBtn.setAttribute('aria-pressed', String(state.scope === 'trash'));
    await refresh();
  });
  trashBtn.setAttribute('aria-pressed', 'false');
  const newBtn = button('+ Neu', 'primary', () => openForm(null));
  const csvBtn = button('CSV', 'ghost', async () => {
    const r = await deliver(await api.exportCsv(state.appId, state.tableId));
    if (r !== 'cancelled') toast('CSV exportiert');
  }, 'Aktuelle Tabelle als CSV exportieren');
  toolbar.append(search, count, csvBtn, trashBtn, newBtn);

  const listWrap = el('div', 'list-wrap');
  const dialog = el('dialog', 'sheet');
  root.replaceChildren(header, tabs, toolbar, listWrap, dialog, ...below);

  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = search.value;
      void refresh();
    }, 150);
  });

  const NUMERIC = ['integer', 'decimal', 'currency', 'percent'];
  const isNumeric = (f: FieldDef) => NUMERIC.includes(f.type) || (f.type === 'formula' && NUMERIC.includes(f.options?.resultType ?? ''));
  const table = (): TableDef => def.tables.find((t) => t.id === state.tableId)!;

  function columns(t: TableDef): FieldDef[] {
    const view = def.views?.find((v) => v.tableId === t.id && v.type === 'table');
    const byId = new Map(t.fields.map((f) => [f.id, f] as const));
    const fromView = view?.config?.columns?.filter((c) => !c.hidden).map((c) => byId.get(c.fieldId)).filter((f): f is FieldDef => !!f) ?? [];
    const base = fromView.length ? fromView : t.fields.filter((f) => isEditable(f, def) || f.type === 'formula').slice(0, 7);
    return base.filter((f) => fieldType(f.type).supported && !f.archived && !isInverse(f, def));
  }

  function renderTabs(): void {
    tabs.replaceChildren(
      ...def.tables
        .filter((t) => !t.archived)
        .map((t) => {
          const b = button(t.name, `tab${t.id === state.tableId ? ' active' : ''}`, async () => {
            state.tableId = t.id;
            state.sort = null;
            state.scope = 'alive';
            trashBtn.classList.remove('active');
            renderTabs();
            await refresh();
          });
          b.setAttribute('aria-current', String(t.id === state.tableId));
          return b;
        }),
    );
  }

  async function refresh(): Promise<void> {
    const spec: QuerySpec = {
      tableId: state.tableId,
      scope: state.scope,
      limit: PAGE,
      ...(state.search ? { search: state.search } : {}),
      orderBy: state.sort ? [state.sort] : [{ fieldId: table().primaryFieldId, dir: 'asc' }],
    };
    const res = await api.query(state.appId, spec);
    state.records = res.records;
    state.total = res.total;
    state.labels = {};
    for (const f of columns(table()).filter((x) => x.type === 'reference')) {
      const target = targetOf(f);
      const ids = [...new Set(res.records.map((r) => r.values[f.id]).filter((v): v is string => typeof v === 'string'))];
      if (target && ids.length) state.labels[f.id] = await api.lookupLabels(state.appId, target, ids);
    }
    renderList();
  }

  function renderList(): void {
    const t = table();
    const cols = columns(t);
    count.textContent = `${state.total} ${state.scope === 'trash' ? 'im Papierkorb' : 'Einträge'}${state.total > PAGE ? ` (erste ${PAGE})` : ''}`;
    newBtn.disabled = state.scope === 'trash';
    if (!state.records.length) {
      const empty = el('div', 'empty');
      empty.append(el('p', undefined, state.scope === 'trash' ? 'Der Papierkorb ist leer.' : state.search ? 'Keine Treffer.' : `Noch keine ${t.name}.`));
      if (state.scope === 'alive' && !state.search) empty.append(button(`Ersten Eintrag anlegen`, 'primary', () => openForm(null)));
      listWrap.replaceChildren(empty);
      return;
    }
    const tbl = el('table', 'grid');
    const thead = el('thead');
    const hr = el('tr');
    for (const f of cols) {
      const th = el('th');
      const sorted = state.sort?.fieldId === f.id ? state.sort.dir : null;
      th.setAttribute('aria-sort', sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none');
      if (isNumeric(f)) th.classList.add('num');
      if (f.type === 'formula') {
        // Formeln werden beim Lesen berechnet – Sortieren/Filtern in SQL ist (noch) nicht möglich.
        const s = el('span', 'th-static', `ƒ ${f.label}`);
        s.title = 'Berechnet – nicht sortierbar';
        th.append(s);
      } else {
        th.append(
          button(`${f.label}${sorted === 'asc' ? ' ▲' : sorted === 'desc' ? ' ▼' : ''}`, 'th-btn', async () => {
            state.sort = !sorted ? { fieldId: f.id, dir: 'asc' } : sorted === 'asc' ? { fieldId: f.id, dir: 'desc' } : null;
            await refresh();
          }),
        );
      }
      hr.append(th);
    }
    if (state.scope === 'trash') hr.append(el('th'));
    thead.append(hr);
    const tbody = el('tbody');
    for (const r of state.records) {
      const tr = el('tr');
      tr.tabIndex = 0;
      for (const f of cols) {
        const v = r.values[f.id] ?? null;
        const td = el('td', undefined, f.type === 'reference' ? (v === null ? '' : (state.labels[f.id]?.[String(v)] ?? '…')) : fieldType(f.type).format(v, specOf(f), { locale: LOCALE }));
        if (isNumeric(f)) td.classList.add('num');
        if (f.type === 'boolean' || (f.type === 'formula' && f.options?.resultType === 'boolean')) td.textContent = v === null ? '' : v ? '✓' : '—';
        const fe = r.formulaErrors?.[f.id];
        if (fe) {
          td.textContent = fe.code;
          td.title = fe.message;
          td.classList.add('formula-error');
        }
        tr.append(td);
      }
      if (state.scope === 'trash') {
        const td = el('td', 'actions');
        td.append(
          button('Wiederherstellen', 'ghost small', async () => {
            const res = await api.restore(state.appId, state.tableId, r.id, newOpId());
            if (res.ok) toast('Wiederhergestellt', 'ok', undoAction(res.txId));
            else toast(res.error.message, 'bad');
            await refresh();
          }),
        );
        tr.append(td);
      } else {
        const open = () => openForm(r);
        tr.addEventListener('click', open);
        tr.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open();
          }
        });
      }
      tbody.append(tr);
    }
    tbl.append(thead, tbody);
    listWrap.replaceChildren(tbl);
  }

  function formFields(t: TableDef): FieldDef[] {
    const form = def.forms?.find((f) => f.tableId === t.id);
    const byId = new Map(t.fields.map((f) => [f.id, f] as const));
    const ordered = form ? form.layout.sections.flatMap((s) => s.items.map((i) => byId.get(i.fieldId))).filter((f): f is FieldDef => !!f) : [];
    const rest = t.fields.filter((f) => !ordered.includes(f));
    return [...ordered, ...rest].filter((f) => isEditable(f, def));
  }

  /** Zieltabelle eines Verknüpfungsfelds (Ausgangsseite). */
  function targetOf(f: FieldDef): string | undefined {
    return (def.relations ?? []).find((r) => r.from.fieldId === f.id)?.to.tableId;
  }

  /** „Rückgängig“ über das Journal (app-service): dauerhaft, mit Konfliktprüfung. */
  function undoAction(txId: string) {
    return {
      label: 'Rückgängig',
      run: async () => {
        const r = await api.undo(txId);
        toast(r.ok ? 'Rückgängig gemacht' : r.error.message, r.ok ? 'ok' : 'bad');
        await refresh();
      },
    };
  }

  async function openForm(record: RecordData | null): Promise<void> {
    const t = table();
    // Ein Schlüssel je geöffnetem Formular: Doppelklick oder verlorene Antwort erzeugt keinen zweiten Datensatz.
    const opId = newOpId();
    const editors = new Map<string, Editor>();
    const form = el('form', 'form');
    form.noValidate = true;
    const h = el("h2", undefined, `${t.name} · ${record ? "Eintrag bearbeiten" : "Neuer Eintrag"}`);
    const grid = el('div', 'form-grid');
    for (const f of formFields(t)) {
      const value = record ? (record.values[f.id] ?? null) : null;
      let extras = {};
      if (f.type === 'reference') {
        const target = targetOf(f);
        const options = target ? await api.recordOptions(state.appId, target) : [];
        const currentLabel = target && typeof value === 'string' ? (await api.lookupLabels(state.appId, target, [value]))[value] : undefined;
        extras = { options, ...(currentLabel ? { currentLabel } : {}) };
      }
      const ed = createEditor(f, value, extras);
      editors.set(f.id, ed);
      grid.append(ed.root);
    }
    // Berechnete Felder (Formeln) nur lesend
    if (record) {
      for (const f of t.fields.filter((x) => x.type === 'formula' && !x.archived)) {
        const box = el('div', 'field computed');
        box.append(el('span', 'field-label', `ƒ ${f.label}`));
        const fe = record.formulaErrors?.[f.id];
        const out = el('p', `computed-value${fe ? ' formula-error' : ''}`, fe ? `${fe.code} – ${fe.message}` : fieldType(f.type).format(record.values[f.id] ?? null, specOf(f), { locale: LOCALE }) || '—');
        out.dataset.fieldId = f.id;
        box.append(out);
        grid.append(box);
      }
    }
    // Rückwärtsseiten: verknüpfte Datensätze anzeigen (nur lesend)
    if (record) {
      for (const f of t.fields.filter((x) => isInverse(x, def) && !x.archived)) {
        const rel = (def.relations ?? []).find((r) => r.to.inverseFieldId === f.id);
        if (!rel) continue;
        const rel2 = await api.related(state.appId, rel.id, record.id);
        const box = el('div', 'field related');
        box.append(el('span', 'field-label', f.label));
        box.append(el('p', 'related-list', rel2.records.length ? rel2.records.map((x) => x.label).join(', ') : '—'));
        grid.append(box);
      }
    }
    const meta = el('p', 'meta');
    if (record) meta.textContent = `Angelegt ${new Date(record.createdAt).toLocaleString(LOCALE)} · geändert ${new Date(record.updatedAt).toLocaleString(LOCALE)} · Version ${record.version}`;
    const formError = el('div', 'form-error');
    formError.setAttribute('role', 'alert');
    const actions = el('div', 'form-actions');
    const save = el('button', 'primary', 'Speichern');
    save.type = 'submit';
    const cancel = button('Abbrechen', 'ghost', () => dialog.close());
    if (record) {
      actions.append(
        button('In den Papierkorb', 'danger', async () => {
          const res = await api.remove(state.appId, state.tableId, record.id, opId);
          if (!res.ok) return void (formError.textContent = res.error.message);
          dialog.close();
          toast('In den Papierkorb verschoben', 'ok', undoAction(res.txId));
          await refresh();
        }),
      );
    }
    actions.append(el('span', 'spacer'), cancel, save);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      formError.textContent = '';
      const values: Record<string, CanonicalValue | null> = {};
      let bad = false;
      for (const [id, ed] of editors) {
        const r = ed.read();
        ed.setError(r.ok ? null : r.error.message);
        if (!r.ok) bad = true;
        else if (!record || r.value !== null || record.values[id] !== null) values[id] = r.value;
      }
      if (bad) return void (formError.textContent = 'Bitte markierte Felder prüfen.');
      save.disabled = true;
      const res = record
        ? await api.update(state.appId, state.tableId, record.id, values as FieldValues, record.version, opId)
        : await api.create(state.appId, state.tableId, values as FieldValues, opId);
      save.disabled = false;
      if (!res.ok) {
        for (const i of res.fieldIssues ?? []) editors.get(i.fieldId)?.setError(i.message);
        const fid = (res.error.details as { fieldId?: string } | undefined)?.fieldId;
        if (fid) editors.get(fid)?.setError(res.error.message);
        formError.textContent = res.error.code === 'record.version_conflict' ? 'Der Eintrag wurde inzwischen geändert. Bitte schließen und neu öffnen.' : res.error.message;
        return;
      }
      dialog.close();
      toast(record ? 'Gespeichert' : 'Angelegt', 'ok', undoAction(res.txId));
      await refresh();
    });
    form.append(h, grid, meta, formError, actions);
    dialog.replaceChildren(form);
    dialog.showModal();
    (grid.querySelector('input, select, textarea') as HTMLElement | null)?.focus();
  }

  renderTabs();
  await refresh();
}
