/** Nur im Studio-Entwurf. Die Migration entfernt die Arbeitsdaten vor dem Speichern der Revision. */
export interface RelationChange {
  relationId: string;
  target: string | null;
  fingerprint: string;
  mapping: Record<string, string>;
}
export interface CsvSeed {
  fields: string[];
  rows: string[][];
}
export const RELATION_CHANGES = 'x-studio-relation-changes';
export const CSV_SEED = 'x-studio-csv-seed';
