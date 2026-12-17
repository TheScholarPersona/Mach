/**
 * Stufe 2: semantische Validierung (docs/architecture/04-app-definitionsschema.md §5).
 * Setzt eine strukturell gültige Definition voraus (Stufe 1).
 */
import { KEY_PATTERN } from '@forge/foundation';
import { fieldOperators, fieldType, type FieldSpec, type FieldType } from '@forge/field-types';
import type { DefinitionIssue, Severity } from './issues.ts';
import { filterProblems, widgetProblems } from './dashboards.ts';
import { AUTOMATION_LIMITS, automationProblems } from './automations.ts';
import { isRelativeDate, RELATIVE_DATE_OPS } from './relative-dates.ts';
import { rollupProblems } from './rollups.ts';
import type { AppDefinition, FieldDef, Filter, FormulaNode, RelationDef, TableDef } from './types.ts';

/** Grenzen gegen fehlerhafte oder böswillige Definitionen (Sicherheitskonzept T4). */
export const LIMITS = { tables: 500, fieldsPerTable: 500, views: 2000, forms: 2000, dashboards: 200, filterDepth: 16, filterNodes: 500 } as const;

const NUMERIC: ReadonlySet<FieldType> = new Set(['integer', 'decimal', 'currency', 'percent']);
const TEXTUAL: ReadonlySet<FieldType> = new Set(['text', 'long_text', 'email', 'phone', 'url']);
/** Ansichtstypen, die die Runtime darstellt (Stufe C, siehe @forge/view-model). */
const RUNTIME_VIEWS: ReadonlySet<string> = new Set(['table', 'list', 'cards', 'gallery', 'kanban', 'calendar', 'timeline', 'gantt', 'graph']);
/** Felder ohne eigenen schreibbaren Wert. */
const COMPUTED: ReadonlySet<FieldType> = new Set(['formula', 'rollup', 'autonumber', 'created_at', 'updated_at']);
const UNINDEXABLE: ReadonlySet<FieldType> = new Set(['formula', 'rollup', 'multi_select', 'long_text', 'file', 'image', 'address', 'geo']);
const PRIMARY_OK: ReadonlySet<FieldType> = new Set(['text', 'integer', 'decimal', 'currency', 'date', 'datetime', 'email', 'phone', 'url', 'autonumber', 'formula', 'single_select']);

class Collector {
  readonly issues: DefinitionIssue[] = [];
  add(severity: Severity, code: string, path: string, message: string): void {
    this.issues.push({ code, severity, path, message });
  }
  error(code: string, path: string, message: string): void {
    this.add('error', code, path, message);
  }
  warn(code: string, path: string, message: string): void {
    this.add('warning', code, path, message);
  }
}

const spec = (f: FieldDef): FieldSpec => ({ type: f.type, options: f.options as FieldSpec['options'], validation: f.validation });

export function validateSemantics(def: AppDefinition): DefinitionIssue[] {
  const c = new Collector();
  const tables = def.tables;
  const relations = def.relations ?? [];
  const views = def.views ?? [];
  const forms = def.forms ?? [];
  const dashboards = def.dashboards ?? [];
  const automations = def.automations ?? [];

  // ---------- Grenzen ----------
  if (tables.length > LIMITS.tables) c.error('limit.tables', '/tables', `Höchstens ${LIMITS.tables} Tabellen`);
  if (views.length > LIMITS.views) c.error('limit.views', '/views', `Höchstens ${LIMITS.views} Ansichten`);
  if (forms.length > LIMITS.forms) c.error('limit.forms', '/forms', `Höchstens ${LIMITS.forms} Formulare`);

  // ---------- IDs global eindeutig ----------
  const ids = new Map<string, string>();
  const claim = (id: string, path: string) => {
    const prev = ids.get(id);
    if (prev) c.error('id.duplicate', path, `ID ${id} ist bereits vergeben (${prev})`);
    else ids.set(id, path);
  };
  claim(def.app.id, '/app/id');
  tables.forEach((t, ti) => {
    claim(t.id, `/tables/${ti}/id`);
    t.fields.forEach((f, fi) => {
      claim(f.id, `/tables/${ti}/fields/${fi}/id`);
      f.options?.choices?.forEach((ch, ci) => claim(ch.id, `/tables/${ti}/fields/${fi}/options/choices/${ci}/id`));
    });
    t.indexes?.forEach((ix, ii) => claim(ix.id, `/tables/${ti}/indexes/${ii}/id`));
  });
  relations.forEach((r, i) => claim(r.id, `/relations/${i}/id`));
  views.forEach((v, i) => claim(v.id, `/views/${i}/id`));
  forms.forEach((f, i) => {
    claim(f.id, `/forms/${i}/id`);
    f.layout.sections.forEach((s, si) => claim(s.id, `/forms/${i}/layout/sections/${si}/id`));
  });
  def.navigation?.items.forEach((n, i) => claim(n.id, `/navigation/items/${i}/id`));
  dashboards.forEach((d, i) => {
    claim(d.id, `/dashboards/${i}/id`);
    d.widgets.forEach((w, wi) => claim(w.id, `/dashboards/${i}/widgets/${wi}/id`));
    d.filters?.forEach((f, fi) => claim(f.id, `/dashboards/${i}/filters/${fi}/id`));
  });
  automations.forEach((a, i) => claim(a.id, `/automations/${i}/id`));
  (def.handovers ?? []).forEach((h, i) => claim(h.id, `/handovers/${i}/id`));

  // ---------- Nachschlagetabellen ----------
  const tableById = new Map(tables.map((t) => [t.id, t] as const));
  const fieldIndex = new Map<string, { table: TableDef; field: FieldDef; path: string }>();
  tables.forEach((t, ti) => t.fields.forEach((f, fi) => fieldIndex.set(f.id, { table: t, field: f, path: `/tables/${ti}/fields/${fi}` })));
  const relationById = new Map(relations.map((r) => [r.id, r] as const));

  const fieldOf = (table: TableDef, fieldId: string | undefined, path: string, what: string): FieldDef | undefined => {
    if (fieldId === undefined) return undefined;
    const hit = fieldIndex.get(fieldId);
    if (!hit) {
      c.error('ref.field_missing', path, `${what}: Feld ${fieldId} existiert nicht`);
      return undefined;
    }
    if (hit.table.id !== table.id) {
      c.error('ref.field_wrong_table', path, `${what}: Feld ${fieldId} gehört nicht zur Tabelle „${table.name}“`);
      return undefined;
    }
    if (hit.field.archived) c.warn('ref.field_archived', path, `${what}: Feld „${hit.field.label}“ ist archiviert`);
    return hit.field;
  };
  const tableOf = (tableId: string, path: string, what: string): TableDef | undefined => {
    const t = tableById.get(tableId);
    if (!t) c.error('ref.table_missing', path, `${what}: Tabelle ${tableId} existiert nicht`);
    return t;
  };

  // ---------- Tabellen und Felder ----------
  const tableKeys = new Set<string>();
  tables.forEach((t, ti) => {
    const tp = `/tables/${ti}`;
    if (tableKeys.has(t.key)) c.error('key.duplicate', `${tp}/key`, `Tabellen-Key „${t.key}“ ist doppelt`);
    tableKeys.add(t.key);
    if (t.fields.length > LIMITS.fieldsPerTable) c.error('limit.fields', `${tp}/fields`, `Höchstens ${LIMITS.fieldsPerTable} Felder je Tabelle`);

    const primary = fieldOf(t, t.primaryFieldId, `${tp}/primaryFieldId`, 'Primärfeld');
    if (primary) {
      if (primary.archived) c.error('table.primary_archived', `${tp}/primaryFieldId`, 'Das Primärfeld darf nicht archiviert sein');
      if (!PRIMARY_OK.has(primary.type)) c.error('table.primary_type', `${tp}/primaryFieldId`, `Feldtyp ${primary.type} eignet sich nicht als Primärfeld`);
    }

    const fieldKeys = new Set<string>();
    t.fields.forEach((f, fi) => {
      const fp = `${tp}/fields/${fi}`;
      if (!KEY_PATTERN.test(f.key)) c.error('key.invalid', `${fp}/key`, 'Ungültiger Key');
      if (fieldKeys.has(f.key)) c.error('key.duplicate', `${fp}/key`, `Feld-Key „${f.key}“ ist in dieser Tabelle doppelt`);
      fieldKeys.add(f.key);
      validateField(c, def, t, f, fp, relationById);
    });

    t.indexes?.forEach((ix, ii) => {
      const ip = `${tp}/indexes/${ii}`;
      if (new Set(ix.fieldIds).size !== ix.fieldIds.length) c.error('index.duplicate_field', ip, 'Feld mehrfach im Index');
      ix.fieldIds.forEach((fid, k) => {
        const f = fieldOf(t, fid, `${ip}/fieldIds/${k}`, 'Index');
        if (f && UNINDEXABLE.has(f.type)) c.error('index.type', `${ip}/fieldIds/${k}`, `Feldtyp ${f.type} kann nicht indiziert werden`);
      });
    });
  });

  // ---------- Beziehungen ----------
  const sidesByField = new Map<string, string>();
  relations.forEach((r, ri) => {
    const rp = `/relations/${ri}`;
    const fromTable = tableOf(r.from.tableId, `${rp}/from/tableId`, 'Beziehung');
    if (fromTable) {
      const f = fieldOf(fromTable, r.from.fieldId, `${rp}/from/fieldId`, 'Beziehung');
      if (f) {
        if (f.type !== 'reference' || f.options?.relationId !== r.id) c.error('relation.from_field', `${rp}/from/fieldId`, 'Feld muss vom Typ „reference“ sein und auf diese Beziehung verweisen');
        if (r.onDelete === 'set_null' && f.required) c.error('relation.set_null_required', `${rp}/onDelete`, '„set_null“ ist bei einem Pflichtfeld nicht möglich');
        // n:m (ADR-0057): das Ausgangsfeld nimmt eine Liste von Einträgen auf – genau dann `options.multiple: true`
        const multi = f.options?.multiple === true;
        if (multi !== (r.kind === 'many_to_many')) c.error('relation.multiple', `${rp}/from/fieldId`, r.kind === 'many_to_many' ? `„${f.label}“: n:m-Verknüpfungen brauchen options.multiple = true` : `„${f.label}“: options.multiple gibt es nur bei n:m-Verknüpfungen`);
        if (multi && f.unique) c.error('relation.multiple_unique', `${rp}/from/fieldId`, `„${f.label}“: eine n:m-Verknüpfung kann nicht eindeutig sein`);
        sidesByField.set(f.id, r.id);
      }
    }
    const external = r.to.appId !== undefined && r.to.appId !== def.app.id;
    if (external) {
      c.warn('relation.external', `${rp}/to/appId`, 'Ziel in einer anderen App – wird beim Veröffentlichen im Workspace geprüft');
      if (r.to.inverseFieldId) c.error('relation.external_inverse', `${rp}/to/inverseFieldId`, 'Rückwärtsfelder sind nur innerhalb derselben App möglich');
      return;
    }
    const toTable = tableOf(r.to.tableId, `${rp}/to/tableId`, 'Beziehung');
    if (toTable && r.to.inverseFieldId) {
      const inv = fieldOf(toTable, r.to.inverseFieldId, `${rp}/to/inverseFieldId`, 'Rückwärtsfeld');
      if (inv) {
        if (inv.type !== 'reference' || inv.options?.relationId !== r.id) c.error('relation.inverse_field', `${rp}/to/inverseFieldId`, 'Rückwärtsfeld muss vom Typ „reference“ sein und auf diese Beziehung verweisen');
        if (inv.required || inv.unique || inv.default !== undefined) c.error('relation.inverse_writable', `${rp}/to/inverseFieldId`, 'Rückwärtsfelder werden abgefragt, nicht gespeichert: keine Pflicht-, Eindeutigkeits- oder Standardangaben');
        if (sidesByField.has(inv.id)) c.error('relation.field_reused', `${rp}/to/inverseFieldId`, 'Feld wird bereits von einer anderen Beziehungsseite verwendet');
        if (inv.options?.multiple !== undefined) c.error('relation.multiple', `${rp}/to/inverseFieldId`, 'Rückwärtsfelder haben kein options.multiple');
        sidesByField.set(inv.id, r.id);
      }
    }
  });
  for (const { field, path } of fieldIndex.values()) {
    if (field.type === 'reference' && !sidesByField.has(field.id) && field.options?.relationId && relationById.has(field.options.relationId)) {
      c.error('relation.field_unbound', path, 'Referenzfeld ist weder Ausgangs- noch Rückwärtsseite seiner Beziehung');
    }
  }

  // ---------- Ansichten ----------
  views.forEach((v, vi) => {
    const vp = `/views/${vi}`;
    const t = tableOf(v.tableId, `${vp}/tableId`, 'Ansicht');
    if (!t) return;
    const cfg = v.config ?? {};
    const seen = new Set<string>();
    cfg.columns?.forEach((col, i) => {
      if (seen.has(col.fieldId)) c.error('view.duplicate_column', `${vp}/config/columns/${i}`, 'Spalte doppelt');
      seen.add(col.fieldId);
      fieldOf(t, col.fieldId, `${vp}/config/columns/${i}/fieldId`, 'Spalte');
    });
    cfg.sort?.forEach((s, i) => fieldOf(t, s.fieldId, `${vp}/config/sort/${i}/fieldId`, 'Sortierung'));
    cfg.groupBy?.forEach((g, i) => fieldOf(t, g, `${vp}/config/groupBy/${i}`, 'Gruppierung'));
    if (cfg.filter) validateFilter(c, cfg.filter, t, `${vp}/config/filter`, fieldOf);

    const typed = (fid: string | undefined, path: string, allowed: FieldType[], what: string) => {
      const f = fieldOf(t, fid, path, what);
      if (f && !allowed.includes(f.type)) c.error('view.field_type', path, `${what}: Feldtyp ${f.type} nicht geeignet (erlaubt: ${allowed.join(', ')})`);
    };
    if (v.type === 'kanban') {
      if (!cfg.groupFieldId) c.error('view.kanban_group', `${vp}/config`, 'Kanban benötigt ein Spaltenfeld (groupFieldId)');
      typed(cfg.groupFieldId, `${vp}/config/groupFieldId`, ['single_select'], 'Kanban-Spalten');
    }
    if (['calendar', 'timeline', 'gantt'].includes(v.type)) {
      if (!cfg.dateFieldId) c.error('view.date_field', `${vp}/config`, `${v.type} benötigt ein Datumsfeld (dateFieldId)`);
      typed(cfg.dateFieldId, `${vp}/config/dateFieldId`, ['date', 'datetime', 'created_at', 'updated_at'], 'Datumsfeld');
    }
    typed(cfg.endDateFieldId, `${vp}/config/endDateFieldId`, ['date', 'datetime'], 'Enddatum');
    typed(cfg.imageFieldId, `${vp}/config/imageFieldId`, ['image'], 'Bildfeld');
    // Stufe C: Tabelle, Liste/Karten/Galerie, Kanban, Kalender, Zeitleiste (Gantt als Zeitleiste) – siehe @forge/view-model
    if (!RUNTIME_VIEWS.has(v.type)) c.warn('view.unsupported_in_runtime', `${vp}/type`, `Ansichtstyp „${v.type}“ wird von der Runtime noch nicht dargestellt (erscheint als Tabelle)`);
  });

  // ---------- Formulare ----------
  forms.forEach((f, fi) => {
    const fp = `/forms/${fi}`;
    const t = tableOf(f.tableId, `${fp}/tableId`, 'Formular');
    if (!t) return;
    const seen = new Set<string>();
    f.layout.sections.forEach((s, si) => {
      const sp = `${fp}/layout/sections/${si}`;
      if (s.visibleIf) validateFilter(c, s.visibleIf, t, `${sp}/visibleIf`, fieldOf);
      s.items.forEach((it, ii) => {
        const ip = `${sp}/items/${ii}`;
        if (seen.has(it.fieldId)) c.error('form.duplicate_field', ip, 'Feld kommt im Formular mehrfach vor');
        seen.add(it.fieldId);
        fieldOf(t, it.fieldId, `${ip}/fieldId`, 'Formularfeld');
        if (it.visibleIf) validateFilter(c, it.visibleIf, t, `${ip}/visibleIf`, fieldOf);
        if ((it.span ?? 1) > (s.columns ?? 1)) c.warn('form.span', `${ip}/span`, 'Spannweite größer als Spaltenzahl des Abschnitts');
      });
    });
    for (const field of t.fields) {
      if (field.required && !field.archived && !COMPUTED.has(field.type) && !seen.has(field.id)) {
        c.warn('form.required_missing', fp, `Pflichtfeld „${field.label}“ fehlt im Formular`);
      }
    }
  });

  // ---------- Dashboards (Stufe D) ----------
  if (dashboards.length > LIMITS.dashboards) c.error('limit.dashboards', '/dashboards', `Höchstens ${LIMITS.dashboards} Dashboards`);
  dashboards.forEach((d, di) => {
    d.widgets.forEach((w, wi) => {
      const wp = `/dashboards/${di}/widgets/${wi}`;
      const t = tableOf(w.source.tableId, `${wp}/source/tableId`, 'Widget');
      if (!t) return;
      if (t.archived) c.warn('widget.table_archived', `${wp}/source/tableId`, `Tabelle „${t.name}“ ist archiviert`);
      if (w.source.filter) validateFilter(c, w.source.filter, t, `${wp}/source/filter`, fieldOf);
      const mf = fieldOf(t, w.measure.fieldId, `${wp}/measure/fieldId`, 'Kennzahl');
      const gf = fieldOf(t, w.groupBy?.fieldId, `${wp}/groupBy/fieldId`, 'Gruppierung');
      for (const p of widgetProblems(w, mf, gf, relations)) c.error(p.code, `${wp}${p.at}`, p.message);
    });
    d.filters?.forEach((f, fi) => {
      const fp = `/dashboards/${di}/filters/${fi}`;
      const t = tableOf(f.tableId, `${fp}/tableId`, 'Dashboard-Filter');
      if (!t) return;
      const field = fieldOf(t, f.fieldId, `${fp}/fieldId`, 'Dashboard-Filter');
      for (const p of filterProblems(f, field, relations)) c.error(p.code, `${fp}${p.at}`, p.message);
      if (!d.widgets.some((w) => w.source.tableId === f.tableId)) c.warn('filter.unused', fp, `Filter „${f.label}“ wirkt auf kein Widget (keines nutzt „${t.name}“)`);
    });
  });

  // ---------- Automationen (ADR-0051) ----------
  if (automations.length > AUTOMATION_LIMITS.automations) c.error('limit.automations', '/automations', `Höchstens ${AUTOMATION_LIMITS.automations} Automationen`);
  automations.forEach((a, ai) => {
    const ap = `/automations/${ai}`;
    const t = tableById.get(a.tableId);
    if (t && a.condition) validateFilter(c, a.condition, t, `${ap}/condition`, fieldOf);
    for (const p of automationProblems(def, a)) c.add(p.severity, p.code, `${ap}${p.at}`, p.message);
  });

  // ---------- AI Handover (ADR-0062) ----------
  (def.handovers ?? []).forEach((h, hi) => {
    const hp = `/handovers/${hi}`;
    const seenTables = new Set<string>();
    h.tables?.forEach((ref, ri) => {
      const rp = `${hp}/tables/${ri}`;
      if (!tableById.has(ref.tableId)) return c.error('handover.table_missing', `${rp}/tableId`, `Tabelle ${ref.tableId} existiert nicht`);
      if (seenTables.has(ref.tableId)) c.error('handover.table_duplicate', `${rp}/tableId`, `Tabelle ${ref.tableId} ist doppelt aufgeführt`);
      seenTables.add(ref.tableId);
      if (ref.viewId) {
        const v = views.find((x) => x.id === ref.viewId);
        if (!v) c.error('handover.view_missing', `${rp}/viewId`, `Ansicht ${ref.viewId} existiert nicht`);
        else if (v.tableId !== ref.tableId) c.error('handover.view_table', `${rp}/viewId`, `Ansicht „${v.name}“ gehört zu einer anderen Tabelle`);
      }
    });
    h.excludeFieldIds?.forEach((id, fi) => {
      if (!fieldIndex.has(id)) c.warn('handover.field_missing', `${hp}/excludeFieldIds/${fi}`, `Feld ${id} existiert nicht`);
    });
  });

  // ---------- Navigation ----------
  const viewIds = new Set(views.map((v) => v.id));
  const formIds = new Set(forms.map((f) => f.id));
  const dashboardIds = new Set(dashboards.map((d) => d.id));
  def.navigation?.items.forEach((n, i) => {
    const np = `/navigation/items/${i}/target`;
    const exists = n.target.type === 'view' ? viewIds.has(n.target.id) : n.target.type === 'form' ? formIds.has(n.target.id) : n.target.type === 'dashboard' ? dashboardIds.has(n.target.id) : false;
    if (!exists) c.error('nav.target_missing', np, `Navigationsziel ${n.target.type} ${n.target.id} existiert nicht`);
  });

  // ---------- Formeln: Verweise und Zyklen ----------
  validateFormulas(c, tables, fieldIndex, relationById);

  return c.issues;
}

function validateField(c: Collector, def: AppDefinition, t: TableDef, f: FieldDef, fp: string, relationById: Map<string, RelationDef>): void {
  const m = fieldType(f.type);
  const s = spec(f);
  for (const i of m.validateOptions(s)) c.error(`field.${i.code}`, `${fp}/options`, i.message);
  if (!m.supported) c.warn('field.unsupported_in_runtime', `${fp}/type`, `Feldtyp ${f.type} wird von der Runtime 0.1 noch nicht bearbeitet`);
  if (f.createdInRevision !== undefined && f.createdInRevision > def.app.revision) {
    c.error('field.revision', `${fp}/createdInRevision`, 'createdInRevision liegt nach der aktuellen App-Revision');
  }

  if (COMPUTED.has(f.type)) {
    if (f.required) c.error('field.computed_required', `${fp}/required`, 'Berechnete oder Systemfelder können nicht Pflicht sein');
    if (f.default !== undefined) c.error('field.computed_default', `${fp}/default`, 'Berechnete oder Systemfelder haben keinen Standardwert');
    if (f.unique) c.error('field.computed_unique', `${fp}/unique`, 'Berechnete oder Systemfelder können nicht eindeutig sein');
  }
  if (f.unique && UNINDEXABLE.has(f.type)) c.error('field.unique_type', `${fp}/unique`, `Feldtyp ${f.type} kann nicht eindeutig sein`);

  const v = f.validation;
  if (v) {
    if ((v.min !== undefined || v.max !== undefined) && !NUMERIC.has(f.type)) c.error('field.validation_range', `${fp}/validation`, 'min/max nur für Zahlenfelder');
    if (v.min !== undefined && v.max !== undefined && v.min > v.max) c.error('field.validation_range', `${fp}/validation`, 'min ist größer als max');
    if ((v.minLength !== undefined || v.maxLength !== undefined || v.pattern !== undefined) && !TEXTUAL.has(f.type)) {
      c.error('field.validation_text', `${fp}/validation`, 'Länge und Muster nur für Textfelder');
    }
    if (v.minLength !== undefined && v.maxLength !== undefined && v.minLength > v.maxLength) c.error('field.validation_length', `${fp}/validation`, 'minLength ist größer als maxLength');
    if (v.pattern !== undefined) {
      try {
        new RegExp(v.pattern, 'u');
      } catch {
        c.error('field.validation_pattern', `${fp}/validation/pattern`, 'Ungültiger regulärer Ausdruck');
      }
    }
  }

  if (f.default !== undefined && f.default !== null && m.supported && !m.system) {
    const parsed = m.fromJson(f.default, s);
    if (!parsed.ok) c.error('field.default_invalid', `${fp}/default`, `Standardwert ungültig: ${parsed.error.message}`);
    else if (parsed.value !== null) for (const i of m.validate(parsed.value, s)) c.error('field.default_rule', `${fp}/default`, `Standardwert verletzt Regel: ${i.message}`);
  }

  if (f.type === 'rollup' && !f.archived) for (const p of rollupProblems(def, t, f)) c.error(p.code, `${fp}/options`, p.message);

  if (f.type === 'reference') {
    const rid = f.options?.relationId;
    if (!rid || !relationById.has(rid)) c.error('ref.relation_missing', `${fp}/options/relationId`, `Beziehung ${String(rid)} existiert nicht`);
  }
}

type FieldLookup = (table: TableDef, fieldId: string | undefined, path: string, what: string) => FieldDef | undefined;

function validateFilter(c: Collector, root: Filter, t: TableDef, rootPath: string, fieldOf: FieldLookup): void {
  let nodes = 0;
  const walk = (f: Filter, path: string, depth: number): void => {
    if (++nodes > LIMITS.filterNodes) {
      if (nodes === LIMITS.filterNodes + 1) c.error('filter.too_large', rootPath, `Filter zu groß (> ${LIMITS.filterNodes} Knoten)`);
      return;
    }
    if (depth > LIMITS.filterDepth) {
      c.error('filter.too_deep', path, `Filter zu tief verschachtelt (> ${LIMITS.filterDepth})`);
      return;
    }
    if (f.op === 'and' || f.op === 'or') {
      (f as { args: Filter[] }).args.forEach((a, i) => walk(a, `${path}/args/${i}`, depth + 1));
      return;
    }
    if (f.op === 'not') {
      walk((f as { arg: Filter }).arg, `${path}/arg`, depth + 1);
      return;
    }
    const leaf = f as { op: string; field: string; value?: unknown };
    const field = fieldOf(t, leaf.field, `${path}/field`, 'Filter');
    if (!field) return;
    const m = fieldType(field.type);
    if (!fieldOperators(m, spec(field)).includes(leaf.op as never)) {
      c.error('filter.operator', `${path}/op`, `Operator „${leaf.op}“ passt nicht zu Feldtyp ${field.type}`);
      return;
    }
    const s = spec(field);
    const check = (value: unknown, p: string) => {
      const r = field.type === 'multi_select' ? fieldType('single_select').fromJson(value, { ...s, type: 'single_select' }) : m.fromJson(value, s);
      if (!r.ok || r.value === null) c.error('filter.value', p, `Filterwert ungültig für ${field.type}${r.ok ? '' : `: ${r.error.message}`}`);
    };
    if (leaf.op === 'is_empty' || leaf.op === 'is_not_empty') {
      if (leaf.value !== undefined) c.error('filter.value_unexpected', `${path}/value`, 'Dieser Operator erwartet keinen Wert');
    } else if (['in', 'nin', 'has_any', 'has_all'].includes(leaf.op)) {
      if (!Array.isArray(leaf.value) || leaf.value.length === 0) c.error('filter.value', `${path}/value`, 'Nicht-leere Liste erwartet');
      else leaf.value.forEach((x, i) => check(x, `${path}/value/${i}`));
    } else if (leaf.value === undefined) {
      c.error('filter.value_missing', `${path}/value`, 'Wert fehlt');
    } else if (isRelativeDate(leaf.value)) {
      // „heute ± Tage“ nur bei Datumsfeldern und Vergleichen (ADR-0034)
      if (field.type !== 'date') c.error('filter.relative_type', `${path}/value`, `Relatives Datum nur bei Datumsfeldern (nicht ${field.type})`);
      else if (!RELATIVE_DATE_OPS.includes(leaf.op)) c.error('filter.relative_op', `${path}/op`, `Relatives Datum passt nicht zu „${leaf.op}“`);
    } else if (typeof leaf.value === 'object' && leaf.value !== null && 'rel' in leaf.value) {
      c.error('filter.relative', `${path}/value`, 'Relatives Datum ungültig (erwartet { "rel": "today", "days": ganze Zahl })');
    } else check(leaf.value, `${path}/value`);
  };
  walk(root, rootPath, 0);
}

function validateFormulas(
  c: Collector,
  tables: TableDef[],
  fieldIndex: Map<string, { table: TableDef; field: FieldDef; path: string }>,
  relationById: Map<string, RelationDef>,
): void {
  const deps = new Map<string, string[]>();
  for (const { table, field, path } of fieldIndex.values()) {
    if (field.type !== 'formula' || !field.options?.expression) continue;
    const refs: string[] = [];
    const walk = (n: FormulaNode, p: string): void => {
      if ('field' in n) {
        const hit = fieldIndex.get(n.field);
        if (n.via !== undefined) {
          const rel = relationById.get(n.via);
          // Vorwärts (n:1, Lookup) oder rückwärts (1:n, nur in Aggregaten – prüft @forge/formula).
          const forward = rel?.from.tableId === table.id;
          const backward = rel?.to.tableId === table.id && rel.to.inverseFieldId !== undefined;
          if (!rel || (!forward && !backward)) c.error('formula.via', `${p}/via`, `Beziehung ${n.via} betrifft diese Tabelle nicht`);
          else if (hit && hit.table.id !== (forward ? rel.to.tableId : rel.from.tableId)) c.error('formula.via_field', `${p}/field`, 'Feld gehört nicht zur verknüpften Tabelle der Beziehung');
        } else if (hit && hit.table.id !== table.id) c.error('formula.field_table', `${p}/field`, 'Formel verweist auf ein Feld einer anderen Tabelle (Beziehung über „via“ angeben)');
        if (!hit) c.error('formula.field_missing', `${p}/field`, `Feld ${n.field} existiert nicht`);
        else {
          if (hit.field.archived) c.warn('formula.field_archived', `${p}/field`, `Formel verweist auf archiviertes Feld „${hit.field.label}“`);
          refs.push(n.field);
        }
      } else if ('args' in n) n.args.forEach((a, i) => walk(a, `${p}/args/${i}`));
    };
    walk(field.options.expression.ast, `${path}/options/expression/ast`);
    deps.set(field.id, refs);
  }
  // Zyklen (Tiefensuche mit Farben)
  const state = new Map<string, 1 | 2>();
  const visit = (id: string, stack: string[]): void => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) {
      const cycle = stack.slice(stack.indexOf(id));
      const hit = fieldIndex.get(id)!;
      c.error('formula.cycle', `${hit.path}/options/expression`, `Zirkelbezug: ${cycle.map((x) => fieldIndex.get(x)?.field.label ?? x).join(' → ')} → ${hit.field.label}`);
      return;
    }
    state.set(id, 1);
    for (const d of deps.get(id) ?? []) if (deps.has(d)) visit(d, [...stack, id]);
    state.set(id, 2);
  };
  for (const id of deps.keys()) visit(id, []);
  void tables;
}
