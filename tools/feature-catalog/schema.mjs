// Laden und Prüfen der Katalog-Dateien (YAML ist die einzige Quelle; unbekannte Schlüssel sind Fehler).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

export const CHANNELS = ['oberflaeche', 'studio', 'api', 'dateien', 'entwicklung'];
export const EVIDENCE_KINDS = ['unit', 'integration', 'property', 'e2e'];
export const REVIEW_STATES = ['unvollstaendig', 'deaktiviert', 'nicht-nachgewiesen'];
export const COMPARISON_VALUES = ['vorhanden', 'besser', 'teilweise', 'anders', 'neu'];
/** Lücken im Vergleich: fehlt (Standard) oder bewusst anders gelöst bzw. nicht übernommen. */
export const GAP_STATES = ['fehlt', 'bewusst-anders'];
const ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

function check(errors, where, cond, message) {
  if (!cond) errors.push({ code: 'SCHEMA', level: 'error', where, message });
  return cond;
}

function keys(errors, where, obj, allowed, required = []) {
  if (!check(errors, where, obj && typeof obj === 'object' && !Array.isArray(obj), 'Objekt erwartet')) return false;
  for (const k of Object.keys(obj)) check(errors, where, allowed.includes(k), `unbekannter Schlüssel „${k}“`);
  for (const k of required) check(errors, where, obj[k] !== undefined && obj[k] !== null && obj[k] !== '', `Pflichtangabe „${k}“ fehlt`);
  return true;
}

const strList = (errors, where, v) => v === undefined || check(errors, where, Array.isArray(v) && v.every((x) => typeof x === 'string'), 'Liste von Texten erwartet');

function feature(errors, where, f, review) {
  const allowed = ['id', 'title', 'group', 'summary', 'description', 'usage', 'rules', 'dependsOn', 'technical', 'acceptance', 'evidence', 'comparisons', ...(review ? ['state', 'reason'] : [])];
  if (!keys(errors, where, f, allowed, ['id', 'title', 'group', 'summary', ...(review ? ['state', 'reason'] : [])])) return;
  check(errors, `${where}.id`, typeof f.id === 'string' && ID.test(f.id), 'ID aus Kleinbuchstaben, Ziffern, „.“ und „-“');
  if (review) check(errors, `${where}.state`, REVIEW_STATES.includes(f.state), `state: ${REVIEW_STATES.join(' | ')}`);
  for (const [i, u] of (f.usage ?? []).entries()) if (keys(errors, `${where}.usage[${i}]`, u, ['channel', 'text'], ['channel', 'text'])) check(errors, `${where}.usage[${i}].channel`, CHANNELS.includes(u.channel), `Bedienweg: ${CHANNELS.join(' | ')}`);
  for (const [i, r] of (f.rules ?? []).entries()) if (typeof r !== 'string') keys(errors, `${where}.rules[${i}]`, r, ['text', 'code'], ['text']);
  strList(errors, `${where}.dependsOn`, f.dependsOn);
  if (f.technical !== undefined && keys(errors, `${where}.technical`, f.technical, ['components', 'api', 'commands', 'events', 'routes', 'notes'])) for (const k of ['components', 'api', 'commands', 'events', 'routes', 'notes']) strList(errors, `${where}.technical.${k}`, f.technical[k]);
  for (const [i, a] of (f.acceptance ?? []).entries()) {
    if (!keys(errors, `${where}.acceptance[${i}]`, a, ['id', 'kind', 'text', 'code'], ['id', 'kind', 'text'])) continue;
    check(errors, `${where}.acceptance[${i}].kind`, ['effekt', 'regel'].includes(a.kind), 'kind: effekt | regel');
  }
  for (const [i, e] of (f.evidence ?? []).entries()) {
    if (!keys(errors, `${where}.evidence[${i}]`, e, ['kind', 'file', 'test', 'covers'], ['kind', 'file', 'test'])) continue;
    check(errors, `${where}.evidence[${i}].kind`, EVIDENCE_KINDS.includes(e.kind), `kind: ${EVIDENCE_KINDS.join(' | ')}`);
    strList(errors, `${where}.evidence[${i}].covers`, e.covers);
  }
  if (f.comparisons !== undefined && keys(errors, `${where}.comparisons`, f.comparisons, Object.keys(f.comparisons))) for (const [k, v] of Object.entries(f.comparisons)) check(errors, `${where}.comparisons.${k}`, COMPARISON_VALUES.includes(v), `Einstufung: ${COMPARISON_VALUES.join(' | ')}`);
}

const load = (file, errors) => {
  try {
    return parse(readFileSync(file, 'utf8'));
  } catch (e) {
    errors.push({ code: 'SCHEMA', level: 'error', where: file, message: `YAML ungültig: ${e.message.split('\n')[0]}` });
    return null;
  }
};

/** Lädt catalog/ und liefert { catalog, features, review, comparisons, errors }. */
export function loadCatalog(dir) {
  const errors = [];
  const catalog = load(join(dir, 'catalog.yaml'), errors) ?? { areas: [] };
  if (keys(errors, 'catalog.yaml', catalog, ['schemaVersion', 'areas', 'exclusions', 'comparisons'], ['schemaVersion', 'areas'])) {
    check(errors, 'catalog.yaml.schemaVersion', catalog.schemaVersion === 1, 'schemaVersion: 1');
    for (const [i, a] of (catalog.areas ?? []).entries()) {
      const w = `catalog.yaml.areas[${i}]`;
      if (!keys(errors, w, a, ['id', 'title', 'summary', 'status', 'owns', 'groups'], ['id', 'title', 'summary', 'status'])) continue;
      check(errors, `${w}.status`, ['katalogisiert', 'offen'].includes(a.status), 'status: katalogisiert | offen');
      if (a.owns !== undefined && keys(errors, `${w}.owns`, a.owns, ['api', 'commands', 'events', 'routes'])) for (const k of Object.keys(a.owns)) strList(errors, `${w}.owns.${k}`, a.owns[k]);
      for (const [j, g] of (a.groups ?? []).entries()) keys(errors, `${w}.groups[${j}]`, g, ['id', 'title', 'summary'], ['id', 'title']);
    }
    for (const [i, c] of (catalog.comparisons ?? []).entries()) keys(errors, `catalog.yaml.comparisons[${i}]`, c, ['id', 'title', 'complete', 'file'], ['id', 'title']);
    if (catalog.exclusions !== undefined && keys(errors, 'catalog.yaml.exclusions', catalog.exclusions, ['api', 'commands', 'events', 'routes']))
      for (const [k, list] of Object.entries(catalog.exclusions)) for (const [i, x] of (list ?? []).entries()) keys(errors, `catalog.yaml.exclusions.${k}[${i}]`, x, ['item', 'reason'], ['item', 'reason']);
  }
  const features = [];
  const fdir = join(dir, 'features');
  for (const file of existsSync(fdir) ? readdirSync(fdir).filter((f) => f.endsWith('.yaml')).sort() : []) {
    const doc = load(join(fdir, file), errors);
    if (!doc || !keys(errors, `features/${file}`, doc, ['area', 'features'], ['area'])) continue;
    for (const [i, f] of (doc.features ?? []).entries()) {
      feature(errors, `features/${file}[${i}]`, f, false);
      features.push({ ...f, area: doc.area, file: `features/${file}` });
    }
  }
  const review = [];
  if (existsSync(join(dir, 'review.yaml'))) {
    const doc = load(join(dir, 'review.yaml'), errors);
    if (doc && keys(errors, 'review.yaml', doc, ['features'])) for (const [i, f] of (doc.features ?? []).entries()) {
      feature(errors, `review.yaml[${i}]`, { ...f, area: undefined }, true);
      review.push({ ...f, file: 'review.yaml' });
    }
  }
  const comparisons = {};
  for (const c of catalog.comparisons ?? []) {
    const file = join(dir, c.file ?? `comparisons/${c.id}.yaml`);
    if (!existsSync(file)) continue;
    const doc = load(file, errors);
    if (doc && keys(errors, file, doc, ['system', 'gaps'], ['system'])) {
      for (const [i, g] of (doc.gaps ?? []).entries()) {
        keys(errors, `${file}.gaps[${i}]`, g, ['id', 'title', 'area', 'summary', 'planned', 'status'], ['id', 'title', 'summary']);
        check(errors, `${file}.gaps[${i}].status`, g.status === undefined || GAP_STATES.includes(g.status), `status: ${GAP_STATES.join(' | ')}`);
      }
      comparisons[c.id] = doc;
    }
  }
  return { catalog, features, review, comparisons, errors };
}
