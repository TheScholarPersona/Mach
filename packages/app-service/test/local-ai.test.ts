import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { HttpRequest, HttpResponse } from '@forge/ports';
import { ForgeService } from '../src/index.ts';
import { chatRequestBody, normalizeAiUrl, parseChatResponse, parseModels, serverErrorMessage, stripReasoning } from '../src/local-ai.ts';

describe('Lokale KI: Format (ADR-0076)', () => {
  it('Adresse: Ursprung ohne /v1 und Schrägstrich; Pfade, Zugangsdaten und fremde Schemata abgelehnt', () => {
    expect(normalizeAiUrl('http://localhost:1234')).toBe('http://localhost:1234');
    expect(normalizeAiUrl(' http://localhost:1234/v1/ ')).toBe('http://localhost:1234');
    expect(normalizeAiUrl('http://127.0.0.1:11434/')).toBe('http://127.0.0.1:11434');
    for (const bad of ['', 'localhost:1234', 'ftp://localhost:1234', 'http://localhost:1234/api', 'http://u:p@localhost:1234', 'http://localhost:1234/?x=1', 'javascript:alert(1)']) expect(normalizeAiUrl(bad)).toBeNull();
  });

  it('Anfrage und Antworten: Systemhinweis, niedrige Temperatur, ohne Streaming; Modelle ohne Einbettung; Denkschritte entfernt; Fehler des Servers', () => {
    const body = JSON.parse(chatRequestBody('qwen2.5-7b-instruct', 'Hallo')) as { model: string; messages: { role: string; content: string }[]; temperature: number; stream: boolean };
    expect(body.model).toBe('qwen2.5-7b-instruct');
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(body.messages[1]!.content).toBe('Hallo');
    expect(body.temperature).toBe(0.2);
    expect(body.stream).toBe(false);

    expect(unwrap(parseModels({ data: [{ id: 'qwen2.5-7b-instruct' }, { id: 'text-embedding-nomic-embed-text-v1.5' }, { id: 'qwen2.5-7b-instruct' }, { x: 1 }] }))).toEqual(['qwen2.5-7b-instruct']);
    expect(parseModels({ models: [] }).ok).toBe(false);

    expect(stripReasoning('<think>erst überlegen\nlange</think>\n\nAntwort')).toBe('Antwort');
    expect(stripReasoning('Denkschritt ohne Anfang</think>Antwort')).toBe('Antwort');
    const a = unwrap(parseChatResponse({ model: 'm1', choices: [{ message: { content: '<think>x</think>Fertig' }, finish_reason: 'length' }], usage: { prompt_tokens: 120, completion_tokens: 30 } }, 'fallback'));
    expect(a).toEqual({ text: 'Fertig', model: 'm1', promptTokens: 120, completionTokens: 30, truncated: true });
    expect(unwrap(parseChatResponse({ choices: [{ message: { content: 'ok' } }] }, 'fallback')).model).toBe('fallback');
    const e = parseChatResponse({ error: { message: 'Model not loaded' } }, 'm');
    expect(!e.ok && e.error.message).toBe('Die lokale KI meldet: Model not loaded');
    expect(!parseChatResponse({ choices: [{ message: { content: '<think>nur</think>' } }] }, 'm').ok).toBe(true);
    expect(serverErrorMessage(400, JSON.stringify({ error: 'The number of tokens to keep from the initial prompt is greater than the context length' }))).toContain('context length');
  });
});

describe('Lokale KI über den Dienst (ADR-0076)', () => {
  async function setup(responder: (req: HttpRequest) => HttpResponse | Promise<HttpResponse>) {
    const calls: HttpRequest[] = [];
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000'), http: { request: async (r) => (calls.push(r), responder(r)) } });
    return { designer: svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' }), user: svc.session({ actor: 'user:local', role: 'user', origin: 'ui' }), calls };
  }
  const json = (body: unknown, status = 200): HttpResponse => ({ status, contentType: 'application/json', text: JSON.stringify(body) });
  const lmStudio = (req: HttpRequest): HttpResponse => {
    if (req.url.endsWith('/v1/models')) return json({ data: [{ id: 'qwen2.5-7b-instruct' }, { id: 'text-embedding-nomic' }] });
    const b = JSON.parse(req.body ?? '{}') as { model: string; messages: { content: string }[] };
    return json({ model: b.model, choices: [{ message: { content: `Antwort auf ${b.messages[1]!.content.length} Zeichen` }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 4 } });
  };

  it('Einstellungen: Standard LM Studio, nur Designer, nur freigegebene Adressen; Senden nur eingeschaltet, ohne Modell das erste gemeldete, lange Zeitgrenze', async () => {
    const { designer, user, calls } = await setup(lmStudio);
    expect(await user.localAiSettings()).toEqual({ url: 'http://localhost:1234', model: '', enabled: false });
    const off = await user.localAiChat('Hallo');
    expect(!off.ok && off.error.code).toBe('localai.disabled');
    expect((await user.setLocalAiSettings({ url: 'http://localhost:1234', model: '', enabled: true })).ok).toBe(false);
    const foreign = await designer.setLocalAiSettings({ url: 'https://api.example.org', model: '', enabled: true });
    expect(!foreign.ok && foreign.error.code).toBe('connection.not_allowed');
    expect(unwrap(await designer.setLocalAiSettings({ url: 'http://localhost:1234/v1', model: '', enabled: true }))).toEqual({ url: 'http://localhost:1234', model: '', enabled: true });

    expect(unwrap(await user.localAiModels())).toEqual(['qwen2.5-7b-instruct']);
    const a = unwrap(await user.localAiChat('Fasse zusammen'));
    expect(a.text).toBe('Antwort auf 14 Zeichen');
    expect(a.model).toBe('qwen2.5-7b-instruct');
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.url).toBe('http://localhost:1234/v1/chat/completions');
    expect(post.headers['content-type']).toBe('application/json');
    expect(post.timeoutMs).toBeGreaterThanOrEqual(300_000);

    unwrap(await designer.setLocalAiSettings({ url: 'http://127.0.0.1:1234', model: 'mein-modell', enabled: true }));
    expect(unwrap(await user.localAiChat('x')).model).toBe('mein-modell');
  });

  it('Fehler: Server nicht erreichbar mit Hinweis auf CORS, kein Modell geladen, Fehlermeldung des Servers wird gezeigt', async () => {
    const down = await setup(() => {
      throw new TypeError('Failed to fetch');
    });
    unwrap(await down.designer.setLocalAiSettings({ url: 'http://localhost:1234', model: 'm', enabled: true }));
    const e1 = await down.user.localAiChat('x');
    expect(!e1.ok && e1.error.message).toContain('Enable CORS');

    const empty = await setup(() => json({ data: [] }));
    unwrap(await empty.designer.setLocalAiSettings({ url: 'http://localhost:1234', model: '', enabled: true }));
    const e2 = await empty.user.localAiChat('x');
    expect(!e2.ok && e2.error.code).toBe('localai.no_model');

    const ctx = await setup(() => json({ error: 'The number of tokens to keep from the initial prompt is greater than the context length' }, 400));
    unwrap(await ctx.designer.setLocalAiSettings({ url: 'http://localhost:1234', model: 'm', enabled: true }));
    const e3 = await ctx.user.localAiChat('x');
    expect(!e3.ok && e3.error.message).toContain('context length');
  });
});
