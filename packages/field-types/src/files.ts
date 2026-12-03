/**
 * Datei- und Bildfelder (Stufe F1, ADR-0016/ADR-0027).
 * Kanonischer Wert: Liste kodierter Verweise `sha256:größe:mime:name` (readonly string[]). Die Bytes liegen im Blob-Store,
 * SQLite enthält nur diese Verweise. Bilder: nur Rasterformate (kein SVG – könnte Skript enthalten).
 */
import { ok } from '@forge/foundation';
import { defineType, invalid, isBlank } from './base.ts';
import type { FieldSpec, FieldType, FieldTypeModule, ValueIssue } from './types.ts';

export interface FileRef {
  sha256: string;
  size: number;
  mime: string;
  name: string;
}

export const MAX_FILE_BYTES = 100 * 1024 * 1024;
export const DEFAULT_MAX_FILE_MB = 25;
export const DEFAULT_MAX_FILES = 10;
export const IMAGE_MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'] as const;
const SHA = /^[0-9a-f]{64}$/;
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/;

export const isSha256 = (s: unknown): s is string => typeof s === 'string' && SHA.test(s);

/** Dateiname bereinigen: keine Pfadteile, keine Steuerzeichen, höchstens 200 Zeichen. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200);
  return cleaned || 'datei';
}

export function encodeFileRef(r: FileRef): string {
  return `${r.sha256}:${r.size}:${r.mime}:${r.name}`;
}

export function decodeFileRef(s: string): FileRef | null {
  const m = /^([0-9a-f]{64}):(\d{1,12}):([^:]{1,130}):(.{1,200})$/su.exec(s);
  if (!m) return null;
  const size = Number(m[2]);
  if (!MIME.test(m[3]!) || size > MAX_FILE_BYTES) return null;
  return { sha256: m[1]!, size, mime: m[3]!, name: m[4]! };
}

const limits = (spec: FieldSpec) => ({
  maxFiles: typeof spec.options?.maxFiles === 'number' ? spec.options.maxFiles : DEFAULT_MAX_FILES,
  maxBytes: (typeof spec.options?.maxSizeMB === 'number' ? spec.options.maxSizeMB : DEFAULT_MAX_FILE_MB) * 1024 * 1024,
});

/** Prüft eine Liste kodierter Verweise gegen Feldtyp und Grenzen. */
function checkRefs(type: 'file' | 'image', list: readonly string[], spec: FieldSpec): ValueIssue[] {
  const out: ValueIssue[] = [];
  const { maxFiles, maxBytes } = limits(spec);
  if (list.length > maxFiles) out.push({ code: 'value.max_files', message: `Höchstens ${maxFiles} ${maxFiles === 1 ? 'Datei' : 'Dateien'}` });
  for (const s of list) {
    const r = decodeFileRef(s);
    if (!r) {
      out.push({ code: 'value.file_ref', message: 'Ungültiger Dateiverweis' });
      continue;
    }
    if (r.size > maxBytes) out.push({ code: 'value.file_size', message: `„${r.name}“ ist größer als ${Math.round(maxBytes / 1024 / 1024)} MB` });
    if (type === 'image' && !(IMAGE_MIME as readonly string[]).includes(r.mime)) out.push({ code: 'value.image_type', message: `„${r.name}“ ist kein unterstütztes Bild (PNG, JPEG, GIF, WebP, AVIF)` });
  }
  return out;
}

function toList(input: unknown): string[] | null {
  if (!Array.isArray(input)) return null;
  const out: string[] = [];
  for (const x of input) {
    if (typeof x === 'string') out.push(x);
    else if (x && typeof x === 'object' && isSha256((x as FileRef).sha256)) {
      const r = x as FileRef;
      out.push(encodeFileRef({ sha256: r.sha256, size: Number(r.size), mime: String(r.mime).toLowerCase(), name: cleanFileName(String(r.name)) }));
    } else return null;
  }
  return out;
}

function fileModule(type: 'file' | 'image'): FieldTypeModule {
  const decodeAll = (v: unknown) => {
    const list = toList(v);
    if (!list || list.some((s) => !decodeFileRef(s))) return invalid('type', 'Liste von Dateiverweisen erwartet');
    return ok(list.length ? (list as readonly string[]) : null);
  };
  return defineType({
    type: type as FieldType,
    sqlColumn: () => ({ sqlType: 'TEXT', check: (c) => `json_valid(${c}) AND json_type(${c}) = 'array'` }),
    validateOptions(spec) {
      const o = spec.options ?? {};
      const out: ValueIssue[] = [];
      if (o.maxFiles !== undefined && !(Number.isInteger(o.maxFiles) && (o.maxFiles as number) >= 1 && (o.maxFiles as number) <= 50)) out.push({ code: 'options.max_files', message: 'maxFiles muss zwischen 1 und 50 liegen' });
      if (o.maxSizeMB !== undefined && !(typeof o.maxSizeMB === 'number' && o.maxSizeMB > 0 && o.maxSizeMB <= 100)) out.push({ code: 'options.max_size', message: 'maxSizeMB muss zwischen 0 und 100 liegen' });
      return out;
    },
    parse: (input) => (isBlank(input) || (Array.isArray(input) && !input.length) ? ok(null) : decodeAll(input)),
    validate: (v, spec) => checkRefs(type, v as readonly string[], spec),
    toSql: (v) => (v === null ? null : JSON.stringify(v)),
    fromSql(v) {
      if (v === null || v === undefined) return ok(null);
      try {
        return decodeAll(typeof v === 'string' ? JSON.parse(v) : null);
      } catch {
        return invalid('sql', 'Liste von Dateiverweisen erwartet');
      }
    },
    toJson: (v) => (v === null ? null : [...(v as readonly string[])]),
    fromJson: (v) => (v === null || v === undefined ? ok(null) : decodeAll(v)),
    format: (v) =>
      v === null
        ? ''
        : (v as readonly string[])
            .map((s) => decodeFileRef(s)?.name ?? '?')
            .join(', '),
    compare: (a, b) => {
      const x = (a as readonly string[]).length;
      const y = (b as readonly string[]).length;
      return x !== y ? x - y : (decodeFileRef((a as readonly string[])[0] ?? '')?.name ?? '').localeCompare(decodeFileRef((b as readonly string[])[0] ?? '')?.name ?? '');
    },
    operators: ['is_empty', 'is_not_empty'],
  });
}

export const file = fileModule('file');
export const image = fileModule('image');

/** Alle SHA-256 eines kanonischen Werts (für Referenzprüfung und Aufräumen). */
export function blobsOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((s) => decodeFileRef(String(s))?.sha256).filter((x): x is string => !!x);
}
