import { referencePanel } from './app-references.ts';
import type { ReferencePoint } from '@forge/data-engine';
/**
 * Runtime-Oberfläche: gespeicherte Ansichten (Tabelle, Galerie, Kanban, Kalender, Zeitleiste) mit Suche, Sortierung,
 * Papierkorb und Formularen nach Layout. Schreibt nie SQL – alles über die ForgeApi (RPC zum Worker).
 */
import { fieldType, type CanonicalValue } from '@forge/field-types';
import { evaluateFilter, type AppDefinition, type FieldDef, type Filter, type TableDef, type ViewDef } from '@forge/definition';
import { addDays, datePatch, isoDay, markdownPlainText, rangeFilter, rendererOf, viewFields, viewQuery } from '@forge/view-model';
import { viewTypeLabel } from './labels.ts';
import { startCrm } from './crm.ts';
import { renderCalendar, renderGallery, renderGraph, renderKanban, renderTimeline, type ViewContext } from './views.ts';
import { icon, withIcon, type IconName } from './icons.ts';
import { exportRecordMarkdown, openExportDialog, openImportDialog, type ExchangeContext } from './exchange.ts';
import { openHandoverDialog } from './handover.ts';
import { openBulkDialog } from './bulk-edit.ts';
import { dropDayDrafts } from './lifeos-day.ts';
import { renderLifeOs } from './lifeos.ts';
import { renderDashboard } from './dashboard.ts';
import { createFileApi, refsOf, thumb } from './filestore.ts';
import { openVersions } from './viewer.ts';
import { openRecordHistory } from './timeline.ts';
import { citeUsagesBox, openBibExportDialog, openBibImportDialog, type LiteratureContext } from './literature.ts';
import { openIcmDialog } from './icm.ts';
import { MIND_EVENT, type MindFocus } from './mind.ts';
import type { FieldValues, QuerySpec, RecordData } from '@forge/data-engine';
import type { ForgeApi, InitInfo } from '../worker/protocol.ts';
import { button, confirmBox, el, newOpId, toast, webLink } from './dom.ts';
import { deliver } from './files.ts';
import { LOCALE, createEditor, documentEditor, isEditable, isInverse, specOf, type Editor } from './editors.ts';
import { OPEN_RECORD_EVENT, type WikiHit } from './markdown.ts';
import { dayHandovers, type DayEntry, type DayHandoverInput, type DayInput, type PlanRef, documentLayout, inlineEditProblem, nextCell, noteLayout } from '@forge/app-service';
import { loadObsidian, openInObsidian } from './obsidian.ts';
import { folderLinkKey, folderLinkSupported, getFolderLink, openFolderLinkDialog, startFolderAutoSync, syncFolder, type FolderSyncContext } from './folder-link.ts';
import { __ } from './i18n.ts';
import { favoriteButton, favoriteKeys } from './favorites.ts';
import { diagBox, mountHtmlFrame } from './html-app.ts';

/** Bis zu so vielen Eigenschaften öffnet eine Tabelle mit Markdown-Inhalt als Dokument (ADR-0063). */
const DOC_DEFAULT_PROPS = 3;

interface State {
  appId: string;
  def: AppDefinition;
  tableId: string;
  search: string;
  sort: { fieldId: string; dir: 'asc' | 'desc' } | null;
  /** Gewähltes Dashboard (Stufe D); null = Tabellenbereich. */
  dashboardId: string | null;
  /** Gewählte gespeicherte Ansicht (null = Standardtabelle, falls die Tabelle keine Ansichten hat). */
  viewId: string | null;
  /** Kalender: angezeigter Monat; Zeitleiste: erster Tag des Fensters. */
  month: { y: number; m: number };
  tlFrom: string;
  scope: 'alive' | 'trash';
  records: RecordData[];
  total: number;
  /** Anzeigenamen verknüpfter Datensätze: fieldId → recordId → Name. */
  labels: Record<string, Record<string, string>>;
  /** Markierte Einträge (Stufe E6) – für Export der Auswahl. */
  selected: Set<string>;
  /** Abfrage der aktuellen Liste – für „Weitere laden“ (Stufe S1). */
  spec: QuerySpec | null;
  loadingMore: boolean;
}

const PAGE = 500;

/** `initial`: Einstieg von der Nexus-Startseite (Tabelle, Datensatz oder Dashboard direkt öffnen). */
export async function startApp(root: HTMLElement, api: ForgeApi, appId: string, _info: InitInfo, below: HTMLElement[], headerExtras: HTMLElement[] = [], initial: { tableId?: string; recordId?: string; dashboardId?: string; part?: string; create?: { title?: string } } = {}, navigate: (point: ReferencePoint) => void): Promise<void> {
  const def = await api.getDefinition(appId);
  const firstTable = def.tables.find((t) => !t.archived)!;
  const now = new Date();
  const todayIso = () => {
    const d = new Date();
    return isoDay(d.getFullYear(), d.getMonth() + 1, d.getDate());
  };
  const state: State = {
    appId,
    def,
    tableId: firstTable.id,
    search: '',
    sort: null,
    viewId: null,
    dashboardId: null,
    month: { y: now.getFullYear(), m: now.getMonth() + 1 },
    tlFrom: addDays(todayIso(), -14),
    scope: 'alive',
    records: [],
    total: 0,
    labels: {},
    selected: new Set(),
    spec: null,
    loadingMore: false,
  };
  const files = createFileApi(api);
  const viewsOf = (tableId: string): ViewDef[] => (def.views ?? []).filter((v) => v.tableId === tableId);
  const currentView = (): ViewDef | undefined => viewsOf(state.tableId).find((v) => v.id === state.viewId);
  const selectDefaultView = () => {
    state.viewId = viewsOf(state.tableId)[0]?.id ?? null;
  };
  if (initial.tableId && def.tables.some((t) => t.id === initial.tableId && !t.archived)) state.tableId = initial.tableId;
  if (initial.dashboardId && (def.dashboards ?? []).some((d) => d.id === initial.dashboardId)) state.dashboardId = initial.dashboardId;
  // Life OS (ADR-0059): Cockpit als eigener erster Reiter, Startseite der App
  const LIFEOS = '__lifeos__';
  const isLifeOs = def['x-cuong-lifeos'] === 1;
  if (isLifeOs && !initial.tableId && !initial.dashboardId && !initial.recordId) state.dashboardId = LIFEOS;
  // Eingebettete HTML-Apps (ADR-0102): je eine als Reiter, Kennung „html:<ID>“ im Reiter-Zustand
  const HTML_TAB = 'html:';
  const embedded = await api.embeddedHtmlApps(appId);
  let htmlMounted: string | null = null;
  selectDefaultView();
  const TL_DAYS = 91;

  // Kopf der App (Stufe U1): Name als Seitentitel; Speicherstatus steht in der globalen Kopfzeile
  const header = el('header', 'topbar');
  const title = el('div', 'title');
  const nameRow = el('div', 'title-row');
  nameRow.append(el('h1', 'app-name', def.app.name));
  title.append(el('span', 'eyebrow', __('App')), nameRow);
  // Favoriten (ADR-0085): Stern für den aktuellen Reiter (Tabelle oder Dashboard)
  const favKeys = await favoriteKeys(api);
  const favHead = favoriteButton(api, favKeys, () => {
    const d = (def.dashboards ?? []).find((x) => x.id === state.dashboardId);
    return d ? d.name : (def.tables.find((t) => t.id === state.tableId)?.name ?? '');
  });
  nameRow.append(favHead.root);
  const pills = el('div', 'pills');
  pills.append(...headerExtras);
  header.append(title, pills);

  if (def['x-cuong-crm'] === 1 && await startCrm(root, header, api, def, initial, below, navigate)) return;
  const tabs = el('nav', 'tabs');
  tabs.setAttribute('aria-label', __('Tabellen'));
  const viewBar = el('nav', 'viewbar');
  viewBar.setAttribute('aria-label', __('Ansichten'));
  const toolbar = el('div', 'toolbar');
  const search = el('input', 'search');
  search.type = 'search';
  search.placeholder = __('Suchen …');
  search.setAttribute('aria-label', __('Suchen'));
  const count = el('span', 'count');
  const trashBtn = button(__('Papierkorb'), 'ghost', async () => {
    state.scope = state.scope === 'alive' ? 'trash' : 'alive';
    trashBtn.classList.toggle('active', state.scope === 'trash');
    trashBtn.setAttribute('aria-pressed', String(state.scope === 'trash'));
    await refresh();
  });
  trashBtn.setAttribute('aria-pressed', 'false');
  const newBtn = button(__('+ Neu'), 'primary', () => openForm(null));
  // Direktbearbeitung (ADR-0086): Zellen statt Formular; gemerkt je Gerät im Browser
  const INLINE_KEY = 'cuong-os.inline-edit';
  let inlineEdit = false;
  try { inlineEdit = localStorage.getItem(INLINE_KEY) === '1'; } catch { /* ohne Speicher: aus */ }
  const inlineBtn = withIcon(button(__('Direkt bearbeiten'), 'ghost', async () => {
    inlineEdit = !inlineEdit;
    try { localStorage.setItem(INLINE_KEY, inlineEdit ? '1' : '0'); } catch { /* privater Modus */ }
    inlineBtn.setAttribute('aria-pressed', String(inlineEdit));
    inlineBtn.classList.toggle('active', inlineEdit);
    renderList();
  }, __('Zellen direkt in der Tabelle bearbeiten statt im Formular')), 'edit');
  inlineBtn.dataset.role = 'inline-edit';
  inlineBtn.setAttribute('aria-pressed', String(inlineEdit));
  inlineBtn.classList.toggle('active', inlineEdit);
  const csvBtn = button('CSV', 'ghost', async () => {
    const r = await deliver(await api.exportCsv(state.appId, state.tableId));
    if (r !== 'cancelled') toast('CSV exportiert');
  }, __('Aktuelle Tabelle als CSV exportieren'));
  // Export und Import (Stufe E5/E6): JSON hin und zurück, Markdown nur hinaus
  const exchange = (): ExchangeContext => ({
    appId: state.appId,
    def,
    table: table(),
    viewName: currentView()?.name ?? null,
    spec: () => {
      const r = renderer();
      const range = visibleRange();
      const extraWhere: Filter | undefined = range && (r.kind === 'calendar' || r.kind === 'timeline') ? rangeFilter(r.start, r.end, range.from, range.to) : undefined;
      const q = viewQuery(table(), currentView(), { sort: state.sort, ...(extraWhere ? { extraWhere } : {}) });
      return { tableId: state.tableId, ...(state.search ? { search: state.search } : {}), ...(q.where ? { where: q.where } : {}), orderBy: q.orderBy };
    },
    columns: () => columns(table()).map((f) => f.id),
    selected: () => [...state.selected],
    onImported: async (txId, message) => {
      toast(message, 'ok', txId ? undoAction(txId) : undefined);
      await refresh();
    },
  });
  const exportBtn = withIcon(button(__('Export …'), 'ghost', () => openExportDialog(api, exchange()), __('Als JSON, Markdown oder CSV exportieren')), 'download');
  exportBtn.dataset.role = 'export';
  const importBtn = withIcon(button(__('Import …'), 'ghost', () => openImportDialog(api, exchange()), __('JSON-Daten importieren (mit Vorschau)')), 'upload');
  importBtn.dataset.role = 'import';
  // Ordner verbinden (ADR-0072): Notiz- und Wiki-Tabellen mit einem Ordner voller .md-Dateien abgleichen – nur Chrome/Edge
  const folderKey = () => folderLinkKey(_info.workspaceId, state.appId, state.tableId);
  const folderCtx: FolderSyncContext = {
    api,
    appId: state.appId,
    table: () => table(),
    onChanged: () => refresh(),
    undo: async (txIds) => {
      for (const tx of [...txIds].reverse()) {
        const u = await api.undo(tx);
        if (!u.ok && u.error.code !== 'undo.already') return void toast(u.error.message, 'bad');
      }
      toast(__('Rückgängig gemacht'));
      await refresh();
    },
  };
  const folderBtn = withIcon(button(__('Ordner …'), 'ghost', () => openFolderLinkDialog(folderCtx, folderKey(), () => void updateFolderBtn()), __('Mit einem Ordner voller Markdown-Dateien abgleichen (z. B. Obsidian)')), 'data');
  folderBtn.dataset.role = 'folder-link';
  folderBtn.hidden = true;
  async function updateFolderBtn(): Promise<void> {
    const t = table();
    folderBtn.hidden = !folderLinkSupported() || !noteLayout(t);
    if (folderBtn.hidden) return;
    const link = await getFolderLink(folderKey());
    const label = folderBtn.querySelector('.label');
    if (label) label.textContent = link ? (link.conflicts ? __('Ordner: {name} ({n} Konflikte)', { name: link.name, n: link.conflicts }) : __('Ordner: {name}', { name: link.name })) : __('Ordner …');
    folderBtn.classList.toggle('linked', !!link);
  }
  // Hintergrund-Abgleich der angezeigten Tabelle (nur mit erteilter Erlaubnis; Konflikte bleiben offen)
  const stopFolderSync = startFolderAutoSync(async () => {
    if (!root.isConnected) return stopFolderSync();
    if (!folderLinkSupported() || !noteLayout(table()) || document.querySelector('dialog[open]')) return;
    const link = await getFolderLink(folderKey());
    if (link && (await syncFolder(folderCtx, link, { interactive: false }))) await updateFolderBtn();
  });
  // Literatur (ADR-0073): in der Tabelle „Quellen“ einer Literatur-App BibTeX/RIS einlesen und Literaturverzeichnis
  const isLiterature = def['x-cuong-literatur'] === 1;
  const sourcesTable = isLiterature ? def.tables.find((x) => x.key === 'quellen' && !x.archived) : undefined;
  const litCtx = async (): Promise<LiteratureContext> => ({
    api,
    appId: state.appId,
    projects: (await api.literatureInfo(state.appId))?.projects ?? [],
    selected: () => [...state.selected],
    onImported: async (txId, message) => {
      toast(message, 'ok', txId ? undoAction(txId) : undefined);
      await refresh();
    },
  });
  const bibImportBtn = withIcon(button(__('BibTeX/RIS …'), 'ghost', async () => openBibImportDialog(await litCtx()), __('Literatur aus Zotero, Citavi oder Google Scholar einlesen (BibTeX, RIS)')), 'upload');
  bibImportBtn.dataset.role = 'bib-import-open';
  const bibExportBtn = withIcon(button(__('Literaturverzeichnis …'), 'ghost', async () => openBibExportDialog(await litCtx()), __('Literaturverzeichnis (APA), BibTeX oder RIS erzeugen')), 'download');
  bibExportBtn.dataset.role = 'bib-export-open';
  const updateLiteratureBtns = () => {
    const show = !!sourcesTable && state.tableId === sourcesTable.id;
    bibImportBtn.hidden = !show;
    bibExportBtn.hidden = !show;
  };
  // AI Handover (ADR-0062): aktuelle Tabelle mit Ansicht; in der Kopfzeile für die ganze App
  const handoverBtn = button(__('AI Handover …'), 'ghost', () => openHandoverDialog(api, { appId: state.appId, def, tableId: state.tableId, viewId: state.viewId, onChanged: refresh }), __('Tabelle als Markdown für ein Sprachmodell aufbereiten'));
  handoverBtn.dataset.role = 'handover';
  const appHandoverBtn = button(__('AI Handover'), 'ghost small', () => openHandoverDialog(api, { appId: state.appId, def, onChanged: refresh }), __('Ganze App als Markdown für ein Sprachmodell aufbereiten'));
  appHandoverBtn.dataset.role = 'app-handover';
  pills.append(appHandoverBtn);
  // Mehrfachbearbeitung (Stufe M1): nur sichtbar, solange Einträge markiert sind
  const bulkBtn = withIcon(
    button(__('Bearbeiten …'), 'ghost', () =>
      openBulkDialog(api, {
        appId: state.appId,
        def,
        table: table(),
        scope: state.scope === 'trash' ? 'trash' : 'alive',
        selected: [...state.selected],
        onDone: async (txId, message) => {
          state.selected.clear();
          toast(message, 'ok', txId ? undoAction(txId) : undefined);
          await refresh();
        },
      }),
    __('Markierte Einträge gemeinsam ändern')),
    'edit',
  );
  bulkBtn.dataset.role = 'bulk-edit';
  bulkBtn.hidden = true;
  // Suche mit Lupe (Stufe U2)
  const searchWrap = el('div', 'search-wrap');
  searchWrap.append(icon('search', 'icon search-icon'), search);
  const relatedButton = button(__('Verknüpfte Spalten'), 'ghost', chooseRelated);
  // Suche und „Neu“ stehen vorn; die übrigen Aktionen ruhig dahinter, am Handy in einer Zeile zum Schieben (ADR-0107)
  const toolMore = el('div', 'tool-more');
  toolMore.append(relatedButton, bulkBtn, inlineBtn, csvBtn, exportBtn, importBtn, bibImportBtn, bibExportBtn, folderBtn, handoverBtn, trashBtn);
  toolbar.append(searchWrap, count, newBtn, toolMore);

  const listWrap = el('div', 'list-wrap');
  const dialog = el('dialog', 'sheet');
  root.replaceChildren(header, tabs, viewBar, toolbar, listWrap, dialog, ...below);

  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.search = search.value;
      void refresh();
    }, 150);
  });

  const NUMERIC = ['integer', 'decimal', 'currency', 'percent'];
  const isNumeric = (f: FieldDef) => NUMERIC.includes(f.type) || ((f.type === 'formula' || f.type === 'rollup') && NUMERIC.includes(f.options?.resultType ?? ''));
  const table = (): TableDef => def.tables.find((t) => t.id === state.tableId)!;

  function columns(t: TableDef): FieldDef[] {
    return viewFields(t, currentView(), (f) => fieldType(f.type).supported && !f.archived && !isInverse(f, def));
  }

  // Persönliche Spaltenauswahl je Tabellenansicht; ausschließlich Definitions-IDs speichern.
  function relatedKey() {
    return JSON.stringify(['cuong.related', appId, state.tableId, state.viewId]);
  }
  function relatedChoices() {
    return table().fields.filter(f => !f.archived).flatMap(source => {
      const rel = def.relations?.find(r => r.from.fieldId === source.id && r.kind !== 'many_to_many');
      const target = def.tables.find(t => t.id === rel?.to.tableId && !t.archived);
      return target ? target.fields.filter(f => !f.archived && fieldType(f.type).supported && !fieldType(f.type).system && !['reference','formula','file','image'].includes(f.type)).map(field => ({
        source, target, field, key: source.id + '/' + field.id, label: source.label + ' → ' + field.label,
      })) : [];
    });
  }
  const preferences = new Map<string, Set<string>>();
  function relatedSelection() {
    const key = relatedKey();
    if (!preferences.has(key)) {
      let ids: unknown = [];
      try { ids = JSON.parse(localStorage.getItem(key) ?? '[]'); } catch { /* lokale Einstellungen optional */ }
      preferences.set(key, new Set<string>(Array.isArray(ids) ? ids.filter(x => typeof x === 'string') : []));
    }
    return preferences.get(key)!;
  }
  function chooseRelated() {
    const selected = relatedSelection();
    const next = new Set(selected);
    dialog.replaceChildren(el('h2', undefined, __('Verknüpfte Spalten')));
    for (const choice of relatedChoices()) {
      const box = el('input');
      box.type = 'checkbox';
      box.checked = next.has(choice.key);
      box.onchange = () => { if (box.checked) next.add(choice.key); else next.delete(choice.key); };
      const label = el('label', 'check');
      label.append(box, choice.label);
      dialog.append(label);
    }
    dialog.append(button(__('Abbrechen'), 'ghost', () => dialog.close()), button(__('Übernehmen'), 'primary', async () => {
      preferences.set(relatedKey(), next);
      try { localStorage.setItem(relatedKey(), JSON.stringify([...next])); } catch { /* Auswahl gilt für diese Sitzung */ }
      dialog.close();
      await refresh();
    }));
    dialog.showModal();
  }

  function renderViewBar(): void {
    const views = viewsOf(state.tableId);
    viewBar.hidden = views.length < 2;
    viewBar.replaceChildren(
      ...views.map((v) => {
        const b = button(`${v.name}`, `view-tab${v.id === state.viewId ? ' active' : ''}`, async () => {
          state.viewId = v.id;
          state.sort = null;
          renderViewBar();
          await refresh();
        });
        b.dataset.viewId = v.id;
        b.title = viewTypeLabel(v.type) ?? __('Tabelle');
        b.setAttribute('aria-current', String(v.id === state.viewId));
        b.prepend(icon(VIEW_ICONS[rendererOf(v.type)] ?? 'table', 'icon view-icon'));
        return b;
      }),
    );
  }

  function renderTabs(): void {
    const dashTabs = (def.dashboards ?? []).map((d) => {
      const active = state.dashboardId === d.id;
      const b = button(d.name, `tab dash-tab${active ? ' active' : ''}`, async () => {
        state.dashboardId = d.id;
        renderTabs();
        await refresh();
      });
      b.dataset.dashboardId = d.id;
      b.prepend(icon('dashboard', 'icon view-icon'));
      b.setAttribute('aria-current', String(active));
      return b;
    });
    const lifeTab = isLifeOs
      ? (() => {
          const active = state.dashboardId === LIFEOS;
          const b = button(__('Cockpit'), `tab dash-tab${active ? ' active' : ''}`, async () => {
            state.dashboardId = LIFEOS;
            renderTabs();
            await refresh();
          });
          b.dataset.role = 'lifeos-tab';
          b.prepend(icon('nexus', 'icon view-icon'));
          b.setAttribute('aria-current', String(active));
          return [b];
        })()
      : [];
    const htmlTabs = embedded.map((h) => {
      const key = HTML_TAB + h.id;
      const active = state.dashboardId === key;
      const b = button(h.embed?.label ?? h.name, `tab dash-tab${active ? ' active' : ''}`, async () => {
        state.dashboardId = key;
        renderTabs();
        await refresh();
      });
      b.dataset.role = 'html-tab';
      b.dataset.htmlApp = h.id;
      b.title = __('HTML-App · isoliert');
      b.prepend(icon('html', 'icon view-icon'));
      b.setAttribute('aria-current', String(active));
      return b;
    });
    tabs.replaceChildren(
      ...lifeTab,
      ...dashTabs,
      ...htmlTabs,
      ...def.tables
        .filter((t) => !t.archived)
        .map((t) => {
          const b = button(t.name, `tab${!state.dashboardId && t.id === state.tableId ? ' active' : ''}`, async () => {
            state.dashboardId = null;
            state.tableId = t.id;
            state.sort = null;
            selectDefaultView();
            renderViewBar();
            state.scope = 'alive';
            trashBtn.classList.remove('active');
            renderTabs();
            await refresh();
          });
          b.setAttribute('aria-current', String(!state.dashboardId && t.id === state.tableId));
          return b;
        }),
    );
  }

  /** Darstellung der aktuellen Ansicht; im Papierkorb immer Tabelle. Fehlt ein Konfigurationsfeld, ebenfalls Tabelle. */
  function renderer(): { kind: 'table' } | { kind: 'gallery' } | { kind: 'graph' } | { kind: 'kanban'; group: FieldDef } | { kind: 'calendar' | 'timeline'; start: FieldDef; end?: FieldDef } {
    const v = currentView();
    if (!v || state.scope === 'trash') return { kind: 'table' };
    const t = table();
    const f = (id?: string) => (id ? t.fields.find((x) => x.id === id && !x.archived) : undefined);
    const kind = rendererOf(v.type);
    if (kind === 'kanban') {
      const g = f(v.config?.groupFieldId);
      return g ? { kind, group: g } : { kind: 'table' };
    }
    if (kind === 'calendar' || kind === 'timeline') {
      const st = f(v.config?.dateFieldId);
      const en = f(v.config?.endDateFieldId);
      return st ? { kind, start: st, ...(en ? { end: en } : {}) } : { kind: 'table' };
    }
    return kind === 'gallery' || kind === 'graph' ? { kind } : { kind: 'table' };
  }

  function visibleRange(): { from: string; to: string } | null {
    const r = renderer();
    if (r.kind === 'calendar') {
      const first = isoDay(state.month.y, state.month.m, 1);
      const wd = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
      const from = addDays(first, -wd);
      return { from, to: addDays(from, 41) };
    }
    if (r.kind === 'timeline') return { from: state.tlFrom, to: addDays(state.tlFrom, TL_DAYS - 1) };
    return null;
  }

  async function refresh(): Promise<void> {
    const favDash = (def.dashboards ?? []).find((d) => d.id === state.dashboardId);
    favHead.set(state.dashboardId === LIFEOS || state.dashboardId?.startsWith(HTML_TAB) ? null : favDash ? { kind: 'dashboard', appId: state.appId, dashboardId: favDash.id } : state.scope === 'trash' ? null : { kind: 'table', appId: state.appId, tableId: state.tableId });
    void updateFolderBtn();
    updateLiteratureBtns();
    const html = state.dashboardId?.startsWith(HTML_TAB) ? embedded.find((h) => HTML_TAB + h.id === state.dashboardId) : undefined;
    if (html) {
      // HTML-Reiter (ADR-0102): läuft im Runner; bei weiteren Aktualisierungen nicht neu starten (Zustand der Seite bleibt)
      toolbar.hidden = true;
      viewBar.hidden = true;
      if (htmlMounted === html.id && listWrap.querySelector('iframe.html-frame')) return;
      listWrap.className = 'list-wrap view-html';
      const diag = diagBox();
      const frameBox = el('div', 'html-frame-box html-tab-frame');
      const bar = el('div', 'html-tab-bar');
      bar.append(el('span', 'meta', `${html.embed?.mode === 'read' ? __('Nur lesen') : __('Lesen und schreiben')} · ${__('läuft isoliert ohne Internet')}`), button(__('Neu starten'), 'ghost small', () => runner.restart()));
      listWrap.replaceChildren(bar, diag.root, frameBox);
      const runner = mountHtmlFrame(frameBox, api, html, diag);
      htmlMounted = html.id;
      return;
    }
    htmlMounted = null;
    if (state.dashboardId === LIFEOS) {
      toolbar.hidden = true;
      viewBar.hidden = true;
      listWrap.className = 'list-wrap view-lifeos';
      const r = await api.lifeOs(state.appId);
      if (!r.ok) return void listWrap.replaceChildren(el('p', 'notice warn', r.error.message));
      renderLifeOs(listWrap, r.value, lifeOsActions());
      return;
    }
    const dash = (def.dashboards ?? []).find((d) => d.id === state.dashboardId);
    toolbar.hidden = !!dash;
    if (dash) {
      viewBar.hidden = true;
      listWrap.className = 'list-wrap view-dashboard';
      // Anzeigezeitzone: Versatz östlich von UTC in Minuten (für Zeitpunkte in Zeitrastern)
      const zoneOffsetMinutes = -new Date().getTimezoneOffset();
      await renderDashboard(listWrap, def, dash, {
        load: async (selections) => {
          const r = await api.dashboardData(state.appId, dash.id, { zoneOffsetMinutes, selections });
          return r.ok ? r.value.widgets : { error: r.error.message };
        },
        options: async (f) => {
          const field = def.tables.find((t) => t.id === f.tableId)?.fields.find((x) => x.id === f.fieldId);
          if (!field) return [];
          if (field.type === 'boolean') return [{ value: 'true', label: __('Ja') }, { value: 'false', label: __('Nein') }];
          if (field.type === 'single_select') return (field.options?.choices ?? []).filter((c) => !c.archived).map((c) => ({ value: c.id, label: c.label }));
          const target = targetOf(field);
          return target ? (await api.recordOptions(state.appId, target)).map((o) => ({ value: o.id, label: o.label })) : [];
        },
      });
      return;
    }
    renderViewBar();
    const r = renderer();
    const range = visibleRange();
    const extraWhere: Filter | undefined = range && (r.kind === 'calendar' || r.kind === 'timeline') ? rangeFilter(r.start, r.end, range.from, range.to) : undefined;
    const q = viewQuery(table(), state.scope === 'trash' ? undefined : currentView(), { sort: state.sort, ...(extraWhere ? { extraWhere } : {}) });
    const spec: QuerySpec = {
      tableId: state.tableId,
      scope: state.scope,
      limit: PAGE,
      ...(state.search ? { search: state.search } : {}),
      ...(q.where ? { where: q.where } : {}),
      orderBy: q.orderBy,
    };
    const res = await api.query(state.appId, spec);
    state.spec = spec;
    state.records = res.records;
    state.total = res.total;
    state.labels = {};
    await loadLabels(res.records);
    renderList();
  }

  /** Namen verknüpfter Einträge für die angezeigten Datensätze nachladen (ergänzt state.labels). */
  async function loadLabels(records: RecordData[]): Promise<void> {
    if (renderer().kind === 'table') {
      for (const choice of relatedChoices().filter(c => relatedSelection().has(c.key))) {
        const ids = records.map(r => r.values[choice.source.id]).filter((v): v is string => typeof v === 'string');
        if (ids.length) state.labels[choice.key] = { ...state.labels[choice.key], ...await api.lookupLabels(appId, choice.target.id, ids, choice.field.id) };
      }
    }
    // Graph-Ansicht braucht die Namen aller Verknüpfungsziele, sonst nur die der angezeigten Spalten
    const labelFields = renderer().kind === 'graph' ? table().fields.filter((x) => !x.archived) : [...columns(table()), table().fields.find((x) => x.id === table().primaryFieldId)!];
    for (const f of labelFields.filter((x) => x.type === 'reference')) {
      const target = targetOf(f);
      const known = state.labels[f.id] ?? {};
      // n:m (ADR-0057): Werte sind Listen von IDs
      const ids = [...new Set(records.flatMap((r) => refIds(r.values[f.id])).filter((v) => !(v in known)))];
      if (target && ids.length) state.labels[f.id] = { ...known, ...(await api.lookupLabels(state.appId, target, ids)) };
    }
  }

  /** Nächste Seite der aktuellen Liste laden (Stufe S1) – per Knopf oder beim Scrollen ans Ende. */
  async function loadMore(): Promise<void> {
    if (!state.spec || state.loadingMore || state.records.length >= state.total) return;
    state.loadingMore = true;
    try {
      const spec = state.spec;
      const res = await api.query(state.appId, { ...spec, offset: state.records.length });
      if (spec !== state.spec) return; // inzwischen neu gefiltert
      const seen = new Set(state.records.map((r) => r.id));
      const fresh = res.records.filter((r) => !seen.has(r.id));
      state.records = [...state.records, ...fresh];
      state.total = res.total;
      await loadLabels(fresh);
      renderList();
    } finally {
      state.loadingMore = false;
    }
  }

  /** „Weitere laden“ unter der Liste; lädt auch automatisch, sobald er sichtbar wird. */
  function moreNode(): HTMLElement | null {
    if (state.records.length >= state.total) return null;
    const rest = state.total - state.records.length;
    const b = button(__('Weitere {n} laden ({rest} offen)', { n: Math.min(PAGE, rest).toLocaleString(LOCALE), rest: rest.toLocaleString(LOCALE) }), 'ghost load-more', () => loadMore());
    b.dataset.role = 'load-more';
    if ('IntersectionObserver' in globalThis) {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void loadMore();
        }
      }, { rootMargin: '400px' });
      queueMicrotask(() => b.isConnected && io.observe(b));
    }
    return b;
  }

  /** Formatierter Zellwert (Verknüpfungsnamen, Ja/Nein, Formelfehler). */
  function cellText(f: FieldDef, r: RecordData): string {
    const fe = r.formulaErrors?.[f.id];
    if (fe) return fe.code;
    const v = r.values[f.id] ?? null;
    if (f.type === 'reference') return refIds(v).map((id) => state.labels[f.id]?.[id] ?? '…').join(', ');
    if (f.type === 'boolean' || ((f.type === 'formula' || f.type === 'rollup') && f.options?.resultType === 'boolean')) return v === null ? '' : v ? '✓' : '—';
    if (f.type === 'long_text' && f.options?.format === 'markdown') return typeof v === 'string' ? markdownPlainText(v, 160) : '';
    return fieldType(f.type).format(v, specOf(f), { locale: LOCALE });
  }

  /** Ziehen in Kalender und Zeitleiste (Stufe V1): Datum um Tage verschieben, mit Rückgängig. */
  async function moveDates(r: RecordData, start: FieldDef, end: FieldDef | undefined, startDays: number, endDays: number): Promise<void> {
    const patch = datePatch(r, start, end, startDays, endDays);
    if (!patch) return;
    const res = await api.update(state.appId, state.tableId, r.id, patch as FieldValues, r.version, newOpId());
    const days = startDays || endDays;
    const d = Math.abs(days);
    const msg = startDays
      ? (days > 0 ? (d === 1 ? __('Verschoben um 1 Tag später') : __('Verschoben um {n} Tage später', { n: d })) : d === 1 ? __('Verschoben um 1 Tag früher') : __('Verschoben um {n} Tage früher', { n: d }))
      : days > 0 ? (d === 1 ? __('Ende verschoben um 1 Tag später') : __('Ende verschoben um {n} Tage später', { n: d })) : d === 1 ? __('Ende verschoben um 1 Tag früher') : __('Ende verschoben um {n} Tage früher', { n: d });
    if (res.ok) toast(msg, 'ok', undoAction(res.txId));
    else toast(res.error.code === 'record.invalid' ? (res.fieldIssues?.[0]?.message ?? res.error.message) : res.error.message, 'bad');
    await refresh();
  }

  async function moveTo(r: RecordData, fieldId: string, key: string | null, label: string): Promise<void> {
    const res = await api.update(state.appId, state.tableId, r.id, { [fieldId]: key } as FieldValues, r.version, newOpId());
    if (res.ok) toast(__('Nach „{col}“ verschoben', { col: label }), 'ok', undoAction(res.txId));
    else toast(res.error.code === 'record.invalid' ? (res.fieldIssues?.[0]?.message ?? res.error.message) : res.error.message, 'bad');
    await refresh();
  }

  function updateCount(): void {
    const range = visibleRange();
    const sel = state.selected.size ? __(' · {n} markiert', { n: state.selected.size }) : '';
    const n = (x: number) => x.toLocaleString(LOCALE);
    count.textContent = (state.records.length < state.total ? __('{shown} von {total}', { shown: n(state.records.length), total: n(state.total) }) : n(state.total)) + ' ' + (state.scope === 'trash' ? __('im Papierkorb') : range ? __('im Zeitraum') : __('Einträge')) + sel;
    bulkBtn.hidden = !state.selected.size;
    bulkBtn.lastChild!.textContent = state.selected.size ? (state.scope === 'trash' ? __('Wiederherstellen ({n}) …', { n: state.selected.size }) : __('Bearbeiten ({n}) …', { n: state.selected.size })) : __('Bearbeiten …');
  }

  function renderList(): void {
    const t = table();
    const cols = columns(t);
    const r = renderer();
    const range = visibleRange();
    updateCount();
    const choices = r.kind === 'table' ? relatedChoices() : [];
    relatedButton.hidden = !choices.length;
    const related = choices.filter(c => relatedSelection().has(c.key));
    newBtn.disabled = state.scope === 'trash';
    inlineBtn.hidden = r.kind !== 'table' || state.scope === 'trash';
    const inline = inlineEdit && r.kind === 'table' && state.scope === 'alive';
    listWrap.className = `list-wrap view-${r.kind}`;
    if (r.kind !== 'table') {
      const primary = t.fields.find((f) => f.id === t.primaryFieldId)!;
      const ctx: ViewContext = {
        records: state.records,
        fields: cols.filter((f) => f.id !== primary.id && f.type !== 'image' && !(r.kind === 'kanban' && f.id === r.group.id)),
        primary,
        text: cellText,
        cover: (rec) => {
          const imgField = (r.kind === 'gallery' || r.kind === 'kanban' ? [...cols, ...t.fields] : []).find((f) => f.type === 'image' && !f.archived);
          const ref = imgField ? refsOf(rec.values[imgField.id])[0] : undefined;
          return ref ? thumb(files, ref, 'card-cover') : null;
        },
        open: (rec) => void openForm(rec),
        create: (prefill) => void openForm(null, prefill as Record<string, CanonicalValue | null>),
        ...(r.kind === 'calendar' || r.kind === 'timeline' ? { moveDates: (rec: RecordData, sd: number, ed: number) => void moveDates(rec, r.start, r.end, sd, ed) } : {}),
      };
      const shift = (delta: -1 | 0 | 1) => {
        if (r.kind === 'calendar') {
          if (delta === 0) state.month = { y: new Date().getFullYear(), m: new Date().getMonth() + 1 };
          else {
            const m0 = state.month.y * 12 + (state.month.m - 1) + delta;
            state.month = { y: Math.floor(m0 / 12), m: (m0 % 12) + 1 };
          }
        } else state.tlFrom = delta === 0 ? addDays(todayIso(), -14) : addDays(state.tlFrom, delta * 30);
        void refresh();
      };
      if (r.kind === 'gallery') listWrap.replaceChildren(...(state.records.length ? [renderGallery(ctx), moreNode()].filter((x): x is HTMLElement => !!x) : [emptyNode(t)]));
      else if (r.kind === 'kanban') listWrap.replaceChildren(...[renderKanban(ctx, r.group, (rec, col) => void moveTo(rec, r.group.id, col.key, col.label)), moreNode()].filter((x): x is HTMLElement => !!x));
      else if (r.kind === 'graph') {
        const refs = t.fields.filter((f) => f.type === 'reference' && !f.archived).flatMap((f) => {
          const target = targetOf(f);
          return target ? [{ field: f, targetTableId: target }] : [];
        });
        listWrap.replaceChildren(renderGraph(ctx, refs, t.id, state.labels, (id) => def.tables.find((x) => x.id === id)?.name ?? ''));
      } else if (r.kind === 'calendar') listWrap.replaceChildren(renderCalendar(ctx, r.start, r.end, state.month.y, state.month.m, todayIso(), shift));
      else listWrap.replaceChildren(renderTimeline(ctx, r.start, r.end, range!.from, range!.to, todayIso(), shift));
      return;
    }
    if (!state.records.length) {
      listWrap.replaceChildren(emptyNode(t));
      return;
    }
    const tbl = el('table', 'grid');
    const thead = el('thead');
    const hr = el('tr');
    // Auswahl (Stufe E6): Kästchen je Zeile, im Kopf „alle“
    const selectable = true; // auch im Papierkorb: gemeinsam wiederherstellen (Stufe M1)
    for (const id of [...state.selected]) if (!state.records.some((r) => r.id === id)) state.selected.delete(id);
    const all = el('input');
    if (selectable) {
      const th = el('th', 'sel');
      all.type = 'checkbox';
      all.setAttribute('aria-label', __('Alle Einträge markieren'));
      all.checked = state.records.length > 0 && state.records.every((r) => state.selected.has(r.id));
      all.addEventListener('change', () => {
        for (const r of state.records) {
          if (all.checked) state.selected.add(r.id);
          else state.selected.delete(r.id);
        }
        renderList();
      });
      th.append(all);
      hr.append(th);
    }
    for (const f of cols) {
      const th = el('th');
      const sorted = state.sort?.fieldId === f.id ? state.sort.dir : null;
      th.setAttribute('aria-sort', sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none');
      if (isNumeric(f)) th.classList.add('num');
      if (f.type === 'formula') {
        // Formeln werden beim Lesen berechnet – Sortieren/Filtern in SQL ist (noch) nicht möglich.
        const s = el('span', 'th-static', `ƒ ${f.label}`);
        s.title = __('Berechnet – nicht sortierbar');
        th.append(s);
      } else if (f.type === 'reference' && f.options?.multiple === true) {
        // n:m (ADR-0057): mehrere Einträge je Zelle – nicht sortierbar
        const s = el('span', 'th-static', f.label);
        s.title = __('Mehrere Verknüpfungen – nicht sortierbar');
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
    for (const c of related) hr.append(el('th', undefined, c.label));
    if (state.scope === 'trash') hr.append(el('th'));
    if (inline) hr.append(el('th', 'sel', ''));
    thead.append(hr);
    const tbody = el('tbody');
    for (const r of state.records) {
      const tr = el('tr');
      tr.tabIndex = 0;
      if (selectable) {
        const td = el('td', 'sel');
        const cb = el('input');
        cb.type = 'checkbox';
        cb.checked = state.selected.has(r.id);
        cb.setAttribute('aria-label', __('Eintrag markieren'));
        cb.dataset.role = 'select-record';
        cb.addEventListener('click', (e) => e.stopPropagation());
        cb.addEventListener('change', () => {
          if (cb.checked) state.selected.add(r.id);
          else state.selected.delete(r.id);
          all.checked = state.records.every((x) => state.selected.has(x.id));
          tr.classList.toggle('selected', cb.checked);
          updateCount();
        });
        td.addEventListener('click', (e) => e.stopPropagation());
        td.append(cb);
        tr.classList.toggle('selected', cb.checked);
        tr.append(td);
      }
      for (const f of cols) {
        const v = r.values[f.id] ?? null;
        const td = el('td', undefined, f.type === 'reference' ? refIds(v).map((id) => state.labels[f.id]?.[id] ?? '…').join(', ') : f.type === 'image' ? '' : fieldType(f.type).format(v, specOf(f), { locale: LOCALE }));
        if (f.type === 'url' && typeof v === 'string') td.replaceChildren(webLink(v));
        if (f.type === 'image') {
          // Vorschauen (höchstens 3) statt Dateinamen
          const refs = refsOf(v);
          td.classList.add('thumbs');
          for (const ref of refs.slice(0, 3)) td.append(thumb(files, ref, 'thumb small'));
          if (refs.length > 3) td.append(el('span', 'more', `+${refs.length - 3}`));
        }
        if (isNumeric(f)) td.classList.add('num');
        if (f.type === 'boolean' || ((f.type === 'formula' || f.type === 'rollup') && f.options?.resultType === 'boolean')) td.textContent = v === null ? '' : v ? '✓' : '—';
        if (inline && !inlineEditProblem(f, def)) makeEditable(td, r, f, cols);
        const fe = r.formulaErrors?.[f.id];
        if (fe) {
          td.textContent = fe.code;
          td.title = fe.message;
          td.classList.add('formula-error');
        }
        tr.append(td);
      }
      for (const c of related) {
        const id = r.values[c.source.id];
        const value = typeof id === 'string' ? state.labels[c.key]?.[id] ?? '' : '';
        const td = el('td', undefined, value);
        if (c.field.type === 'url' && value) td.replaceChildren(webLink(value));
        tr.append(td);
      }
      if (state.scope === 'trash') {
        const td = el('td', 'actions');
        td.append(
          button(__('Wiederherstellen'), 'ghost small', async () => {
            const res = await api.restore(state.appId, state.tableId, r.id, newOpId());
            if (res.ok) toast(__('Wiederhergestellt'), 'ok', undoAction(res.txId));
            else toast(res.error.message, 'bad');
            await refresh();
          }),
        );
        tr.append(td);
      } else if (inline) {
        const td = el('td', 'actions');
        const ob = button('↗', 'ghost small', () => openForm(r), __('Im Formular öffnen'));
        ob.dataset.role = 'row-open';
        td.append(ob);
        tr.append(td);
        tr.tabIndex = -1;
      } else {
        const open = () => openForm(r);
        tr.addEventListener('click', (e) => {
          if (!(e.target instanceof Element && e.target.closest('a'))) open();
        });
        tr.addEventListener('keydown', (e) => {
          if (e.target !== tr) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            open();
          }
        });
      }
      tbody.append(tr);
    }
    tbl.append(thead, tbody);
    listWrap.replaceChildren(...[tbl, inline ? newRowNode(t) : null, moreNode()].filter((x): x is HTMLElement => !!x));
  }

  /** Zelle bearbeitbar machen (ADR-0086): Klick, Enter oder F2 öffnet den Editor in der Zelle; Ja/Nein schaltet direkt um. */
  function makeEditable(td: HTMLTableCellElement, rec: RecordData, f: FieldDef, cols: FieldDef[]): void {
    td.classList.add('editable');
    td.tabIndex = 0;
    td.dataset.recordId = rec.id;
    td.dataset.fieldId = f.id;
    td.title = __('{field} bearbeiten', { field: f.label });
    const start = () => (f.type === 'boolean' ? void saveCell(rec, f, !(rec.values[f.id] === true), null) : editCell(td, rec, f, cols));
    td.addEventListener('click', () => {
      if (!td.classList.contains('editing')) start();
    });
    td.addEventListener('keydown', (e) => {
      if (e.target !== td) return;
      if (e.key === 'Enter' || e.key === 'F2' || (e.key === ' ' && f.type === 'boolean')) {
        e.preventDefault();
        start();
      }
    });
  }

  /** Nach dem Neuzeichnen die Zelle wieder fokussieren (und optional bearbeiten). */
  function focusCell(recordId: string, fieldId: string, edit: boolean): void {
    const td = listWrap.querySelector<HTMLTableCellElement>(`td.editable[data-record-id="${CSS.escape(recordId)}"][data-field-id="${CSS.escape(fieldId)}"]`);
    if (!td) return;
    td.focus();
    if (edit && td.dataset.fieldId) {
      const f = table().fields.find((x) => x.id === fieldId);
      if (f && f.type !== 'boolean') td.click();
    }
  }

  function editCell(td: HTMLTableCellElement, rec: RecordData, f: FieldDef, cols: FieldDef[]): void {
    const editor = createEditor(f, (rec.values[f.id] ?? null) as CanonicalValue | null);
    editor.root.classList.add('cell-editor');
    td.classList.add('editing');
    td.replaceChildren(editor.root);
    const input = editor.root.querySelector<HTMLElement>('input, select');
    input?.focus();
    if (input instanceof HTMLInputElement && input.type === 'text') input.select();
    let done = false;
    const editable = cols.map((c, i) => (inlineEditProblem(c, def) ? -1 : i)).filter((i) => i >= 0);
    const finish = async (move: 'down' | 'next' | 'prev' | null) => {
      if (done) return;
      const v = editor.read();
      if (!v.ok) return editor.setError(v.error.message);
      done = true;
      const row = state.records.findIndex((x) => x.id === rec.id);
      let target: { recordId: string; fieldId: string } | null = null;
      if (move === 'down' && state.records[row + 1]) target = { recordId: state.records[row + 1]!.id, fieldId: f.id };
      if (move === 'next' || move === 'prev') {
        const n = nextCell(state.records.length, editable, row, cols.indexOf(f), move === 'next' ? 1 : -1);
        if (n) target = { recordId: state.records[n.row]!.id, fieldId: cols[n.col]!.id };
      }
      const same = JSON.stringify(v.value ?? null) === JSON.stringify(rec.values[f.id] ?? null);
      if (!same && !(await saveCell(rec, f, v.value, editor))) {
        done = false;
        return;
      }
      if (same) renderList();
      if (target) focusCell(target.recordId, target.fieldId, true);
      else focusCell(rec.id, f.id, false);
    };
    editor.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        done = true;
        renderList();
        focusCell(rec.id, f.id, false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        void finish('down');
      } else if (e.key === 'Tab') {
        e.preventDefault();
        void finish(e.shiftKey ? 'prev' : 'next');
      }
    });
    editor.root.addEventListener('focusout', (e) => {
      if (!(e.relatedTarget instanceof Node && editor.root.contains(e.relatedTarget))) void finish(null);
    });
  }

  /** Speichert eine Zelle; bei Fehler bleibt der Editor offen. Gibt zurück, ob gespeichert wurde. */
  async function saveCell(rec: RecordData, f: FieldDef, value: unknown, editor: Editor | null): Promise<boolean> {
    const res = await api.updateCell(state.appId, state.tableId, rec.id, f.id, value, rec.version);
    if (!res.ok) {
      const msg = res.fieldIssues?.find((i) => i.fieldId === f.id)?.message ?? res.error.message;
      if (res.error.code === 'record.version_conflict') {
        toast(__('Der Eintrag wurde inzwischen geändert – bitte erneut versuchen'), 'bad');
        await refresh();
        return true;
      }
      if (editor) editor.setError(msg);
      else toast(msg, 'bad');
      return false;
    }
    const i = state.records.findIndex((x) => x.id === rec.id);
    if (i >= 0 && res.record) state.records[i] = res.record;
    renderList();
    toast(__('„{field}“ gespeichert', { field: f.label }), 'ok', undoAction(res.txId));
    return true;
  }

  /** Neue Zeile am Ende (ADR-0086): Titel eingeben, Enter legt an; braucht die Tabelle mehr, öffnet sich das Formular. */
  function newRowNode(t: TableDef): HTMLElement {
    const wrap = el('div', 'inline-new');
    const input = el('input');
    input.type = 'text';
    input.dataset.role = 'inline-new';
    input.placeholder = __('+ Neuer Eintrag – Titel eingeben, Enter');
    input.setAttribute('aria-label', __('Neuer Eintrag in {table}', { table: t.name }));
    input.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter' || !input.value.trim()) return;
      e.preventDefault();
      const title = input.value.trim();
      const r = await api.quickCreate(state.appId, t.id, title);
      if (!r.ok) {
        if (r.error.code === 'quick.needs_form') return void openForm(null, { [t.primaryFieldId]: title } as Record<string, CanonicalValue | null>);
        return void toast(r.error.message, 'bad');
      }
      toast(__('„{title}“ angelegt', { title }), 'ok', undoAction(r.value.txId));
      await refresh();
      listWrap.querySelector<HTMLInputElement>('[data-role="inline-new"]')?.focus();
    });
    wrap.append(input);
    return wrap;
  }

  function emptyNode(t: TableDef): HTMLElement {
    const empty = el('div', 'empty');
    const filtered = !!currentView()?.config?.filter;
    empty.append(el('p', undefined, state.scope === 'trash' ? __('Der Papierkorb ist leer.') : state.search ? __('Keine Treffer.') : filtered ? __('Keine Einträge in dieser Ansicht.') : __('Noch keine {table}.', { table: t.name })));
    if (state.scope === 'alive' && !state.search && !filtered) empty.append(button(__('Ersten Eintrag anlegen'), 'primary', () => openForm(null)));
    return empty;
  }

  /** Zieltabelle eines Verknüpfungsfelds (Ausgangsseite). */
  function targetOf(f: FieldDef): string | undefined {
    return (def.relations ?? []).find((r) => r.from.fieldId === f.id)?.to.tableId;
  }

  /** „Rückgängig“ über das Journal (app-service): dauerhaft, mit Konfliktprüfung. */
  /** Aktionen des Life-OS-Cockpits: Felder und Tabellen über ihre Schlüssel (die Vorlage vergibt beim Installieren neue IDs). */
  function lifeOsActions() {
    const tbl = (key: string) => def.tables.find((t) => t.key === key && !t.archived);
    const fld = (key: string, field: string) => tbl(key)?.fields.find((f) => f.key === field && !f.archived);
    const choice = (key: string, field: string, label: string) => ((fld(key, field)?.options?.choices ?? []) as { id: string; label: string }[]).find((c) => c.label === label)?.id ?? null;
    const today = todayIso();
    const goTo = async (key: string) => {
      const t = tbl(key);
      if (!t) return false;
      state.dashboardId = null;
      state.tableId = t.id;
      state.sort = null;
      state.scope = 'alive';
      selectDefaultView();
      renderViewBar();
      renderTabs();
      await refresh();
      return true;
    };
    const prefill = (key: string, values: Record<string, CanonicalValue | null>) => Object.fromEntries(Object.entries(values).flatMap(([k, v]) => { const f = fld(key, k); return f ? [[f.id, v]] : []; }));
    const LABEL = { tag: 'Täglich', woche: 'Wöchentlich', monat: 'Monatlich', quartal: 'Quartal', jahr: 'Jährlich' } as const;
    const TITLE = { tag: 'Tagesreview', woche: 'Wochenreview', monat: 'Monatsreview', quartal: 'Quartalsreview', jahr: 'Jahresreview' } as const;
    return {
      assess: (areaId: string) => void goTo('bewertungen').then((ok) => (ok ? openForm(null, prefill('bewertungen', { lebensbereich: areaId, datum: today })) : undefined)),
      openTable: (key: string) => void goTo(key),
      newReview: (cadence: keyof typeof LABEL) => void goTo('reviews').then((ok) => (ok ? openForm(null, prefill('reviews', { titel: `${TITLE[cadence]} ${new Date().toLocaleDateString(LOCALE)}`, rhythmus: choice('reviews', 'rhythmus', LABEL[cadence]), datum: today })) : undefined)),
      completeTask: async (taskId: string) => {
        const t = tbl('aufgaben');
        const done = fld('aufgaben', 'erledigt');
        if (!t || !done) return;
        const rec = await api.getRecord(state.appId, t.id, taskId);
        if (!rec) return;
        const r = await api.update(state.appId, t.id, taskId, { [done.id]: true } as FieldValues, rec.version, newOpId());
        if (r.ok) toast(__('Aufgabe erledigt'), 'ok', undoAction(r.txId));
        else toast(r.error.message, 'bad');
        await refresh();
      },
      checkHabit: async (habitId: string) => {
        const t = tbl('abhakliste');
        const d = fld('abhakliste', 'datum');
        const h = fld('abhakliste', 'gewohnheit');
        if (!t || !d || !h) return;
        const r = await api.create(state.appId, t.id, { [d.id]: today, [h.id]: habitId } as FieldValues, newOpId());
        if (r.ok) toast(__('Abgehakt'), 'ok', undoAction(r.txId));
        else toast(r.error.message, 'bad');
        await refresh();
      },
      setupDay: async () => {
        if (!(await confirmBox(__('Mein Tag einrichten?'), __('Die App bekommt die Tabelle „Tage“ und, falls sie noch fehlen, die Tabellen „Affirmationen“ und „Gezogene Karten“. Vorhandene Tabellen und Daten bleiben unverändert; vorher entsteht ein Schnappschuss.'), __('Einrichten')))) return;
        const r = await api.lifeOsSetupDay(state.appId);
        if (!r.ok) return void toast(r.error.message, 'bad');
        toast(__('Mein Tag eingerichtet'));
        await startApp(root, api, appId, _info, below, headerExtras, {}, navigate);
      },
      saveDay: async (input: DayInput) => {
        const r = await api.lifeOsSaveDay(state.appId, input, newOpId());
        if (r.ok) toast(__('Tag gespeichert'), 'ok', undoAction(r.value.txId));
        else toast(r.error.message, 'bad');
        return r.ok;
      },
      setDayFocus: async (day: string, refs: PlanRef[]) => {
        const r = await api.setPlanFocus(day, refs.map(({ appId: a, tableId, recordId }) => ({ appId: a, tableId, recordId })));
        if (!r.ok) toast(r.error.message, 'bad');
        await refresh();
      },
      addDayTask: async (day: string, title: string, refs: PlanRef[]) => {
        const t = tbl('aufgaben');
        if (!t) return false;
        const r = await api.create(state.appId, t.id, prefill('aufgaben', { titel: title, faellig_am: day, heute_wichtig: true }) as FieldValues, newOpId());
        if (!r.ok) return toast(r.error.message, 'bad'), false;
        const f = await api.setPlanFocus(day, [...refs.map(({ appId: a, tableId, recordId }) => ({ appId: a, tableId, recordId })), { appId: state.appId, tableId: t.id, recordId: r.record!.id }]);
        if (f.ok) toast(__('Aufgabe angelegt'), 'ok', undoAction(r.txId));
        else toast(f.error.message, 'bad');
        return true;
      },
      completeRef: async (ref: PlanRef) => {
        const r = await api.completeDue(ref.appId, ref.tableId, ref.recordId);
        if (r.ok) toast(__('Aufgabe erledigt'), 'ok', undoAction(r.value.txId));
        else toast(r.error.message, 'bad');
        await refresh();
      },
      refreshDay: () => refresh(),
      handoverDay: (input: DayHandoverInput, evening: boolean, before: DayEntry | null) => {
        const h = dayHandovers(def, input);
        if (h) openHandoverDialog(api, { appId: state.appId, def, presets: evening ? [h.review, h.plan] : [h.plan, h.review], onChanged: async () => {
          // Hat die Antwort den Tag geändert, gilt sie statt eines ungespeicherten Entwurfs
          const r = await api.lifeOs(state.appId);
          if (r.ok && r.value.day.state === 'ready' && r.value.day.entry && JSON.stringify(r.value.day.entry) !== JSON.stringify(before)) dropDayDrafts(listWrap);
          await refresh();
        } });
      },
      drawCard: async () => {
        const r = await api.lifeOsDrawCard(state.appId, newOpId());
        if (!r.ok) toast(r.error.message, 'bad');
        else if (r.value.txId) toast(__('Tageskarte gezogen'), 'ok', undoAction(r.value.txId));
        await refresh();
      },
      setupAffirmations: async () => {
        if (!(await confirmBox(__('Affirmationen einrichten?'), __('Die App bekommt zwei neue Tabellen: „Affirmationen“ und „Gezogene Karten“. Vorhandene Tabellen und Daten bleiben unverändert; vorher entsteht ein Schnappschuss.'), __('Einrichten')))) return;
        const r = await api.lifeOsSetupAffirmations(state.appId);
        if (!r.ok) return void toast(r.error.message, 'bad');
        toast(__('Affirmationen eingerichtet'));
        // Neue Tabellen: App mit der neuen Definition neu aufbauen
        await startApp(root, api, appId, _info, below, headerExtras, {}, navigate);
      },
      // [ANNAHME] Die Karten-Seite ist die eingebettete HTML-App mit „Affirmation“ im Namen (ADR-0103)
      openCards: (() => {
        const page = embedded.find((h) => /affirmation/i.test(`${h.embed?.label ?? ''} ${h.name}`));
        return page
          ? () => {
              state.dashboardId = HTML_TAB + page.id;
              renderTabs();
              void refresh();
            }
          : null;
      })(),
    };
  }

  function undoAction(txId: string) {
    return {
      label: __('Rückgängig'),
      run: async () => {
        const r = await api.undo(txId);
        toast(r.ok ? __('Rückgängig gemacht') : r.error.message, r.ok ? 'ok' : 'bad');
        await refresh();
      },
    };
  }

  async function openForm(record: RecordData | null, prefill: Record<string, CanonicalValue | null> = {}): Promise<void> {
    const t = table();
    // Ein Schlüssel je geöffnetem Formular: Doppelklick oder verlorene Antwort erzeugt keinen zweiten Datensatz.
    const opId = newOpId();
    const editors = new Map<string, Editor>();
    const form = el('form', 'form');
    form.noValidate = true;
    // Wiki (Stufe G1): Markdown-Felder mit Verweisen [[Titel]] auf das Hauptfeld derselben Tabelle
    const isWiki = t.fields.some((f) => f.type === 'long_text' && f.options?.format === 'markdown' && !f.archived);
    let dirty = false;
    form.addEventListener('input', () => (dirty = true));
    const wikiOpen = async (target: string, hit: WikiHit | null) => {
      if (dirty && !(await confirmBox(__('Ungespeicherte Änderungen verwerfen?'), __('Diese Seite wurde geändert. Beim Wechsel gehen die Änderungen verloren.'), __('Verwerfen')))) return;
      // Ziel in einer anderen Tabelle oder App (ADR-0094): dorthin wechseln
      if (hit?.tableId && (hit.tableId !== t.id || (hit.appId && hit.appId !== appId))) {
        document.dispatchEvent(new CustomEvent(OPEN_RECORD_EVENT, { detail: { appId: hit.appId ?? appId, tableId: hit.tableId, recordId: hit.id } }));
        return;
      }
      if (!hit) {
        const place = await api.wikiLinkPlace(appId, t.id, target);
        if (place.place) {
          if (await confirmBox(__('„{title}“ in „{place}“ anlegen?', { title: place.title, place: place.place }), __('Diesen Eintrag gibt es noch nicht.'), __('Anlegen'))) document.dispatchEvent(new CustomEvent(OPEN_RECORD_EVENT, { detail: { appId: place.appId, tableId: place.tableId, create: { title: place.title } } }));
          return;
        }
      }
      if (hit) {
        const rec = await api.getRecord(state.appId, t.id, hit.id);
        if (rec) return void (await openForm(rec));
        return void toast(__('Seite nicht mehr vorhanden (gelöscht oder im Papierkorb)'), 'bad');
      }
      if (await confirmBox(__('Seite „{title}“ anlegen?', { title: target }), __('Diese Seite gibt es noch nicht.'), __('Anlegen'))) await openForm(null, { [t.primaryFieldId]: target });
    };
    // Eingebettete Bilder (ADR-0070): Dateien aus den Bild- und Dateifeldern des Eintrags – aktuelle Eingabe, sonst gespeicherter Wert
    const fileFields = t.fields.filter((f) => !f.archived && (f.type === 'file' || f.type === 'image'));
    const embeds = fileFields.length
      ? () => ({
          files,
          refs: fileFields.flatMap((f) => {
            const r = editors.get(f.id)?.read();
            return refsOf(r?.ok ? r.value : (record?.values[f.id] ?? prefill[f.id] ?? null));
          }),
        })
      : undefined;
    const wikiExtras = { wiki: { resolve: (titles: string[]) => api.wikiResolve(state.appId, t.id, titles), open: (target: string, hit: { id: string; label: string } | null) => void wikiOpen(target, hit) }, ...(embeds ? { embeds } : {}) };
    const h = el("h2", undefined, `${t.name} · ${record ? __('Eintrag bearbeiten') : __('Neuer Eintrag')}`);
    const body = el('div', 'form-body');
    // Seite als Markdown-Dokument (ADR-0063): Titel, Eigenschaften und Inhalt in einem Text. Standard für seitenartige Tabellen
    // (höchstens DOC_DEFAULT_PROPS Eigenschaften, z. B. Wiki); sonst per Knopf. Die Wahl wird je Tabelle im Browser gemerkt.
    const docLayout = documentLayout(t, (f) => isEditable(f, def));
    const docPref = JSON.stringify(['cuong.document', appId, t.id]);
    let docMode = false;
    if (docLayout) {
      let pref: string | null = null;
      try { pref = localStorage.getItem(docPref); } catch { /* ohne Speicher: Standard */ }
      docMode = pref ? pref === 'document' : docLayout.props.length <= DOC_DEFAULT_PROPS;
    }
    const docFields = new Set(docLayout && docMode ? [docLayout.title.id, docLayout.body.id, ...docLayout.props.map((f) => f.id)] : []);
    let doc: ReturnType<typeof documentEditor> | null = null;
    if (docLayout && docMode) {
      const r = await api.getDocument(state.appId, t.id, record?.id, record ? undefined : (prefill as FieldValues));
      if (!r.ok) return void toast(r.error.message, 'bad');
      doc = documentEditor(r.value.text, wikiExtras.wiki, record ? 'view' : 'edit', embeds);
      body.append(doc.root);
    }
    /** Abschnitt mit eigener Spaltenzahl (auf schmalen Bildschirmen immer einspaltig). */
    const section = (title: string | undefined, columns: number): HTMLElement => {
      const fs = el('fieldset', 'form-section');
      if (title) fs.append(el('legend', undefined, title));
      const g = el('div', 'form-grid');
      g.style.setProperty('--cols', String(columns));
      fs.append(g);
      body.append(fs);
      return g;
    };
    const readOnlyBox = async (f: FieldDef, help?: string): Promise<HTMLElement> => {
      const box = el('div', `field computed`);
      box.append(el('span', 'field-label', `${f.type === 'formula' ? 'ƒ ' : f.type === 'rollup' ? 'Σ ' : ''}${f.label}`));
      const fe = record?.formulaErrors?.[f.id];
      let text = '—';
      const v = record?.values[f.id] ?? prefill[f.id] ?? null;
      if (fe) text = `${fe.code} – ${fe.message}`;
      else if (f.type === 'reference' && refIds(v).length) {
        const target = targetOf(f);
        const labels = target ? await api.lookupLabels(state.appId, target, refIds(v)) : {};
        text = refIds(v).map((id) => labels[id] || '…').join(', ');
      } else if (v !== null) text = cellText(f, { ...(record ?? { id: '', version: 0, createdAt: '', updatedAt: '', deletedAt: null, hlc: '', values: {} }), values: { [f.id]: v } } as RecordData) || '—';
      else if ((f.type === 'formula' || f.type === 'rollup') && !record) text = __('wird beim Speichern berechnet');
      const out = el('p', `computed-value${fe ? ' formula-error' : ''}`, text);
      out.dataset.fieldId = f.id;
      box.append(out);
      if (help) box.append(el('p', 'field-help', help));
      return box;
    };
    const addField = async (g: HTMLElement, f: FieldDef, item: { span?: number; readOnly?: boolean; help?: string } = {}) => {
      if (docFields.has(f.id)) return;
      let node: HTMLElement;
      if (f.type === 'formula' || f.type === 'rollup' || item.readOnly || !isEditable(f, def)) {
        if ((f.type === 'formula' || f.type === 'rollup') && !record) return; // Formeln und Zusammenfassungen erst nach dem Anlegen
        node = await readOnlyBox(f, item.help);
      } else {
        // Neuer Eintrag: Vorbelegung, sonst Standardwert der Definition (sonst schickte z. B. ein leeres Kontrollkästchen „Nein“)
        const fallback = () => {
          if (f.default === undefined) return null;
          const r = fieldType(f.type).fromJson(f.default, specOf(f));
          return r.ok ? r.value : null;
        };
        const value = record ? (record.values[f.id] ?? null) : f.id in prefill ? ((prefill[f.id] as CanonicalValue | null) ?? null) : fallback();
        let extras = {};
        if (f.type === 'long_text' && f.options?.format === 'markdown') extras = wikiExtras;
        if (f.type === 'reference') {
          const target = targetOf(f);
          const options = target ? await api.recordOptions(state.appId, target) : [];
          const currentLabel = target && typeof value === 'string' ? (await api.lookupLabels(state.appId, target, [value]))[value] : undefined;
          const currentLabels = target && Array.isArray(value) && value.length ? await api.lookupLabels(state.appId, target, value as string[]) : undefined;
          extras = { options, ...(target ? { searchOptions: (query: string) => api.recordOptions(state.appId, target, query, true) } : {}), ...(currentLabel ? { currentLabel } : {}), ...(currentLabels ? { currentLabels } : {}) };
        }
        if (f.type === 'file' || f.type === 'image') {
          extras = {
            files,
            // Versionen nur für bestehende Einträge (Stufe F2)
            ...(record
              ? {
                  versions: (current: readonly string[], apply: (refs: string[]) => void) =>
                    void api.fileHistory(state.appId, t.id, record.id, f.id).then((h) => openVersions(api, files, f.label, h, current, apply)),
                }
              : {}),
          };
        }
        const ed = createEditor(f, value, extras);
        editors.set(f.id, ed);
        node = ed.root;
        if (item.help) node.append(el('p', 'field-help', item.help));
      }
      if (item.span && item.span > 1) node.style.gridColumn = `span ${item.span}`;
      g.append(node);
    };
    const layout = def.forms?.find((x) => x.tableId === t.id);
    const placed = new Set<string>();
    const byId = new Map(t.fields.map((f) => [f.id, f] as const));
    // Bedingte Sichtbarkeit (visibleIf an Abschnitt oder Feld): mit den aktuellen Eingaben ausgewertet, bei jeder Änderung neu
    const conditional: { node: HTMLElement; filter: Filter }[] = [];
    if (layout) {
      for (const sec of layout.layout.sections) {
        const items = sec.items.filter((i) => {
          const f = byId.get(i.fieldId);
          return f && !f.archived && (fieldType(f.type).supported || f.type === 'formula') && !isInverse(f, def);
        });
        if (!items.length) continue;
        const g = section(sec.title, sec.columns ?? 1);
        if (sec.visibleIf) conditional.push({ node: g.parentElement!, filter: sec.visibleIf });
        for (const i of items) {
          placed.add(i.fieldId);
          const before = g.childElementCount;
          await addField(g, byId.get(i.fieldId)!, i);
          if (i.visibleIf && g.childElementCount > before) conditional.push({ node: g.lastElementChild as HTMLElement, filter: i.visibleIf });
        }
      }
    }
    // Ohne Formular: alle Felder; mit Formular: fehlende Pflichtfelder (sonst wäre Anlegen unmöglich) und Formeln
    const currentValue = (id: string): CanonicalValue | null => {
      const ed = editors.get(id);
      if (ed) {
        const r = ed.read();
        return r.ok ? r.value : null;
      }
      return record?.values[id] ?? (prefill[id] as CanonicalValue | null | undefined) ?? null;
    };
    const visibleBy = (filter: Filter): boolean => {
      try {
        return evaluateFilter(filter, { valueOf: currentValue, specOf: (id) => (byId.get(id) ? specOf(byId.get(id)!) : undefined), today: todayIso() });
      } catch {
        return true; // Bedingung nicht auswertbar (z. B. Feld archiviert) – lieber zeigen als verstecken
      }
    };
    const applyVisibility = () => {
      for (const c of conditional) {
        c.node.hidden = !visibleBy(c.filter);
      }
    };
    if (conditional.length) {
      applyVisibility();
      form.addEventListener('input', applyVisibility);
      form.addEventListener('change', applyVisibility);
    }
    const restEditable = t.fields.filter((f) => !placed.has(f.id) && isEditable(f, def) && (!layout || f.required));
    if (restEditable.length) {
      const g = section(layout ? __('Weitere Felder') : undefined, 2);
      for (const f of restEditable) await addField(g, f);
    }
    const restFormula = record ? t.fields.filter((f) => !placed.has(f.id) && (f.type === 'formula' || f.type === 'rollup') && !f.archived) : [];
    if (restFormula.length) {
      const g = section(__('Berechnet'), 2);
      for (const f of restFormula) await addField(g, f);
    }
    if (doc) for (const fs of [...body.querySelectorAll(':scope > fieldset.form-section')]) if (!fs.querySelector('.form-grid')?.childElementCount) fs.remove();
    const grid = el('div', 'form-grid');
    body.append(grid);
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
      if (!record.deletedAt) body.append(referencePanel(api, { appId, tableId: t.id, recordId: record.id }, async target => {
        if (!dirty || await confirmBox(__('Ungespeicherte Änderungen verwerfen?'), __('Beim Öffnen des Verweises wird dieses Formular geschlossen.'), __('Verwerfen'))) navigate(target);
      }));
      // Rückverweise aus Markdown-Feldern aller Apps (ADR-0094); ohne eigene Markdown-Felder nur, wenn es welche gibt
      {
        const box = el('div', 'field related wiki-backlinks');
        box.dataset.role = 'backlinks';
        box.append(el('span', 'field-label', __('Rückverweise')));
        const list = el('p', 'related-list', '…');
        box.append(list);
        if (isWiki) grid.append(box);
        void api.wikiBacklinks(state.appId, t.id, record.id).then((bl) => {
          if (!bl.length) return void (list.textContent = __('Keine Seite verweist hierher.'));
          list.replaceChildren(...bl.flatMap((b, i) => [...(i ? [document.createTextNode(', ')] : []), button(b.place ? `${b.label || __('(ohne Titel)')} (${b.place})` : b.label || __('(ohne Titel)'), 'link-button', () => wikiOpen(b.label, b))]));
          if (!box.isConnected) grid.append(box);
        });
      }
      // Literatur (ADR-0073): wie zitieren und wo die Quelle schon zitiert wird
      if (sourcesTable && t.id === sourcesTable.id) {
        const keyField = t.fields.find((f) => f.key === 'zitierschluessel' && !f.archived);
        const key = keyField ? String(record.values[keyField.id] ?? '').trim() : '';
        grid.append(citeUsagesBox(api, appId, record.id, key));
      }
      // ICM-Workflow (ADR-0075): Stage-Contracts dieses Workflows als CONTEXT.md-Dateien
      if (def['x-cuong-icm'] === 1 && t.key === 'workflows') {
        const box = el('div', 'field related');
        box.dataset.role = 'icm-box';
        box.append(el('span', 'field-label', __('Stage-Contracts')));
        const open = button(__('Stage-Contracts …'), 'ghost', () => openIcmDialog(api, appId, record.id), __('CONTEXT.md des Workflows und je Stage als Dateien für einen Agenten'));
        open.dataset.role = 'icm-open';
        box.append(el('p', 'meta', __('Für Agenten wie Claude Code: Workflow und Stages als Ordner mit CONTEXT.md-Dateien.')), open);
        grid.append(box);
      }
    }
    const meta = el('p', 'meta');
    if (record) meta.textContent = __('Angelegt {created} · geändert {updated} · Version {v}', { created: new Date(record.createdAt).toLocaleString(LOCALE), updated: new Date(record.updatedAt).toLocaleString(LOCALE), v: record.version });
    const formError = el('div', 'form-error');
    formError.setAttribute('role', 'alert');
    const actions = el('div', 'form-actions');
    const save = el('button', 'primary', __('Speichern'));
    save.type = 'submit';
    const cancel = button(__('Abbrechen'), 'ghost', () => dialog.close());
    if (record) {
      const hist = button(__('Verlauf …'), 'ghost', () => openRecordHistory(api, state.appId, t.id, record.id));
      hist.dataset.role = 'record-history';
      const mind = button(__('Im Graph'), 'ghost', () => document.dispatchEvent(new CustomEvent<MindFocus>(MIND_EVENT, { detail: { appId: state.appId, tableId: t.id, recordId: record.id } })));
      mind.dataset.role = 'record-mind';
      const mdBtn = button(__('Als Markdown'), 'ghost', () => exportRecordMarkdown(api, state.appId, t.id, record.id));
      mdBtn.dataset.role = 'record-markdown';
      actions.append(
        hist,
        mind,
        mdBtn,
        button(__('In den Papierkorb'), 'danger', async () => {
          const res = await api.remove(state.appId, state.tableId, record.id, opId);
          if (!res.ok) return void (formError.textContent = res.error.message);
          dialog.close();
          toast(__('In den Papierkorb verschoben'), 'ok', undoAction(res.txId));
          await refresh();
        }),
      );
    }
    if (docLayout) {
      const sw = button(docMode ? __('Als Felder bearbeiten') : __('Als Dokument bearbeiten'), 'ghost', async () => {
        if (dirty && !(await confirmBox(__('Ungespeicherte Änderungen verwerfen?'), __('Beim Umschalten gehen die Änderungen verloren.'), __('Verwerfen')))) return;
        try { localStorage.setItem(docPref, docMode ? 'fields' : 'document'); } catch { /* ohne Speicher bleibt es beim Standard */ }
        await openForm(record, prefill);
      }, docMode ? __('Titel, Eigenschaften und Inhalt in einzelnen Feldern bearbeiten') : __('Ganze Seite als einen Markdown-Text bearbeiten'));
      sw.dataset.role = 'document-mode';
      actions.append(sw);
    }
    // Obsidian (ADR-0067): Notiz direkt in der Obsidian-App öffnen – bei Seiten oder wenn ein Vault eingetragen ist
    if (record && noteLayout(t) && (docLayout || loadObsidian(appId, t.id)?.vault)) {
      const ob = button(__('In Obsidian öffnen'), 'ghost', () => openInObsidian(api, appId, def, t, record));
      ob.dataset.role = 'open-obsidian';
      actions.append(ob);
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
      if (bad) return void (formError.textContent = __('Bitte markierte Felder prüfen.'));
      // Vorbelegung ohne eigenes Eingabefeld (z. B. Kanban-Spalte, die im Formular ausgeblendet ist)
      if (!record) for (const [k, v] of Object.entries(prefill)) if (!(k in values) && v !== null && !docFields.has(k)) values[k] = v;
      save.disabled = true;
      doc?.setError(null);
      const res = doc
        ? await api.saveDocument(state.appId, state.tableId, { ...(record ? { recordId: record.id, expectedVersion: record.version } : {}), text: doc.read(), extra: values as FieldValues, clientOpId: opId })
        : record
          ? await api.update(state.appId, state.tableId, record.id, values as FieldValues, record.version, opId)
          : await api.create(state.appId, state.tableId, values as FieldValues, opId);
      save.disabled = false;
      const ignored = res.ok && doc ? ((res as { ignored?: string[] }).ignored ?? []) : [];
      if (!res.ok && doc) {
        const issues = (res.fieldIssues ?? []).map((i) => `${t.fields.find((f) => f.id === i.fieldId)?.label ?? i.fieldId}: ${i.message}`);
        doc.setError(issues.length ? issues.join(' · ') : res.error.code === 'record.version_conflict' ? null : res.error.message);
      }
      if (!res.ok) {
        for (const i of res.fieldIssues ?? []) editors.get(i.fieldId)?.setError(i.message);
        const fid = (res.error.details as { fieldId?: string } | undefined)?.fieldId;
        if (fid) editors.get(fid)?.setError(res.error.message);
        formError.textContent = res.error.code === 'record.version_conflict' ? __('Der Eintrag wurde inzwischen geändert. Bitte schließen und neu öffnen.') : res.error.message;
        return;
      }
      dialog.close();
      if (!res.txId) toast(__('Keine Änderung'));
      else if (ignored.length) toast(__('Gespeichert – ohne passendes Feld übergangen: {list}', { list: ignored.map((k) => `„${k}“`).join(', ') }), 'ok', undoAction(res.txId));
      else toast(record ? __('Gespeichert') : __('Angelegt'), 'ok', undoAction(res.txId));
      await refresh();
      // Wiki: Seite umbenannt → Verweise anderer Seiten mitändern (eigene Commands, je Seite rückgängig machbar)
      const oldT = record?.values[t.primaryFieldId];
      const newT = res.record?.values[t.primaryFieldId];
      // Auch Verweise aus anderen Tabellen und Apps (ADR-0094) – daher für jede Tabelle, nicht nur Wiki-Tabellen
      if (typeof oldT === 'string' && typeof newT === 'string' && oldT !== newT) {
        const n = await api.wikiReferrerCount(state.appId, t.id, oldT);
        if (n && (await confirmBox(__('Verweise mitändern?'), (n === 1 ? __('1 Seite verweist noch auf „{old}“. Auf „{new}“ ändern?', { old: oldT, new: newT }) : __('{n} Seiten verweisen noch auf „{old}“. Auf „{new}“ ändern?', { n, old: oldT, new: newT })), __('Verweise ändern')))) {
          const r = await api.wikiRelink(state.appId, t.id, oldT, newT);
          toast((r.updated === 1 ? __('1 Seite angepasst') : __('{n} Seiten angepasst', { n: r.updated })) + (r.conflicts ? __(', {n} wegen gleichzeitiger Änderung nicht', { n: r.conflicts }) : ''), r.conflicts ? 'bad' : 'ok');
          await refresh();
        }
      }
    });
    // Favorit (ADR-0085): nur für gespeicherte Einträge
    const formHead = el('div', 'form-head');
    formHead.append(h);
    if (record) {
      const fav = favoriteButton(api, favKeys, () => String(record.values[t.primaryFieldId] ?? '') || t.name);
      fav.set({ kind: 'record', appId: state.appId, tableId: t.id, recordId: record.id });
      formHead.append(fav.root);
    }
    form.append(formHead, body, meta, formError, actions);
    dialog.replaceChildren(form);
    dialog.showModal();
    (body.querySelector('input, select, textarea') as HTMLElement | null)?.focus();
  }

  renderTabs();
  renderViewBar();
  await refresh();
  if (initial.recordId && initial.tableId) {
    const rec = await api.getRecord(state.appId, initial.tableId, initial.recordId);
    if (rec) await openForm(rec);
    else toast(__('Eintrag nicht mehr vorhanden (gelöscht oder im Papierkorb)'), 'bad');
  } else if (initial.create && initial.tableId && state.tableId === initial.tableId) {
    // Befehlsmenü (ADR-0084): „Neu in …“ – Formular öffnen, Titel aus dem Menü vorbelegt
    const t = def.tables.find((x) => x.id === initial.tableId)!;
    const title = initial.create.title?.trim();
    await openForm(null, title && ['text', 'email', 'phone', 'url'].includes(t.fields.find((f) => f.id === t.primaryFieldId)?.type ?? '') ? { [t.primaryFieldId]: title } : {});
  }
}

const VIEW_ICONS: Record<string, IconName> = { table: 'table', gallery: 'gallery', kanban: 'kanban', calendar: 'calendar', timeline: 'gantt', graph: 'mind' };

/** IDs eines Verknüpfungswerts: eine (n:1) oder mehrere (n:m, ADR-0057). */
function refIds(v: unknown): string[] {
  return typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}
