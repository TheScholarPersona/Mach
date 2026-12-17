/**
 * Dokumente zentral (ADR-0090): alle Dateien aus den Datei- und Bildfeldern aller Apps an einem Ort.
 * Rein: Art einer Datei, Suche und Prüfung der Anfrage. Abfragen liegen im Dienst.
 */

export const DOC_KINDS = ['image', 'pdf', 'text', 'office', 'other'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

/** Höchstens so viele Einträge mit Dateien je Tabelle bzw. Dateien insgesamt (Rest: Hinweis „weitere“). */
export const DOCS_PER_TABLE = 1000;
export const DOCS_LIMIT = 2000;
export const DOCS_TEXT_MAX = 200;

const OFFICE_EXT = /\.(docx?|xlsx?|pptx?|odt|ods|odp|rtf|pages|numbers|key)$/i;
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|log|xml|ya?ml|bib|ris)$/i;

/** Art einer Datei aus MIME-Typ und Endung (Endung zählt, wenn der Typ allgemein ist). */
export function docKind(mime: string, name: string): DocKind {
  const m = mime.toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (m.startsWith('text/') || m === 'application/json' || TEXT_EXT.test(name)) return 'text';
  if (m.includes('officedocument') || m.includes('opendocument') || m === 'application/msword' || m === 'application/vnd.ms-excel' || m === 'application/vnd.ms-powerpoint' || m === 'application/rtf' || OFFICE_EXT.test(name)) return 'office';
  return 'other';
}

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('de-DE');

/** Alle Wörter der Suche kommen im Dateinamen oder im Titel des Eintrags vor (ohne Groß-/Kleinschreibung und Akzente). */
export function docMatches(text: string, name: string, label: string): boolean {
  const words = fold(text).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${fold(name)} ${fold(label)}`;
  return words.every((w) => hay.includes(w));
}

export interface DocumentQuery {
  /** Suche in Dateiname und Titel des Eintrags. */
  text?: string;
  kind?: DocKind | '';
  appId?: string;
}

/** Prüft eine Anfrage; null = in Ordnung. */
export function documentQueryProblem(q: DocumentQuery): { code: 'documents.kind' | 'documents.text'; message: string } | null {
  if (q.kind && !(DOC_KINDS as readonly string[]).includes(q.kind)) return { code: 'documents.kind', message: `Unbekannte Dateiart: „${String(q.kind)}“` };
  if (q.text !== undefined && (typeof q.text !== 'string' || q.text.length > DOCS_TEXT_MAX)) return { code: 'documents.text', message: `Suchtext höchstens ${DOCS_TEXT_MAX} Zeichen` };
  return null;
}
