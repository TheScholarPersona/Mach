/** Stufe 1: Struktur gegen das normative JSON-Schema (vorkompiliert, ohne eval). */
import validateV1 from './generated/validate-app-definition-v1.js';
import type { AjvError } from './generated/validate-app-definition-v1.js';
import type { DefinitionIssue } from './issues.ts';

function message(e: AjvError): string {
  const p = e.params as Record<string, unknown>;
  switch (e.keyword) {
    case 'required':
      return `Pflichtangabe „${String(p.missingProperty)}“ fehlt`;
    case 'additionalProperties':
      return `Unbekannte Angabe „${String(p.additionalProperty)}“`;
    case 'pattern':
      return 'Format ungültig';
    case 'type':
      return `Falscher Typ (erwartet: ${String(p.type)})`;
    case 'enum':
    case 'const':
      return 'Unzulässiger Wert';
    case 'minimum':
    case 'maximum':
      return `Wert außerhalb des erlaubten Bereichs (${e.keyword === 'minimum' ? 'min' : 'max'} ${String(p.limit)})`;
    case 'minItems':
      return `Mindestens ${String(p.limit)} Einträge erforderlich`;
    case 'maxItems':
      return `Höchstens ${String(p.limit)} Einträge erlaubt`;
    case 'minLength':
      return 'Darf nicht leer sein';
    case 'maxLength':
      return `Höchstens ${String(p.limit)} Zeichen`;
    case 'oneOf':
    case 'anyOf':
      return 'Entspricht keiner der erlaubten Formen';
    default:
      return e.message ?? e.keyword;
  }
}

export function validateStructure(input: unknown): DefinitionIssue[] {
  if (validateV1(input)) return [];
  const errors = validateV1.errors ?? [];
  // oneOf/if-Fehler erzeugen viele Folgefehler; pro Pfad und Schlüsselwort nur einen behalten.
  const seen = new Set<string>();
  const out: DefinitionIssue[] = [];
  for (const e of errors) {
    if (e.keyword === 'if') continue;
    const key = `${e.instancePath}|${e.keyword}|${JSON.stringify(e.params)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ code: `schema.${e.keyword}`, severity: 'error', path: e.instancePath || '/', message: message(e) });
  }
  return out;
}
