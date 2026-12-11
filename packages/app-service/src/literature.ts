/**
 * Literatur-App (ADR-0073): Zuordnung zwischen den Feldern der Vorlage „Literatur“ (Kennzeichen `x-cuong-literatur`) und
 * Literaturangaben. Felder werden über ihre Schlüssel gefunden; fehlende Felder bleiben leer. Rein, ohne Datenbank.
 */
import type { AppDefinition, FieldDef, TableDef } from '@forge/definition';
import { emptyEntry, parseAuthorList, type BibEntry, type SourceKind } from './bibliography.ts';

export interface LiteratureLayout {
  sources: TableDef;
  persons: TableDef | null;
  projects: TableDef | null;
  /** Feld je Schlüssel der Vorlage (nur vorhandene, nicht archivierte). */
  f: Partial<Record<SourceFieldKey, FieldDef>>;
  personName: FieldDef | null;
}

export type SourceFieldKey =
  | 'titel'
  | 'zitierschluessel'
  | 'art'
  | 'autoren'
  | 'jahr'
  | 'herausgeber'
  | 'erschienen_in'
  | 'verlag'
  | 'ort'
  | 'auflage'
  | 'band'
  | 'heft'
  | 'seiten'
  | 'doi'
  | 'isbn'
  | 'url'
  | 'schlagworte'
  | 'zusammenfassung'
  | 'personen'
  | 'projekte'
  | 'status';

const KEYS: SourceFieldKey[] = ['titel', 'zitierschluessel', 'art', 'autoren', 'jahr', 'herausgeber', 'erschienen_in', 'verlag', 'ort', 'auflage', 'band', 'heft', 'seiten', 'doi', 'isbn', 'url', 'schlagworte', 'zusammenfassung', 'personen', 'projekte', 'status'];

/** Art der Quelle ↔ Auswahl der Vorlage (über die Bezeichnung). */
export const KIND_LABEL: Record<SourceKind, string> = { book: 'Buch', article: 'Artikel', chapter: 'Kapitel', web: 'Webseite', thesis: 'Abschlussarbeit', report: 'Bericht', misc: 'Sonstiges' };

export const isLiteratureApp = (def: AppDefinition): boolean => def['x-cuong-literatur'] === 1;

export function literatureLayout(def: AppDefinition): LiteratureLayout | null {
  if (!isLiteratureApp(def)) return null;
  const live = def.tables.filter((t) => !t.archived);
  const sources = live.find((t) => t.key === 'quellen');
  if (!sources) return null;
  const field = (t: TableDef, key: string) => t.fields.find((x) => x.key === key && !x.archived) ?? null;
  const f: LiteratureLayout['f'] = {};
  for (const k of KEYS) {
    const x = field(sources, k);
    if (x) f[k] = x;
  }
  if (!f.titel || f.titel.id !== sources.primaryFieldId) return null;
  const persons = live.find((t) => t.key === 'personen') ?? null;
  const projects = live.find((t) => t.key === 'projekte') ?? null;
  return { sources, persons, projects, f, personName: persons ? (persons.fields.find((x) => x.id === persons.primaryFieldId) ?? null) : null };
}

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '');

/** Gespeicherte Werte (nach Feld-ID) → Literaturangabe. */
export function entryFromValues(l: LiteratureLayout, values: Readonly<Record<string, unknown>>): BibEntry {
  const g = (k: SourceFieldKey) => (l.f[k] ? str(values[l.f[k]!.id]).trim() : '');
  const artId = l.f.art ? values[l.f.art.id] : null;
  const artLabel = l.f.art?.options?.choices?.find((c) => c.id === artId)?.label ?? '';
  const kind = (Object.entries(KIND_LABEL).find(([, lab]) => lab === artLabel)?.[0] ?? 'misc') as SourceKind;
  const e = emptyEntry(kind);
  const year = Number.parseInt(g('jahr'), 10);
  Object.assign(e, {
    key: g('zitierschluessel'),
    title: g('titel'),
    authors: parseAuthorList(g('autoren')),
    editors: parseAuthorList(g('herausgeber')),
    year: Number.isFinite(year) ? year : null,
    container: g('erschienen_in'),
    publisher: g('verlag'),
    place: g('ort'),
    edition: g('auflage'),
    volume: g('band'),
    issue: g('heft'),
    pages: g('seiten'),
    doi: g('doi'),
    isbn: g('isbn'),
    url: g('url'),
    abstract: g('zusammenfassung'),
    keywords: g('schlagworte')
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean),
  });
  return e;
}

/** Literaturangabe → Werte nach Feldschlüssel (für den Import); leere Angaben entfallen. */
export function rowFromEntry(l: LiteratureLayout, e: BibEntry): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  const put = (k: SourceFieldKey, v: unknown) => {
    if (!l.f[k] || v === null || v === undefined || v === '') return;
    row[l.f[k]!.key] = v;
  };
  const cut = (s: string, n = 500) => (s.length > n ? s.slice(0, n) : s);
  put('titel', cut(e.title));
  put('zitierschluessel', e.key);
  if (l.f.art?.options?.choices?.some((c) => c.label === KIND_LABEL[e.kind])) put('art', KIND_LABEL[e.kind]);
  put('autoren', cut(e.authors.join('; '), 2000));
  put('herausgeber', cut(e.editors.join('; '), 1000));
  if (e.year !== null) put('jahr', e.year);
  put('erschienen_in', cut(e.container));
  put('verlag', cut(e.publisher));
  put('ort', cut(e.place));
  put('auflage', cut(e.edition, 50));
  put('band', cut(e.volume, 50));
  put('heft', cut(e.issue, 50));
  put('seiten', cut(e.pages, 50));
  put('doi', cut(e.doi, 200));
  put('isbn', cut(e.isbn, 50));
  if (/^https?:\/\/\S+$/i.test(e.url)) put('url', cut(e.url, 2000));
  put('schlagworte', cut(e.keywords.join(', ')));
  put('zusammenfassung', cut(e.abstract, 20000));
  return row;
}
