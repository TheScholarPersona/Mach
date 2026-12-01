/** Selbsttest des Kerns im Browser unter der echten CSP (Diagnose). */
import { HybridLogicalClock, UuidV7Generator, compareHlc, formatDecimal, isUuidV7, newId, parseDecimal, isId } from '@forge/foundation';
import { fieldType, type FieldSpec } from '@forge/field-types';
import { loadDefinition, validateDefinition } from '@forge/definition';
import exampleDefinition from '../../../schema/examples/fahrzeugverwaltung.forge.json';

export type Status = 'ok' | 'bad' | 'warn';
export interface Check {
  name: string;
  status: Status;
  detail: string;
}

function run(name: string, fn: () => [Status, string]): Check {
  try {
    const [status, detail] = fn();
    return { name, status, detail };
  } catch (e) {
    return { name, status: 'bad', detail: String((e as Error)?.message ?? e) };
  }
}

export function runSelfTest(): Check[] {
  const loaded = loadDefinition(exampleDefinition);
  return [
    run('Beispieldefinition laden und validieren', () => {
      const errors = loaded.issues.filter((i) => i.severity === 'error');
      const warnings = loaded.issues.length - errors.length;
      return loaded.valid ? ['ok', `gültig, ${warnings} Hinweis(e), Hash ${loaded.hash!.slice(0, 12)}…`] : ['bad', errors.map((e) => `${e.path}: ${e.message}`).join('; ')];
    }),
    run('Strukturprüfung ohne eval (vorkompilierter Validator)', () => {
      const broken = { ...structuredClone(exampleDefinition), app: { ...exampleDefinition.app, id: 'kaputt' } };
      const r = validateDefinition(broken);
      return !r.valid && r.issues.some((i) => i.code === 'schema.pattern') ? ['ok', 'Fehler korrekt erkannt'] : ['bad', 'Fehler nicht erkannt'];
    }),
    run('Exakte Dezimalrechnung (0,1 + 0,2)', () => {
      const a = parseDecimal('0.1', 2);
      const b = parseDecimal('0.2', 2);
      const sum = a.ok && b.ok ? formatDecimal(a.value + b.value, 2) : '?';
      return sum === '0.30' ? ['ok', '0,30'] : ['bad', sum];
    }),
    run('IDs und UUIDv7', () => {
      const id = newId('fld');
      const g = new UuidV7Generator();
      const u1 = g.next();
      const u2 = g.next();
      return isId(id, 'fld') && isUuidV7(u1) && u2 > u1 ? ['ok', `${id} · ${u1}`] : ['bad', 'ungültig'];
    }),
    run('Hybride logische Uhr', () => {
      const hlc = new HybridLogicalClock(newId('dev'));
      const a = hlc.now();
      const b = hlc.now();
      return compareHlc(a, b) < 0 ? ['ok', b] : ['bad', `${a} ≥ ${b}`];
    }),
    run('Lokalisierte Ein- und Ausgabe', () => {
      const spec: FieldSpec = { type: 'currency', options: { currency: 'EUR', scale: 2 } };
      const v = fieldType('currency').parse('1.234,56 €', spec, { locale: 'de-DE' });
      const out = v.ok && v.value !== null ? fieldType('currency').format(v.value, spec, { locale: 'de-DE' }) : '?';
      return out === '1.234,56\u00a0€' ? ['ok', out] : ['bad', out];
    }),
    run('Strikte CSP aktiv', () =>
      ((m) => (!m ? ['warn', 'keine CSP (Entwicklungsmodus)'] : /'unsafe-inline'|'unsafe-eval'/.test(m.content) ? ['bad', 'CSP erlaubt unsichere Skripte'] : ['ok', 'Content-Security-Policy gesetzt']))(document.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]')),
    ),
  ];

}
