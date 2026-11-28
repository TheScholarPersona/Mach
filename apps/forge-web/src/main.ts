/**
 * FORGE-Hülle, Stand Phase 1 (Fundament): lädt die Beispieldefinition und prüft den Kern im Browser,
 * unter derselben strikten CSP wie das spätere Produkt. Rendert ausschließlich über textContent.
 */
import './style.css';
import { HybridLogicalClock, UuidV7Generator, compareHlc, formatDecimal, isUuidV7, newId, parseDecimal, isId } from '@forge/foundation';
import { fieldType, type FieldSpec } from '@forge/field-types';
import { loadDefinition, validateDefinition, type AppDefinition } from '@forge/definition';
import exampleDefinition from '../../../schema/examples/fahrzeugverwaltung.forge.json';

type Status = 'ok' | 'bad' | 'warn';
interface Check {
  name: string;
  status: Status;
  detail: string;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function run(name: string, fn: () => [Status, string]): Check {
  try {
    const [status, detail] = fn();
    return { name, status, detail };
  } catch (e) {
    return { name, status: 'bad', detail: String((e as Error)?.message ?? e) };
  }
}

const loaded = loadDefinition(exampleDefinition);
const checks: Check[] = [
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
    document.querySelector('meta[http-equiv="Content-Security-Policy"]') ? ['ok', 'Content-Security-Policy gesetzt'] : ['warn', 'keine CSP (Entwicklungsmodus)'],
  ),
];

function renderChecks(): HTMLElement {
  const s = el('section');
  s.append(el('h2', undefined, 'Selbsttest des Kerns'));
  const t = el('table');
  for (const c of checks) {
    const tr = el('tr');
    const td1 = el('td', undefined, c.name);
    const td2 = el('td');
    td2.append(el('span', `badge ${c.status}`, c.status === 'ok' ? '✓' : c.status === 'bad' ? '✗' : '!'), document.createTextNode(c.detail));
    tr.append(td1, td2);
    t.append(tr);
  }
  s.append(t);
  return s;
}

function renderDefinition(def: AppDefinition): HTMLElement {
  const s = el('section');
  s.append(el('h2', undefined, `App: ${def.app.name}`), el('p', 'muted', `Revision ${def.app.revision} · ${def.tables.length} Tabellen · ${def.views?.length ?? 0} Ansichten · ${def.forms?.length ?? 0} Formulare`));
  for (const t of def.tables) {
    s.append(el('h3', undefined, t.name));
    const wrap = el('div', 'table-wrap');
    const table = el('table');
    const head = el('tr');
    for (const h of ['Feld', 'Typ', 'Eigenschaften']) head.append(el('th', undefined, h));
    table.append(head);
    for (const f of t.fields) {
      const tr = el('tr');
      const type = el('td');
      type.append(el('code', undefined, f.type));
      if (!fieldType(f.type).supported) type.append(document.createTextNode(' '), el('span', 'pill', 'ab später'));
      const props = el('td');
      const flags = [f.id === t.primaryFieldId && 'Primärfeld', f.required && 'Pflicht', f.unique && 'eindeutig', f.default !== undefined && `Standard: ${JSON.stringify(f.default)}`];
      for (const p of flags) if (p) props.append(el('span', 'pill', p));
      tr.append(el('td', undefined, f.label), type, props);
      table.append(tr);
    }
    wrap.append(table);
    s.append(wrap);
  }
  const notes = loaded.issues.filter((i) => i.severity === 'warning');
  if (notes.length) {
    s.append(el('h3', undefined, 'Hinweise der Validierung'));
    const ul = el('ul');
    for (const n of notes) ul.append(el('li', 'muted', `${n.message} (${n.path})`));
    s.append(ul);
  }
  return s;
}

const app = document.getElementById('app')!;
const header = el('header');
header.append(el('h1', undefined, 'FORGE'), el('span', 'muted', `${__FORGE_VERSION__} · Phase 1: Fundament`));
app.append(header, renderChecks());
if (loaded.definition) app.append(renderDefinition(loaded.definition));

(globalThis as unknown as { __forgeSelfTest: Check[] }).__forgeSelfTest = checks;
document.body.dataset.ready = 'true';
