/**
 * Umwandlung von Studio-3.0-Modulen in CUONG-OS-Apps (Stufe K1b, ADR-0036).
 *
 * Studio-3.0-Module beschreiben ihre Register deklarativ:
 *   const F=(key,label,type='text',options=null)=>({…}), project=F('projectId','Projekt','ref','projects'), …;
 *   const schemas={ projects:{label:'Projekte',fields:[F('name','Projektname'), project, …]}, … };
 *   schemas.attentionItems={…};
 * Diese Stellen werden mit einem kleinen Parser für JavaScript-LITERALE gelesen – ohne den Code auszuführen
 * (kein eval, Regel 4). Alles andere (Funktionen, Logik) wird nicht interpretiert.
 */
import { sha256Hex } from '@forge/foundation';
import { fieldType, type FieldSpec } from '@forge/field-types';
import type { AppDefinition, AppTemplate, FieldDef, RelationDef, TableDef, TemplateRecord } from '@forge/definition';

export interface S3Field {
  key: string;
  label: string;
  type: string;
  options: unknown;
}
export interface S3Schema {
  key: string;
  label: string;
  fields: S3Field[];
}

// ---------------- Lexer/Parser für JS-Literale ----------------

type Tok = { t: 'str' | 'num' | 'id' | 'p'; v: string; at: number };

class Lexer {
  constructor(
    private readonly s: string,
    public pos: number,
  ) {}
  private skip(): void {
    for (;;) {
      const c = this.s[this.pos];
      if (c === ' ' || c === '\n' || c === '\r' || c === '\t') this.pos++;
      else if (c === '/' && this.s[this.pos + 1] === '/') this.pos = this.s.indexOf('\n', this.pos) < 0 ? this.s.length : this.s.indexOf('\n', this.pos);
      else if (c === '/' && this.s[this.pos + 1] === '*') {
        const e = this.s.indexOf('*/', this.pos + 2);
        this.pos = e < 0 ? this.s.length : e + 2;
      } else return;
    }
  }
  next(): Tok {
    this.skip();
    const at = this.pos;
    const c = this.s[this.pos];
    if (c === undefined) throw new Error('Unerwartetes Ende');
    if (c === "'" || c === '"') {
      let out = '';
      this.pos++;
      for (;;) {
        const d = this.s[this.pos++];
        if (d === undefined || d === '\n') throw new Error('Text nicht abgeschlossen');
        if (d === c) break;
        if (d === '\\') {
          const e = this.s[this.pos++];
          if (e === 'n') out += '\n';
          else if (e === 't') out += '\t';
          else if (e === 'u') {
            out += String.fromCharCode(Number.parseInt(this.s.slice(this.pos, this.pos + 4), 16));
            this.pos += 4;
          } else if (e === 'x') {
            out += String.fromCharCode(Number.parseInt(this.s.slice(this.pos, this.pos + 2), 16));
            this.pos += 2;
          } else out += e ?? '';
        } else out += d;
      }
      return { t: 'str', v: out, at };
    }
    if (c === '`') throw new Error('Template-Literale werden nicht gelesen');
    const num = /^-?\d+(\.\d+)?/.exec(this.s.slice(this.pos, this.pos + 40));
    if (num && (c !== '-' || /\d/.test(this.s[this.pos + 1] ?? ''))) {
      this.pos += num[0].length;
      return { t: 'num', v: num[0], at };
    }
    const id = /^[A-Za-z_$][\w$]*/.exec(this.s.slice(this.pos, this.pos + 200));
    if (id) {
      this.pos += id[0].length;
      return { t: 'id', v: id[0], at };
    }
    if (this.s.startsWith('=>', this.pos)) {
      this.pos += 2;
      return { t: 'p', v: '=>', at };
    }
    this.pos++;
    return { t: 'p', v: c, at };
  }
  peek(): Tok {
    const p = this.pos;
    const t = this.next();
    this.pos = p;
    return t;
  }
}

type Val = string | number | boolean | null | Val[] | { [k: string]: Val } | S3Field;

function parseValue(lx: Lexer, env: Map<string, Val>, depth = 0): Val {
  if (depth > 40) throw new Error('Zu tief verschachtelt');
  const t = lx.next();
  if (t.t === 'str') return t.v;
  if (t.t === 'num') return Number(t.v);
  if (t.t === 'p' && t.v === '[') {
    const out: Val[] = [];
    while (lx.peek().v !== ']') {
      out.push(parseValue(lx, env, depth + 1));
      if (lx.peek().v === ',') lx.next();
    }
    lx.next();
    return out;
  }
  if (t.t === 'p' && t.v === '{') {
    const out: Record<string, Val> = {};
    while (lx.peek().v !== '}') {
      const k = lx.next();
      if (k.t !== 'id' && k.t !== 'str' && k.t !== 'num') throw new Error('Schlüssel erwartet');
      if (lx.next().v !== ':') throw new Error(`„:“ nach ${k.v} erwartet`);
      out[k.v] = parseValue(lx, env, depth + 1);
      if (lx.peek().v === ',') lx.next();
    }
    lx.next();
    return out;
  }
  if (t.t === 'id') {
    if (t.v === 'true' || t.v === 'false') return t.v === 'true';
    if (t.v === 'null' || t.v === 'undefined') return null;
    if (lx.peek().v === '(') {
      if (t.v !== 'F') throw new Error(`Aufruf von ${t.v} wird nicht ausgewertet`);
      lx.next();
      const args: Val[] = [];
      while (lx.peek().v !== ')') {
        args.push(parseValue(lx, env, depth + 1));
        if (lx.peek().v === ',') lx.next();
      }
      lx.next();
      const [key, label, type, options] = args;
      if (typeof key !== 'string' || typeof label !== 'string') throw new Error('F(key, label, …) erwartet');
      return { key, label, type: typeof type === 'string' ? type : 'text', options: options ?? null } satisfies S3Field;
    }
    if (!env.has(t.v)) throw new Error(`Unbekannter Name ${t.v}`);
    return env.get(t.v)!;
  }
  throw new Error(`Unerwartet: ${t.v}`);
}

/** Überspringt einen Ausdruck bis zum nächsten „,“ oder „;“ auf oberster Ebene (z. B. Pfeilfunktionen). */
function skipExpression(lx: Lexer): void {
  let depth = 0;
  for (;;) {
    const t = lx.peek();
    if (depth === 0 && t.t === 'p' && (t.v === ',' || t.v === ';')) return;
    lx.next();
    if (t.t === 'p' && '([{'.includes(t.v)) depth++;
    if (t.t === 'p' && ')]}'.includes(t.v)) depth--;
  }
}

const isField = (v: Val): v is S3Field => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as S3Field).key === 'string' && typeof (v as S3Field).type === 'string' && 'options' in v;

/** Liest die Register eines Studio-3.0-Moduls; null, wenn die Datei keinem solchen Modul entspricht. */
export function parseStudio3Schemas(html: string): { schemas: S3Schema[] } | { error: string } | null {
  const fAt = html.search(/const\s+F\s*=\s*\(\s*key\s*,\s*label/);
  const sAt = html.search(/const\s+schemas\s*=\s*\{/);
  if (fAt < 0 || sAt < 0) return null;
  try {
    const env = new Map<string, Val>();
    // Deklarationsliste „const F=…, project=F(…), …;“
    const lx = new Lexer(html, fAt + html.slice(fAt).indexOf('const') + 5);
    for (;;) {
      const name = lx.next();
      if (name.t !== 'id' || lx.next().v !== '=') throw new Error('Deklaration erwartet');
      const look = lx.peek();
      if (name.v === 'F' || look.v === '(') skipExpression(lx);
      else env.set(name.v, parseValue(lx, env));
      const sep = lx.next();
      if (sep.v === ';') break;
      if (sep.v !== ',') throw new Error('„,“ oder „;“ erwartet');
    }
    const objLx = new Lexer(html, sAt + html.slice(sAt).indexOf('=') + 1);
    const root = parseValue(objLx, env) as Record<string, Val>;
    const out: Record<string, Val> = { ...root };
    for (const m of html.matchAll(/\bschemas\.([A-Za-z_$][\w$]*)\s*=(?!=)/g)) out[m[1]!] = parseValue(new Lexer(html, m.index! + m[0].length), env);
    const schemas: S3Schema[] = [];
    for (const [key, v] of Object.entries(out)) {
      if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
      const o = v as Record<string, Val>;
      if (typeof o.label !== 'string' || !Array.isArray(o.fields)) continue;
      schemas.push({ key, label: o.label, fields: o.fields.filter(isField) });
    }
    return schemas.length ? { schemas } : { error: 'Keine Register gefunden' };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// ---------------- Umwandlung in eine Vorlage ----------------

export interface ConversionReport {
  tables: { key: string; name: string; fields: number; records: number }[];
  relations: number;
  /** Nicht übernommene Felder bzw. Werte. */
  skipped: string[];
  droppedValues: number;
  records: number;
}

const idOf = (prefix: string, s: string) => `${prefix}_${sha256Hex(`studio3:${s}`).slice(0, 16)}`;
const keyOf = (s: string) => {
  const k = s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 48);
  return k || 'feld';
};
const STATUS_COLORS: Record<string, string> = { grün: 'green', gruen: 'green', gelb: 'amber', rot: 'red', erledigt: 'green', abgeschlossen: 'green', entschieden: 'green', blockiert: 'red', kritisch: 'red', hoch: 'amber' };
const isEur = (label: string) => /\bEUR\b|€|budget|forecast|kosten/i.test(label);

type DataSet = Record<string, unknown>;

/** Baut eine CUONG-OS-Vorlage (Definition + Daten) aus Registern und gespeicherten Studio-3.0-Daten. */
export function studio3Template(schemas: readonly S3Schema[], name: string, data: DataSet | null): { template: AppTemplate; report: ConversionReport } {
  const skipped: string[] = [];
  const keys = new Set(schemas.map((s) => s.key));
  const rows = (k: string): Record<string, unknown>[] => (data && Array.isArray(data[k]) ? (data[k] as unknown[]).filter((r): r is Record<string, unknown> => !!r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string') : []);
  const tables: TableDef[] = [];
  const relations: RelationDef[] = [];
  const specs = new Map<string, { table: TableDef; s3: S3Schema; fields: Map<string, { def: FieldDef; s3: S3Field; target?: string }> }>();

  for (const s of schemas) {
    const t: TableDef = { id: idOf('tbl', s.key), key: keyOf(s.key), name: s.label.slice(0, 200), primaryFieldId: '', fields: [] };
    const fm = new Map<string, { def: FieldDef; s3: S3Field; target?: string }>();
    const usedKeys = new Set<string>();
    const usedLabels = new Set<string>();
    for (const f of s.fields) {
      if (fm.has(f.key)) continue;
      let k = keyOf(f.key);
      while (usedKeys.has(k)) k = `${k}_2`;
      let label = f.label.slice(0, 200) || f.key;
      while (usedLabels.has(label.toLowerCase())) label = `${label} (2)`;
      const base = { id: idOf('fld', `${s.key}.${f.key}`), key: k, label } as FieldDef;
      const values = rows(s.key).map((r) => r[f.key]).filter((v) => v !== undefined && v !== null && v !== '');
      let def: FieldDef | null = null;
      let target: string | undefined;
      switch (f.type) {
        case 'text':
          def = { ...base, type: f.key === 'url' ? 'url' : 'text' };
          break;
        case 'url':
          def = { ...base, type: 'url' };
          break;
        case 'textarea':
          def = { ...base, type: 'long_text' };
          break;
        case 'date':
          def = { ...base, type: 'date' };
          break;
        case 'checkbox':
          def = { ...base, type: 'boolean' };
          break;
        case 'number':
          def = isEur(f.label) ? { ...base, type: 'currency', options: { currency: 'EUR', scale: 2 } } : values.every((v) => Number.isInteger(Number(v))) ? { ...base, type: 'integer' } : { ...base, type: 'decimal', options: { scale: 2 } };
          break;
        case 'select': {
          const labels = [...new Set([...(Array.isArray(f.options) ? f.options.map(String) : []), ...values.map(String)])].slice(0, 200);
          def = { ...base, type: 'single_select', options: { choices: labels.map((l) => ({ id: idOf('opt', `${s.key}.${f.key}=${l}`), label: l.slice(0, 200), ...(STATUS_COLORS[l.toLowerCase()] ? { color: STATUS_COLORS[l.toLowerCase()] } : {}) })) } };
          break;
        }
        case 'ref':
          if (typeof f.options === 'string' && keys.has(f.options)) {
            def = { ...base, type: 'reference' };
            target = f.options;
          } else {
            def = { ...base, type: 'text' };
            skipped.push(`${s.label} · ${f.label}: Verknüpfung auf unbekanntes Register – als Text übernommen`);
          }
          break;
        default:
          skipped.push(`${s.label} · ${f.label}: Typ „${f.type}“ wird nicht übernommen`);
      }
      if (!def) continue;
      usedKeys.add(k);
      usedLabels.add(label.toLowerCase());
      t.fields.push(def);
      fm.set(f.key, { def, s3: f, ...(target ? { target } : {}) });
    }
    if (!t.fields.length) {
      skipped.push(`${s.label}: keine übernehmbaren Felder – Register ausgelassen`);
      continue;
    }
    t.primaryFieldId = t.fields[0]!.id;
    tables.push(t);
    specs.set(s.key, { table: t, s3: s, fields: fm });
  }

  // Verknüpfungen (n:1) mit Rückwärtsseite in der Zieltabelle
  for (const [sk, sp] of specs) {
    for (const [fk, f] of sp.fields) {
      if (!f.target) continue;
      const target = specs.get(f.target);
      if (!target) {
        f.def.type = 'text';
        delete f.target;
        continue;
      }
      const relId = idOf('rel', `${sk}.${fk}`);
      let inv = sp.table.name;
      const taken = new Set(target.table.fields.map((x) => x.label.toLowerCase()));
      if (taken.has(inv.toLowerCase())) inv = `${sp.table.name} (${f.def.label})`;
      while (taken.has(inv.toLowerCase())) inv = `${inv} 2`;
      const invId = idOf('fld', `${sk}.${fk}~inverse`);
      const invKeys = new Set(target.table.fields.map((x) => x.key));
      let invKey = keyOf(`${sp.s3.key}_${fk}_von`);
      while (invKeys.has(invKey)) invKey = `${invKey}_2`;
      f.def.options = { relationId: relId } as never;
      target.table.fields.push({ id: invId, key: invKey, label: inv.slice(0, 200), type: 'reference', description: `Rückwärtsseite von ${relId}.`, options: { relationId: relId } as never });
      relations.push({ id: relId, kind: 'many_to_one', from: { tableId: sp.table.id, fieldId: f.def.id }, to: { tableId: target.table.id, inverseFieldId: invId }, onDelete: 'set_null' });
    }
  }

  // Daten (geprüft je Wert; ungültige Werte werden ausgelassen und gezählt)
  let dropped = 0;
  let total = 0;
  const sampleData: Record<string, TemplateRecord[]> = {};
  const report: ConversionReport['tables'] = [];
  for (const [sk, sp] of specs) {
    const out: TemplateRecord[] = [];
    const targetIds = (k: string) => new Set(rows(k).map((r) => r.id as string));
    for (const r of rows(sk)) {
      const values: Record<string, unknown> = {};
      for (const [fk, f] of sp.fields) {
        const raw = r[fk];
        if (raw === undefined || raw === null || raw === '') continue;
        let v: unknown;
        if (f.def.type === 'reference' && f.target) {
          if (typeof raw !== 'string' || !targetIds(f.target).has(raw)) {
            dropped++;
            continue;
          }
          values[f.def.id] = `${f.target}:${raw}`;
          continue;
        }
        if (f.def.type === 'single_select') v = (f.def.options?.choices ?? []).find((c) => c.label === String(raw))?.id;
        else if (f.def.type === 'boolean') v = raw === true || raw === 'true';
        else if (f.def.type === 'date') v = String(raw).slice(0, 10);
        else if (f.def.type === 'currency' || f.def.type === 'decimal') v = Number.isFinite(Number(raw)) ? Number(raw).toFixed(2) : undefined;
        else if (f.def.type === 'integer') v = Number(raw);
        else v = String(raw);
        const spec: FieldSpec = { type: f.def.type, options: f.def.options as FieldSpec['options'] };
        const ok = v !== undefined && fieldType(f.def.type).fromJson(v, spec).ok;
        if (!ok) {
          dropped++;
          continue;
        }
        values[f.def.id] = v;
      }
      if (!Object.keys(values).length) continue;
      out.push({ id: `${sk}:${r.id as string}`, values: values as TemplateRecord['values'] });
    }
    if (out.length) sampleData[sp.table.id] = out;
    total += out.length;
    report.push({ key: sk, name: sp.table.name, fields: sp.fields.size, records: out.length });
  }

  const definition: AppDefinition = {
    format: 'forge.app',
    formatVersion: 1,
    app: { id: idOf('app', name), key: keyOf(name) || 'umgewandelt', name: name.slice(0, 200), description: 'Aus einer HTML-App (Studio 3.0) umgewandelt.', revision: 1 },
    tables,
    relations,
  };
  return {
    template: { format: 'forge.template', formatVersion: 1, template: { name: name.slice(0, 200), description: 'Umwandlung aus HTML-App', createdAt: new Date(0).toISOString() }, definition, sampleData },
    report: { tables: report, relations: relations.length, skipped, droppedValues: dropped, records: total },
  };
}

/** Gespeicherte Studio-3.0-Daten aus dem Zustand einer HTML-App (Kompatibilitäts-Schlüssel oder eigener localStorage-Schlüssel). */
export function studio3Data(state: Record<string, string>, schemas: readonly S3Schema[]): DataSet | null {
  const candidates = ['forge:studio3:leadership', ...Object.keys(state)];
  for (const k of candidates) {
    const raw = state[k];
    if (!raw || raw.length < 2 || raw[0] !== '{') continue;
    try {
      const d = JSON.parse(raw) as DataSet;
      if (schemas.some((s) => Array.isArray(d[s.key]))) return d;
    } catch {
      /* kein JSON */
    }
  }
  return null;
}
