/**
 * Lokale KI über eine OpenAI-kompatible Schnittstelle (ADR-0076), z. B. LM Studio (http://localhost:1234) oder Ollama
 * (http://localhost:11434). Reine Funktionen: Adresse normalisieren, Anfrage bauen, Antworten lesen. Den Netzaufruf macht
 * der Dienst über den HTTP-Port; der Kern kennt kein fetch.
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';

export interface LocalAiSettings {
  /** Ursprung des Servers, z. B. http://localhost:1234 (ohne /v1). */
  url: string;
  /** Modellkennung; leer = das erste Modell, das der Server meldet. */
  model: string;
  enabled: boolean;
}

export const LOCAL_AI_DEFAULT: LocalAiSettings = { url: 'http://localhost:1234', model: '', enabled: false };

/** Höchstdauer einer Antwort: lokale Modelle brauchen für lange Handover oft Minuten. */
export const LOCAL_AI_TIMEOUT_MS = 10 * 60_000;

export const LOCAL_AI_SYSTEM_PROMPT =
  'Du bist ein sorgfältiger Assistent für die Daten in CUONG OS. Antworte in der Sprache des Auftrags und halte dich genau an das verlangte Antwortformat. Erfinde keine Einträge, Felder oder Werte.';

/** Adresse des Servers: nur http(s), Pfad „/v1“ oder abschließender Schrägstrich wird entfernt. */
export function normalizeAiUrl(input: string): string | null {
  let u: URL;
  try {
    u = new URL(String(input ?? '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password || u.search || u.hash) return null;
  const path = u.pathname.replace(/\/+$/, '');
  if (path !== '' && path !== '/v1') return null;
  return u.origin;
}

export const modelsUrl = (origin: string): string => `${origin}/v1/models`;
export const chatUrl = (origin: string): string => `${origin}/v1/chat/completions`;

/** Rumpf einer Chat-Anfrage (ohne Streaming; niedrige Temperatur für formtreue Antworten). */
export function chatRequestBody(model: string, prompt: string): string {
  return JSON.stringify({
    model,
    messages: [
      { role: 'system', content: LOCAL_AI_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
    stream: false,
  });
}

/** Modellliste aus `GET /v1/models` (`{ data: [{ id }] }`); Einbettungsmodelle werden ausgelassen. */
export function parseModels(json: unknown): Result<string[]> {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return err(forgeError('localai.format', 'Der Server liefert keine Modellliste (erwartet wird eine OpenAI-kompatible Schnittstelle)'));
  const ids = data
    .map((m) => (m && typeof (m as { id?: unknown }).id === 'string' ? (m as { id: string }).id : ''))
    .filter((id) => id && !/embed/i.test(id));
  return ok([...new Set(ids)]);
}

export interface LocalAiAnswer {
  text: string;
  model: string;
  /** Länge in Token laut Server, falls gemeldet. */
  promptTokens: number | null;
  completionTokens: number | null;
  /** Antwort wurde wegen der Längengrenze abgeschnitten. */
  truncated: boolean;
}

/** Denkschritte von Reasoning-Modellen (`<think>…</think>`) gehören nicht zur Antwort. */
export function stripReasoning(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>\s*/gi, '').replace(/^[\s\S]*?<\/think>\s*/i, '').trim();
}

/** Antwort aus `POST /v1/chat/completions` lesen; Fehlermeldungen des Servers werden durchgereicht. */
export function parseChatResponse(json: unknown, fallbackModel: string): Result<LocalAiAnswer> {
  const j = (json ?? {}) as { error?: unknown; choices?: unknown; model?: unknown; usage?: { prompt_tokens?: unknown; completion_tokens?: unknown } };
  if (j.error) {
    const msg = typeof j.error === 'string' ? j.error : typeof (j.error as { message?: unknown }).message === 'string' ? (j.error as { message: string }).message : JSON.stringify(j.error);
    return err(forgeError('localai.server', `Die lokale KI meldet: ${msg.slice(0, 300)}`));
  }
  const first = Array.isArray(j.choices) ? (j.choices[0] as { message?: { content?: unknown }; finish_reason?: unknown } | undefined) : undefined;
  const content = first?.message?.content;
  if (typeof content !== 'string') return err(forgeError('localai.format', 'Die Antwort enthält keinen Text (erwartet wird choices[0].message.content)'));
  const text = stripReasoning(content);
  if (!text) return err(forgeError('localai.empty', 'Die lokale KI hat eine leere Antwort geliefert'));
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return ok({
    text,
    model: typeof j.model === 'string' && j.model ? j.model : fallbackModel,
    promptTokens: num(j.usage?.prompt_tokens),
    completionTokens: num(j.usage?.completion_tokens),
    truncated: first?.finish_reason === 'length',
  });
}

/** Fehlertext aus einer Antwort mit Status ≥ 400 (OpenAI-Form `{ error: { message } }` oder roher Text). */
export function serverErrorMessage(status: number, text: string): string {
  try {
    const j = JSON.parse(text) as { error?: unknown };
    const e = j.error;
    const m = typeof e === 'string' ? e : e && typeof (e as { message?: unknown }).message === 'string' ? (e as { message: string }).message : '';
    if (m) return `Die lokale KI antwortet mit ${status}: ${m.slice(0, 300)}`;
  } catch {
    /* kein JSON */
  }
  return `Die lokale KI antwortet mit ${status}: ${text.slice(0, 200)}`;
}
