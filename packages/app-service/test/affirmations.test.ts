import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import { validateDefinition } from '@forge/definition';
import { startDraft } from '@forge/studio-core';
import { ForgeService, affirmationsView, cardText, pickDayCard, type AffirmationCard, type CardDraw } from '../src/index.ts';

// Affirmationen im Life-OS-Cockpit (ADR-0103)
const card = (id: string, more: Partial<AffirmationCard> = {}): AffirmationCard => ({ id, text: `Text ${id}`, english: null, vietnamese: null, category: 'Ruhe & Präsenz', active: true, ...more });
const draw = (id: string, date: string, cardId: string, day = true, createdAt = `${date}T08:00:00Z`): CardDraw => ({ id, date, text: `Text ${cardId}`, card: cardId, day, language: 'Deutsch', createdAt });

async function setup() {
  let now = Date.parse('2026-12-26T08:00:00Z');
  const ws = unwrap(await openWorkspace(await createMemoryStorage(), { clock: { nowMs: () => (now += 5) } }));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  const template = JSON.parse(readFileSync(new URL('../../../schema/templates/lifeos.forgetemplate.json', import.meta.url), 'utf8'));
  const { appId } = unwrap(await designer.installTemplate(template, { withData: true }));
  return { designer, user, appId, nextDay: () => (now += 86_400_000) };
}

describe('Affirmationen: Auswertung (ADR-0103)', () => {
  it('Auswahl: jede aktive Karte kommt einmal, bevor sich eine wiederholt; inaktive nie', () => {
    const cards = [card('a'), card('b'), card('c'), card('x', { active: false })];
    const draws: CardDraw[] = [];
    for (let i = 0; i < 9; i++) draws.push(draw(`d${i}`, `2026-12-0${i + 1}`, pickDayCard(cards, draws, (n) => (i * 7) % n)!.id));
    for (let r = 0; r < 3; r++) expect(new Set(draws.slice(r * 3, r * 3 + 3).map((d) => d.card))).toEqual(new Set(['a', 'b', 'c']));
    expect(pickDayCard([card('x', { active: false })], [], () => 0)).toBeNull();
  });

  it('Ansicht: zuerst gezogene Tageskarte gilt; Verlauf neueste zuerst, höchstens fünf; Übersetzung mit Rückfall auf Deutsch', () => {
    const today = '2026-12-26';
    const draws = [draw('spät', today, 'b', true, `${today}T09:00:00Z`), draw('früh', today, 'a'), ...[1, 2, 3, 4, 5, 6].map((n) => draw(`g${n}`, `2026-12-1${n}`, 'a', false))];
    const v = affirmationsView([card('a'), card('b')], draws, today);
    expect(v.today).toEqual({ id: 'früh', text: 'Text a', category: 'Ruhe & Präsenz' });
    expect(v.recent.map((r) => r.id)).toEqual(['spät', 'g6', 'g5', 'g4', 'g3']);
    expect(affirmationsView([], [], today).state).toBe('empty');
    expect([cardText(card('a', { english: 'Calm' }), 'Englisch'), cardText(card('a'), 'Vietnamesisch')]).toEqual(['Calm', 'Text a']);
  });
});

describe('Affirmationen: Dienst (ADR-0103)', () => {
  it('Einrichten: nur Designer, rein additiv, wiederholbar; Studio-Entwurf und fremde Tabelle „Affirmationen“ sperren', async () => {
    const { designer, user, appId } = await setup();
    expect(unwrap(await user.lifeOs(appId)).affirmations.state).toBe('missing');
    expect((await user.lifeOsSetupAffirmations(appId)).ok).toBe(false);
    const before = await user.getDefinition(appId);
    unwrap(await designer.saveDraft(appId, startDraft(before)));
    const open = await designer.lifeOsSetupAffirmations(appId);
    expect(!open.ok && open.error.code).toBe('lifeos.draft_open');
    unwrap(await designer.discardDraft(appId));
    unwrap(await designer.lifeOsSetupAffirmations(appId));
    const after = await user.getDefinition(appId);
    expect(validateDefinition(after).issues).toEqual([]);
    expect(after.tables.slice(0, before.tables.length)).toEqual(before.tables);
    expect(after.tables.slice(before.tables.length).map((t) => t.key)).toEqual(['affirmationen', 'gezogene_karten']);
    unwrap(await designer.lifeOsSetupAffirmations(appId));
    expect((await user.getDefinition(appId)).app.revision).toBe(after.app.revision);
    expect(unwrap(await user.lifeOs(appId)).affirmations.state).toBe('empty');
    // Umgebaute Tabelle: verständliche Ablehnung statt doppelter Tabelle
    const d = startDraft(after);
    const cards = d.tables.find((t) => t.key === 'affirmationen')!;
    cards.fields.find((f) => f.key === 'englisch')!.archived = true;
    unwrap(await designer.saveDraft(appId, d));
    const plan = unwrap(await designer.planPublish(appId));
    unwrap(await designer.publish(appId, { expectedDefinitionHash: plan.definitionHash, confirmedSteps: plan.steps.map((s) => s.id) }));
    const taken = await designer.lifeOsSetupAffirmations(appId);
    expect(!taken.ok && taken.error.code).toBe('lifeos.affirmations_taken');
  });

  it('Tageskarte: eine je Tag, am nächsten Tag eine andere; Rückgängig; Karten-Seite zieht über window.forge mit; Löschen einer Karte lässt den Verlauf stehen', async () => {
    const { designer, user, appId, nextDay } = await setup();
    const none = await user.lifeOsDrawCard(appId);
    expect(!none.ok && none.error.code).toBe('lifeos.no_affirmations');
    unwrap(await designer.lifeOsSetupAffirmations(appId));
    const empty = await user.lifeOsDrawCard(appId);
    expect(!empty.ok && empty.error.code).toBe('lifeos.no_cards');
    const { id } = unwrap(await designer.importHtmlApp({ bytes: new TextEncoder().encode('<!doctype html><title>Affirmationen</title><p>x</p>') }));
    unwrap(await designer.embedHtmlApp(id, { appId }));
    const call = async <T>(c: unknown) => unwrap(await designer.htmlBridge(id, c)) as T;
    for (const [nummer, affirmation, englisch] of [[1, 'Ruhe', 'Calm'], [2, 'Mut', 'Courage']]) await call({ method: 'create', table: 'affirmationen', values: { nummer, affirmation, englisch, kategorie: 'Ruhe & Präsenz' } });
    const first = unwrap(await user.lifeOsDrawCard(appId));
    expect(unwrap(await user.lifeOsDrawCard(appId))).toEqual({ text: first.text, txId: null });
    expect(unwrap(await user.lifeOs(appId)).affirmations.today).toMatchObject({ text: first.text, category: 'Ruhe & Präsenz' });
    unwrap(await user.undo(first.txId!));
    expect(unwrap(await user.lifeOs(appId)).affirmations).toMatchObject({ state: 'ready', today: null });
    // Die Karten-Seite zieht auf Englisch; das Cockpit zeigt genau diese Karte und bleibt bei der Sprache
    const cards = (await call<{ records: { id: string; values: { englisch: string } }[] }>({ method: 'list', table: 'affirmationen' })).records;
    const calm = cards.find((c) => c.values.englisch === 'Calm')!;
    const datum = '2026-12-26';
    await call({ method: 'create', table: 'gezogene_karten', values: { affirmation: 'Calm', datum, karte: calm.id, art: 'Tageskarte', sprache: 'Englisch' } });
    expect((await call<{ total: number }>({ method: 'list', table: 'gezogene_karten', options: { filter: { datum, art: 'Tageskarte' } } })).total).toBe(1);
    expect(unwrap(await user.lifeOs(appId)).affirmations.today!.text).toBe('Calm');
    nextDay();
    expect(unwrap(await user.lifeOsDrawCard(appId)).text).toBe('Courage');
    await call({ method: 'remove', table: 'affirmationen', id: calm.id });
    expect(unwrap(await user.lifeOs(appId)).affirmations.recent.map((r) => r.text)).toEqual(['Calm']);
  });
});
