import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService, HANDOVER_AGENT, parseHandoverReply } from '../src/index.ts';

const APP = 'app_4f8k2m9q1x';
const FZ = 'tbl_8k2m4q7x1p';
const HA = 'tbl_1z3x5c7v9b';
const F = { kz: 'fld_9b1n3m5k7j', hersteller: 'fld_3n9v0r2k1a', preis: 'fld_7p1x5m8q2c', halter: 'fld_2a4s6d8f0g', bestand: 'fld_8u0i2o4p6a', km: 'fld_0q4w6e8r1t', kraftstoff: 'fld_5t7y9u1i3o', name: 'fld_7c9v1b3n5m' };
const example = (): AppDefinition => JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));

async function setup() {
  const ws = unwrap(await openWorkspace(await createMemoryStorage()));
  const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
  const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
  const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
  unwrap(await designer.installApp(example()));
  const add = async (tableId: string, values: Record<string, unknown>) => {
    const r = await designer.execute({ type: 'record.create', appId: APP, tableId, values: values as never });
    expect(r.ok).toBe(true);
    return r.ok ? r.record!.id : '';
  };
  await add(HA, { [F.name]: 'Erika Muster' });
  const vw = await add(FZ, { [F.kz]: 'B-AI 1', [F.hersteller]: 'VW', [F.km]: 150_000 });
  const kia = await add(FZ, { [F.kz]: 'B-AI 2', [F.hersteller]: 'Kia', [F.km]: 120_000 });
  return { designer, user, vw, kia };
}

const block = (changes: unknown[]) => `Hier meine Vorschläge:\n\n\`\`\`json\n${JSON.stringify({ cuong: 'aenderungen', aenderungen: changes }, null, 2)}\n\`\`\`\n\nViel Erfolg!`;

describe('AI Handover – Rückweg: Antwort lesen (ADR-0069)', () => {
  it('findet den JSON-Block im Fließtext, versteht deutsche und englische Schlüssel', () => {
    const r = parseHandoverReply(block([
      { aktion: 'anlegen', tabelle: 'Fahrzeuge', werte: { Kennzeichen: 'B-X 1' }, begruendung: 'fehlt' },
      { action: 'update', table: 'Fahrzeuge', id: 'abc', values: { Hersteller: 'Audi' } },
      { aktion: 'löschen', tabelle: 'Fahrzeuge', id: 'def' },
    ]));
    expect(r.problems).toEqual([]);
    expect(r.changes).toEqual([
      { index: 1, action: 'create', table: 'Fahrzeuge', values: { Kennzeichen: 'B-X 1' }, reason: 'fehlt' },
      { index: 2, action: 'update', table: 'Fahrzeuge', id: 'abc', values: { Hersteller: 'Audi' } },
      { index: 3, action: 'remove', table: 'Fahrzeuge', id: 'def' },
    ]);
  });

  it('ohne Codeblock: ganzer Text oder Bereich zwischen den Klammern; nackte Liste', () => {
    expect(parseHandoverReply('Antwort: {"aenderungen":[{"aktion":"loeschen","tabelle":"T","id":"1"}]} Ende').changes).toHaveLength(1);
    expect(parseHandoverReply('[{"aktion":"loeschen","tabelle":"T","id":"1"}]').changes).toHaveLength(1);
  });

  it('meldet fehlende Antwort, fehlendes JSON und fehlerhafte Positionen einzeln', () => {
    expect(parseHandoverReply('  ').problems[0]!.message).toContain('Antwort');
    expect(parseHandoverReply('Ich habe keine Änderungen.').problems[0]!.message).toContain('Kein JSON');
    const r = parseHandoverReply(block([{ aktion: 'umbauen', tabelle: 'T' }, { aktion: 'aendern', tabelle: 'T', werte: { a: 1 } }, { aktion: 'anlegen', tabelle: 'T' }, 'x', { aktion: 'loeschen', tabelle: 'T', id: '1' }]));
    expect(r.changes.map((c) => c.index)).toEqual([5]);
    expect(r.problems.map((p) => p.index)).toEqual([1, 2, 3, 4]);
    expect(r.problems[1]!.message).toBe('ID des Eintrags fehlt');
  });

  it('liest höchstens 100 Änderungen', () => {
    const r = parseHandoverReply(block(Array.from({ length: 101 }, (_, i) => ({ aktion: 'loeschen', tabelle: 'T', id: String(i) }))));
    expect(r.changes).toHaveLength(100);
    expect(r.problems[0]).toEqual({ index: null, message: 'Höchstens 100 Änderungen – die übrigen 1 wurden nicht gelesen' });
  });
});

describe('AI Handover – Rückweg im Dokument und im Dienst (ADR-0069)', () => {
  it('Abschnitt „Änderungen zurückgeben“ nur auf Wunsch; dann mit IDs in den Daten (Tabelle und Abschnitte)', async () => {
    const { designer, vw } = await setup();
    const plain = await designer.handover(APP, { name: 'Ohne', tables: [{ tableId: FZ }] });
    expect(plain.markdown).not.toContain('Änderungen zurückgeben');
    expect(plain.markdown).not.toContain(vw);
    const table = await designer.handover(APP, { name: 'Mit', tables: [{ tableId: FZ }], sections: { changes: true } });
    expect(table.markdown).toContain('## Änderungen zurückgeben');
    expect(table.markdown).toContain('"cuong": "aenderungen"');
    expect(table.markdown).toContain(`| ${vw} | B-AI 1 |`);
    expect(table.markdown).toContain('Änderbar sind: „Fahrzeuge“ (Kennzeichen, Hersteller');
    expect(table.markdown).not.toMatch(/Änderbar sind:[^\n]*Kaufpreis je km/);
    const sections = await designer.handover(APP, { name: 'Mit', tables: [{ tableId: FZ }], sections: { changes: true }, layout: 'sections' });
    expect(sections.markdown).toContain(`- **ID:** ${vw}`);
  });

  it('[regel] prüft jede Änderung gegen die App, ohne etwas zu ändern', async () => {
    const { user, vw } = await setup();
    const r = unwrap(await user.handoverReply(APP, block([
      { aktion: 'anlegen', tabelle: 'fahrzeuge', werte: { Kennzeichen: 'B-AI 9', Hersteller: 'Opel', Kaufpreis: '12.500,00', Kraftstoff: 'Diesel', Halter: 'Erika Muster' }, begruendung: 'neu gekauft' },
      { aktion: 'aendern', tabelle: 'Fahrzeuge', id: vw, werte: { Kilometerstand: 151000 } },
      { aktion: 'anlegen', tabelle: 'Autos', werte: { Kennzeichen: 'X' } },
      { aktion: 'aendern', tabelle: 'Fahrzeuge', id: 'gibt-es-nicht', werte: { Hersteller: 'X' } },
      { aktion: 'aendern', tabelle: 'Fahrzeuge', id: vw, werte: { Farbe: 'rot' } },
      { aktion: 'aendern', tabelle: 'Fahrzeuge', id: vw, werte: { Kraftstoff: 'Wasserstoff' } },
      { aktion: 'anlegen', tabelle: 'Fahrzeuge', werte: { Kennzeichen: 'B-AI 8' } },
      { aktion: 'anlegen', tabelle: 'Fahrzeuge', werte: { Kennzeichen: 'B-AI 7', Hersteller: 'VW', Halter: 'Max Mustermann' } },
    ]), 'check'));
    expect(r.problems).toEqual([]);
    expect(r.items.map((i) => i.ok)).toEqual([true, true, false, false, false, false, false, false]);
    expect(r.items[0]).toMatchObject({ action: 'create', tableId: FZ, tableName: 'Fahrzeuge', reason: 'neu gekauft' });
    expect(r.items[0]!.values!.Halter).not.toBe('Erika Muster'); // Name → ID
    expect(r.items[1]).toMatchObject({ action: 'update', recordId: vw, recordLabel: 'B-AI 1' });
    expect(r.items[2]!.message).toBe('Tabelle „Autos“ gibt es in dieser App nicht');
    expect(r.items[3]!.message).toBe('Eintrag gibt-es-nicht gibt es in „Fahrzeuge“ nicht');
    expect(r.items[4]!.message).toContain('Unbekanntes Feld „Farbe“');
    expect(r.items.map((i) => i.code)).toEqual([undefined, undefined, 'handover.reply_table', 'record.not_found', 'bridge.field', 'bridge.choice', 'record.invalid', 'bridge.value']);
    expect(r.items[5]!.message).toContain('ist keine Auswahl');
    expect(r.items[6]!.message).toContain('Hersteller');
    expect(r.items[7]!.message).toBe('„Halter“: „Max Mustermann“ gibt es in „Halter“ nicht');
    expect(await user.listProposals()).toEqual([]);
  });

  it('„propose“ legt die gültigen als offene Vorschläge an – in der Reihenfolge der Antwort', async () => {
    const { user, vw, kia } = await setup();
    const r = unwrap(await user.handoverReply(APP, block([
      { aktion: 'aendern', tabelle: 'Fahrzeuge', id: vw, werte: { Hersteller: 'Volkswagen' } },
      { aktion: 'loeschen', tabelle: 'Fahrzeuge', id: kia, begruendung: 'verkauft' },
      { aktion: 'anlegen', tabelle: 'Autos', werte: { Kennzeichen: 'X' } },
    ]), 'propose'));
    expect(r.items.map((i) => i.status)).toEqual(['pending', 'pending', undefined]);
    const list = await user.listProposals();
    expect(list.map((p) => [p.agent, p.method, p.status, p.recordLabel])).toEqual([[HANDOVER_AGENT, 'update', 'pending', 'B-AI 1'], [HANDOVER_AGENT, 'remove', 'pending', 'B-AI 2']]);
    expect((await user.getRecord(APP, FZ, vw))!.values[F.hersteller]).toBe('VW');
  });

  it('„only“ übernimmt nur die gewählten Positionen', async () => {
    const { user, vw, kia } = await setup();
    const r = unwrap(await user.handoverReply(APP, block([
      { aktion: 'aendern', tabelle: 'Fahrzeuge', id: vw, werte: { Hersteller: 'Volkswagen' } },
      { aktion: 'loeschen', tabelle: 'Fahrzeuge', id: kia },
    ]), 'apply', { only: [2] }));
    expect(r.items.map((i) => [i.index, i.status])).toEqual([[2, 'approved']]);
    expect((await user.getRecord(APP, FZ, vw))!.values[F.hersteller]).toBe('VW');
  });

  it('„apply“ führt die gültigen sofort aus – mit Journal und Rückgängig', async () => {
    const { user, vw, kia } = await setup();
    const r = unwrap(await user.handoverReply(APP, block([
      { aktion: 'aendern', tabelle: 'Fahrzeuge', id: vw, werte: { Hersteller: 'Volkswagen', Kilometerstand: '151.000' } },
      { aktion: 'loeschen', tabelle: 'Fahrzeuge', id: kia },
      { aktion: 'anlegen', tabelle: 'Fahrzeuge', werte: { Kennzeichen: 'B-AI 9', Hersteller: 'Opel', Halter: 'erika muster' } },
    ]), 'apply'));
    expect(r.items.map((i) => i.status)).toEqual(['approved', 'approved', 'approved']);
    const car = (await user.getRecord(APP, FZ, vw))!;
    expect([car.values[F.hersteller], car.values[F.km]]).toEqual(['Volkswagen', 150_000 + 1000]);
    expect(await user.getRecord(APP, FZ, kia)).toBeNull();
    const all = (await user.query(APP, { tableId: FZ })).records;
    expect(all.map((x) => x.values[F.kz]).sort()).toEqual(['B-AI 1', 'B-AI 9']);
    const history = await user.recordHistory(APP, FZ, vw);
    expect(JSON.stringify(history)).toContain(`api:${HANDOVER_AGENT}`);
    for (const i of [...r.items].reverse()) expect((await user.undo(i.txId!)).ok).toBe(true);
    expect((await user.getRecord(APP, FZ, vw))!.values[F.hersteller]).toBe('VW');
    expect(await user.getRecord(APP, FZ, kia)).not.toBeNull();
  });
});
