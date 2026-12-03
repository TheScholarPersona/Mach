/** Ergebnis der Validierung. Codes sind stabil und dokumentiert (siehe Tests). */
export type Severity = 'error' | 'warning';

export interface DefinitionIssue {
  code: string;
  severity: Severity;
  /** JSON-Pointer in die Definition, z. B. `/tables/0/fields/3/options/relationId`. */
  path: string;
  message: string;
}

export interface ValidationReport {
  valid: boolean;
  issues: DefinitionIssue[];
}

export const report = (issues: DefinitionIssue[]): ValidationReport => ({ valid: !issues.some((i) => i.severity === 'error'), issues });
