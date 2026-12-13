/**
 * Agenten-API (ADR-0060): REST über das lokale Relay mit OpenAPI-Beschreibung, Vorschlägen mit Freigabe und Kennung des Agenten.
 * Reine Hilfen ohne Speicherzugriff.
 */
import type { BridgeField } from './html-bridge.ts';

/** Zugriff je Tabelle: lesen, ändern nur als Vorschlag mit Freigabe, oder direkt schreiben. */
export type ApiGrantMode = 'read' | 'propose' | 'write';

export interface AgentProposal {
  id: string;
  createdAt: string;
  /** Kennung des Agenten (Kopfzeile „X-Agent“), sonst „relay“. */
  agent: string;
  appId: string;
  tableId: string;
  tableName: string;
  /** „app“: neue App aus einem geprüften KI-Entwurf (ADR-0080); tableId ist dann leer, tableName der Name der App. */
  method: 'create' | 'update' | 'remove' | 'app' | 'extend';
  recordId?: string;
  /** Anzeigename des Eintrags zum Zeitpunkt des Vorschlags (bei Ändern/Löschen). */
  recordLabel?: string;
  /** Werte wie in der REST-API (nach Feldschlüssel, Auswahl als Bezeichnung). */
  values?: Record<string, unknown>;
  /** Begründung des Agenten („X-Reason“ bzw. Feld „reason“). */
  reason?: string;
  status: 'pending' | 'approved' | 'rejected' | 'failed';
  decidedAt?: string;
  /** Fehler beim Ausführen oder Grund der Ablehnung. */
  message?: string;
  /** Fehlercode, wenn das Ausführen scheiterte (z. B. „proposal.app_changed“). */
  code?: string;
  txId?: string;
  /** ID des angelegten Eintrags (bei Anlegen nach Freigabe) bzw. der App. */
  resultId?: string;
  /** Bei „app“ und „extend“: die vollständige Definition, angelegt bzw. veröffentlicht erst nach Freigabe. */
  definition?: unknown;
  /** Bei „extend“ (ADR-0081): aktive Revision der App beim Vorschlag – ändert sich die App, wird nicht ausgeführt. */
  baseRevision?: number;
  /** Bei „app“: was entsteht (Tabellen, Felder, Ansichten …) mit Hinweisen auf Risiken wie Webhooks. */
  summary?: AppProposalItem[];
}

export interface AppProposalItem {
  art: string;
  name: string;
  detail?: string;
  hinweis?: string;
}

/** Höchstgröße einer vorgeschlagenen App-Definition (Zeichen im JSON). */
export const MAX_APP_PROPOSAL_CHARS = 1_000_000;

/** Übersicht eines App-Vorschlags säubern: fremde Eingabe, nur Text, begrenzte Länge. */
export function cleanAppSummary(raw: unknown): AppProposalItem[] {
  if (!Array.isArray(raw)) return [];
  const txt = (v: unknown, n: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);
  const out: AppProposalItem[] = [];
  for (const x of raw.slice(0, 300)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const art = txt(o.art, 20);
    const name = txt(o.name, 200);
    if (!art || !name) continue;
    const detail = txt(o.detail, 300);
    const hinweis = txt(o.hinweis, 300);
    out.push({ art, name, ...(detail ? { detail } : {}), ...(hinweis ? { hinweis } : {}) });
  }
  return out;
}

/** So viele erledigte Vorschläge bleiben gespeichert; offene werden nie verworfen. */
export const KEEP_DECIDED = 200;
export const MAX_PENDING = 500;

/** Kennung eines Agenten: Kleinbuchstaben, Ziffern, Bindestrich; höchstens 40 Zeichen. */
export function agentName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) : '';
  return s || 'relay';
}

/** JSON-Schema eines Felds, wie es die REST-API liest und schreibt (Beträge als exakter Text). */
function fieldSchema(f: BridgeField): Record<string, unknown> {
  const base = (s: Record<string, unknown>) => ({ ...s, title: f.label, ...(f.readOnly ? { readOnly: true } : {}) });
  switch (f.type) {
    case 'integer':
      return base({ type: ['integer', 'null'] });
    case 'decimal':
    case 'currency':
    case 'percent':
      return base({ type: ['string', 'null'], pattern: '^-?\\d+(\\.\\d+)?$', description: 'Exakte Dezimalzahl als Text, z. B. "1234.50"' });
    case 'boolean':
      return base({ type: ['boolean', 'null'] });
    case 'date':
      return base({ type: ['string', 'null'], format: 'date' });
    case 'datetime':
    case 'created_at':
    case 'updated_at':
      return base({ type: ['string', 'null'], format: 'date-time' });
    case 'single_select':
      return base({ type: ['string', 'null'], ...(f.choices ? { enum: [...f.choices, null] } : {}) });
    case 'multi_select':
      return base({ type: ['array', 'null'], items: { type: 'string', ...(f.choices ? { enum: f.choices } : {}) } });
    case 'reference':
      return base({ oneOf: [{ type: 'string', description: 'ID oder Name des verknüpften Eintrags' }, { type: 'array', items: { type: 'string' }, description: 'mehrere verknüpfte Einträge (n:m)' }, { type: 'null' }] });
    case 'file':
    case 'image':
      return base({ type: ['array', 'null'], items: { type: 'string' }, readOnly: true, description: 'Dateiverweise – über die API nur lesbar' });
    default:
      return base({ type: ['string', 'null'] });
  }
}

const err = { $ref: '#/components/responses/Error' };
const MODE_TEXT: Record<ApiGrantMode, string> = {
  read: 'Nur lesen.',
  propose: 'Ändern nur als Vorschlag: POST, PATCH und DELETE antworten mit 202 und einem Vorschlag, den der Mensch in CUONG OS freigibt oder ablehnt. Status unter /api/_proposals/{id}.',
  write: 'Lesen und direkt schreiben (Journal, Rückgängig in CUONG OS).',
};

/**
 * OpenAPI-3.1-Beschreibung der freigegebenen Tabellen – damit Agenten die Schnittstelle selbst lesen können.
 * Enthält nur, was freigegeben ist; Schreibpfade nur bei „propose“ oder „write“.
 */
export function buildOpenApi(tables: { key: string; name: string; mode: ApiGrantMode; fields: BridgeField[] }[], info: { title: string; version: string }): Record<string, unknown> {
  const paths: Record<string, unknown> = {
    '/api': { get: { operationId: 'listTables', summary: 'Freigegebene Tabellen mit Feldern und Zugriff', responses: { 200: { description: 'Tabellen' }, 401: err } } },
    '/api/_search': {
      get: {
        operationId: 'searchAll',
        summary: 'Volltextsuche über alle freigegebenen Tabellen',
        parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string', maxLength: 200 } }, { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 5 }, description: 'Treffer je Tabelle' }],
        responses: { 200: { description: 'Treffer je Tabelle' }, 401: err },
      },
    },
    '/api/_proposals': { get: { operationId: 'listProposals', summary: 'Vorschläge dieses Agenten (Kopfzeile X-Agent) mit Status', responses: { 200: { description: 'Vorschläge', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Proposal' } } } } }, 401: err } } },
    '/api/_proposals/{id}': { get: { operationId: 'getProposal', summary: 'Status eines Vorschlags', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Vorschlag', content: { 'application/json': { schema: { $ref: '#/components/schemas/Proposal' } } } }, 404: err } } },
  };
  const schemas: Record<string, unknown> = {
    Proposal: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        status: { enum: ['pending', 'approved', 'rejected', 'failed'] },
        method: { enum: ['create', 'update', 'remove'] },
        table: { type: 'string' },
        recordId: { type: 'string' },
        values: { type: 'object' },
        reason: { type: 'string' },
        message: { type: 'string', description: 'Fehler beim Ausführen oder Grund der Ablehnung' },
        resultId: { type: 'string', description: 'ID des angelegten Eintrags nach Freigabe' },
      },
    },
    Error: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } } } },
  };
  for (const t of tables) {
    const name = `T_${t.key}`;
    const props = Object.fromEntries(t.fields.map((f) => [f.key, fieldSchema(f)]));
    const writable = t.fields.filter((f) => !f.readOnly);
    schemas[name] = { type: 'object', title: t.name, properties: { id: { type: 'string' }, version: { type: 'integer' }, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' }, values: { type: 'object', properties: props } } };
    schemas[`${name}_values`] = { type: 'object', title: `${t.name} – Werte`, properties: Object.fromEntries(writable.map((f) => [f.key, fieldSchema(f)])), required: writable.filter((f) => f.required).map((f) => f.key), additionalProperties: false };
    const rec = { 'application/json': { schema: { $ref: `#/components/schemas/${name}` } } };
    const write = t.mode !== 'read';
    const writeResponses = (ok: number) => ({ [ok]: { description: 'Ausgeführt', content: rec }, ...(t.mode === 'propose' ? { 202: { description: 'Als Vorschlag gespeichert – wartet auf Freigabe', content: { 'application/json': { schema: { type: 'object', properties: { proposal: { $ref: '#/components/schemas/Proposal' } } } } } } } : {}), 400: err, 403: err, 409: err, 422: err });
    const reason = { name: 'X-Reason', in: 'header', schema: { type: 'string', maxLength: 2000 }, description: 'Begründung für den Menschen, der den Vorschlag prüft' };
    const desc = `${t.name}. ${MODE_TEXT[t.mode]}`;
    paths[`/api/${t.key}`] = {
      get: {
        operationId: `list_${t.key}`,
        summary: `${t.name}: Einträge`,
        description: desc,
        parameters: [
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 500, default: 100 } },
          { name: 'offset', in: 'query', schema: { type: 'integer', minimum: 0 } },
          ...t.fields.filter((f) => !f.readOnly).map((f) => ({ name: `filter.${f.key}`, in: 'query', schema: { type: 'string' }, description: `Gleich „${f.label}“` })),
        ],
        responses: { 200: { description: 'Einträge', content: { 'application/json': { schema: { type: 'object', properties: { total: { type: 'integer' }, records: { type: 'array', items: { $ref: `#/components/schemas/${name}` } } } } } } }, 403: err },
      },
      ...(write ? { post: { operationId: `create_${t.key}`, summary: `${t.name}: anlegen`, description: desc, parameters: [reason], requestBody: { required: true, content: { 'application/json': { schema: { $ref: `#/components/schemas/${name}_values` } } } }, responses: writeResponses(201) } } : {}),
    };
    paths[`/api/${t.key}/{id}`] = {
      get: { operationId: `get_${t.key}`, summary: `${t.name}: ein Eintrag`, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Eintrag', content: rec }, 404: err } },
      ...(write
        ? {
            patch: { operationId: `update_${t.key}`, summary: `${t.name}: ändern`, description: desc, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, { name: 'If-Match', in: 'header', schema: { type: 'integer' }, description: 'Erwartete Version' }, reason], requestBody: { required: true, content: { 'application/json': { schema: { $ref: `#/components/schemas/${name}_values` } } } }, responses: writeResponses(200) },
            delete: { operationId: `delete_${t.key}`, summary: `${t.name}: in den Papierkorb`, description: desc, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }, reason], responses: writeResponses(200) },
          }
        : {}),
    };
  }
  return {
    openapi: '3.1.0',
    info: { ...info, description: 'Lokale REST-API von CUONG OS über das Relay. Nur freigegebene Tabellen; Zugriff je Tabelle: lesen, Vorschläge mit Freigabe oder schreiben. Agenten nennen sich mit der Kopfzeile „X-Agent“.' },
    servers: [{ url: '/' }],
    security: [{ bearer: [] }],
    paths,
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
      schemas,
      responses: { Error: { description: 'Fehler', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } },
    },
  };
}
