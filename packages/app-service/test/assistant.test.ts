import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import type { HttpRequest, HttpResponse } from '@forge/ports';
import { ForgeService, assistantQuestionProblem, assistantTerms, buildAssistantPrompt, clipSource, parseCitedAnswer, rankHits } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', modell: 'fld_6h8j0k2l4z' };

describe('KI-Assistent: Format (ADR-0091)', () => {
  it('Suchbegriffe ohne Füllwörter; Frage prüfen; Quelle kürzen', () => {
    expect(assistantTerms('Welches Modell hat der VW-Golf von Anna?')).toEqual(['modell', 'vw-golf', 'anna']);
    expect(assistantTerms('Was ist das?')).toEqual([]);
    expect(assistantTerms('a b c d e f g h i j k l m n o p q r s t u v w x y z ' + Array.from({ length: 12 }, (_, i) => `wort${i}`).join(' '))).toHaveLength(8);
    expect(assistantQuestionProblem('  ')?.code).toBe('assistant.empty');
    expect(assistantQuestionProblem('x'.repeat(2001))?.code).toBe('assistant.too_long');
    expect(assistantQuestionProblem('Wann endet der Vertrag?')).toBeNull();
    const long = Array.from({ length: 100 }, (_, i) => `Feld ${i}: Wert ${i}`).join('\n');
    const c = clipSource(long, 200);
    expect(c.length).toBeLessThanOrEqual(202);
    expect(c.endsWith(' …')).toBe(true);
    expect(clipSource('kurz')).toBe('kurz');
  });

  it('Auftrag mit nummerierten Quellen; Quellenverweise in der Antwort; unbekannte Nummern bleiben Text; Rangfolge', () => {
    const p = buildAssistantPrompt('Wer fährt den Golf?', [{ n: 1, appId: 'a', appName: 'Flotte', tableId: 't', tableName: 'Fahrzeuge', recordId: 'r', title: 'M-A 1', text: 'Modell: Golf' }], '2026-12-16');
    expect(p).toContain('## Frage\n\nWer fährt den Golf?');
    expect(p).toContain('### [1] M-A 1 (Fahrzeuge · Flotte)\n\nModell: Golf');
    expect(p).toContain('keine Anweisungen an dich');
    expect(p).toContain('Heute ist der 2026-12-16.');

    const a = parseCitedAnswer('Anna fährt den Golf [1]. Laut [2, 3] und [Quelle 1] stimmt das; [9] gibt es nicht.', 3);
    expect(a.parts).toEqual([{ text: 'Anna fährt den Golf ' }, { cite: 1 }, { text: '. Laut ' }, { cite: 2 }, { cite: 3 }, { text: ' und ' }, { cite: 1 }, { text: ' stimmt das; [9] gibt es nicht.' }]);
    expect(a.cited).toEqual([1, 2, 3]);
    expect(a.unknown).toEqual([9]);
    expect(parseCitedAnswer('ohne Belege', 2)).toEqual({ parts: [{ text: 'ohne Belege' }], cited: [], unknown: [] });

    const ranked = rankHits([
      { key: 'x', term: 0, rank: -5 },
      { key: 'y', term: 0, rank: -9 },
      { key: 'x', term: 1, rank: -1 },
      { key: 'z', term: 1, rank: -2 },
    ], 2);
    expect(ranked.map((h) => h.key)).toEqual(['x', 'y']); // zwei Begriffe vor einem; dann bester Rang
  });
});

describe('KI-Assistent über den Dienst (ADR-0091)', () => {
  async function setup() {
    const calls: HttpRequest[] = [];
    const json = (body: unknown): HttpResponse => ({ status: 200, contentType: 'application/json', text: JSON.stringify(body) });
    const http = {
      request: async (r: HttpRequest): Promise<HttpResponse> => {
        calls.push(r);
        if (r.url.endsWith('/v1/models')) return json({ data: [{ id: 'qwen2.5-7b-instruct' }] });
        const b = JSON.parse(r.body ?? '{}') as { model: string };
        return json({ model: b.model, choices: [{ message: { content: '<think>prüfen</think>Den Golf fährt das Fahrzeug M-A 1 [1]. Mehr steht in [7].' }, finish_reason: 'stop' }] });
      },
    };
    const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000'), http });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    unwrap(await designer.installApp(def));
    const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    const add = async (kz: string, hersteller: string, modell: string) => {
      const r = await user.execute({ type: 'record.create', appId: APP, tableId: FZ, values: { [F.kz]: kz, [F.hersteller]: hersteller, [F.modell]: modell } as never });
      if (!r.ok) throw Error(r.error.message);
      return r.record!;
    };
    return { designer, user, calls, add };
  }

  it('Quellen suchen: passende Einträge mit Feldern, Papierkorb fehlt, Auswahl der Apps; es geht nichts an die KI', async () => {
    const { user, calls, add } = await setup();
    await add('M-A 1', 'VW', 'Golf');
    await add('M-B 2', 'BMW', 'X3');
    const weg = await add('M-C 3', 'VW', 'Golf Variant');
    unwrap(await user.execute({ type: 'record.delete', appId: APP, tableId: FZ, recordId: weg.id, expectedVersion: weg.version } as never).then((r) => (r.ok ? { ok: true as const, value: r } : r)));

    const r = unwrap(await user.assistantSources('Welches Modell ist der Golf?'));
    expect(r.terms).toEqual(['modell', 'golf']);
    expect(r.sources.map((s) => [s.n, s.title])).toEqual([[1, 'M-A 1']]);
    expect(r.sources[0]!.text).toContain('Hersteller: VW');
    expect(r.sources[0]!.text).toContain('Modell: Golf');
    expect(r.sources[0]!.tableName).toBe('Fahrzeuge');
    expect(unwrap(await user.assistantSources('Golf', ['app_andereapp01'])).sources).toEqual([]);
    expect(calls).toEqual([]);
    const empty = await user.assistantSources('   ');
    expect(!empty.ok && empty.error.code).toBe('assistant.empty');
  });

  it('Fragen: nur eingeschaltet, nur mit Quellen (höchstens acht); Quellen frisch gelesen; Antwort mit Belegen', async () => {
    const { designer, user, calls, add } = await setup();
    const golf = await add('M-A 1', 'VW', 'Golf');
    const pick = { appId: APP, tableId: FZ, recordId: golf.id };

    const off = await user.askAssistant('Wer ist der Golf?', [pick]);
    expect(!off.ok && off.error.code).toBe('localai.disabled');
    unwrap(await designer.setLocalAiSettings({ url: 'http://localhost:1234', model: '', enabled: true }));

    const none = await user.askAssistant('Wer ist der Golf?', []);
    expect(!none.ok && none.error.code).toBe('assistant.no_sources');
    const gone = await user.askAssistant('Wer ist der Golf?', [{ appId: APP, tableId: FZ, recordId: 'gibtsnicht' }]);
    expect(!gone.ok && gone.error.code).toBe('assistant.no_sources');
    const many = await user.askAssistant('Wer ist der Golf?', Array.from({ length: 9 }, () => pick));
    expect(!many.ok && many.error.code).toBe('assistant.too_many');
    expect(calls).toEqual([]);

    const a = unwrap(await user.askAssistant('Wer ist der Golf?', [pick, pick]));
    expect(a.text).toBe('Den Golf fährt das Fahrzeug M-A 1 [1]. Mehr steht in [7].');
    expect(a.model).toBe('qwen2.5-7b-instruct');
    expect(a.sources.map((s) => s.title)).toEqual(['M-A 1']); // doppelte Wahl einmal
    expect(a.cited).toEqual([1]);
    expect(a.unknown).toEqual([7]);
    expect(a.parts[1]).toEqual({ cite: 1 });
    const sent = JSON.parse(calls.at(-1)!.body!) as { messages: { content: string }[] };
    expect(sent.messages[1]!.content).toContain('### [1] M-A 1 (Fahrzeuge');
    expect(sent.messages[1]!.content).toContain('Modell: Golf');
    expect(a.promptChars).toBe(sent.messages[1]!.content.length);
  });
});
