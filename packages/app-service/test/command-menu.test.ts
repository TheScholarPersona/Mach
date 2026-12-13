import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { AppDefinition } from '@forge/definition';
import { ForgeService, foldText, parseQuickCreate, rankCommands, rankQuickTargets, rememberCommand, scoreCommand, type CommandItem } from '../src/index.ts';

const items: CommandItem[] = [
  { id: 'place:settings', label: 'Daten & Sicherung', group: 'place', keywords: ['backup', 'datenbank'] },
  { id: 'place:health', label: 'Systemzustand', group: 'place' },
  { id: 'cmd:backup', label: 'Backup erstellen', group: 'command', keywords: ['sichern'] },
  { id: 'table:a:t1', label: 'Aufgaben', group: 'table', hint: 'Projekte' },
  { id: 'table:a:t2', label: 'Größenangaben', group: 'table', hint: 'Lager' },
  { id: 'cmd:sync', label: 'Jetzt abgleichen', group: 'command', keywords: ['synchronisieren', 'sync'] },
];

describe('Befehlsmenü: Treffer und Rangfolge (ADR-0084)', () => {
  it('Faltung: Groß/klein, Umlaute und ß spielen keine Rolle', () => {
    expect(foldText('Größe Übersicht')).toBe('grosse ubersicht');
    expect(rankCommands(items, 'grossen').map((i) => i.id)).toEqual(['table:a:t2']);
    expect(rankCommands(items, 'GRÖSS').map((i) => i.id)).toEqual(['table:a:t2']);
  });

  it('Wortanfang vor Wortmitte; Suchwörter und Zusatz zählen; jedes Wort muss passen', () => {
    expect(rankCommands(items, 'backup').map((i) => i.id)).toEqual(['cmd:backup', 'place:settings']);
    expect(rankCommands(items, 'sync').map((i) => i.id)).toEqual(['cmd:sync']);
    expect(rankCommands(items, 'aufgaben projekte').map((i) => i.id)).toEqual(['table:a:t1']);
    expect(rankCommands(items, 'aufgaben lager')).toEqual([]);
    expect(scoreCommand('zustand', items[1]!)).toBeGreaterThan(0);
    expect(scoreCommand('xyz', items[1]!)).toBeNull();
  });

  it('ohne Eingabe: zuletzt Benutztes zuerst; mit Eingabe gibt es bei Gleichstand den Ausschlag', () => {
    const recent = rememberCommand(rememberCommand([], 'cmd:sync'), 'place:health');
    expect(recent).toEqual(['place:health', 'cmd:sync']);
    expect(rankCommands(items, '', recent).slice(0, 3).map((i) => i.id)).toEqual(['place:health', 'cmd:sync', 'place:settings']);
    const twins: CommandItem[] = [
      { id: 'x', label: 'Notizen', group: 'table', hint: 'A' },
      { id: 'y', label: 'Notizen', group: 'table', hint: 'B' },
    ];
    expect(rankCommands(twins, 'notiz', ['y']).map((i) => i.id)).toEqual(['y', 'x']);
    expect(rememberCommand(['a', 'b', 'c'], 'b', 2)).toEqual(['b', 'a']);
  });

  it('Schnellanlage erkennen: „+ Titel“ und „+ Ziel: Titel“', () => {
    expect(parseQuickCreate('Steuer')).toBeNull();
    expect(parseQuickCreate('+ Steuer machen')).toEqual({ title: 'Steuer machen', target: null });
    expect(parseQuickCreate('+aufg: Steuer machen')).toEqual({ title: 'Steuer machen', target: 'aufg' });
    expect(parseQuickCreate('+ Termin 10:30')).toEqual({ title: 'Termin 10:30', target: null });
    expect(parseQuickCreate('+ ')).toEqual({ title: '', target: null });
    expect(parseQuickCreate('+ Aufgaben: ')).toEqual({ title: '', target: 'aufgaben' });
    const targets = [
      { id: 'table:a:t1', label: 'Aufgaben', hint: 'Projekte' },
      { id: 'table:b:t9', label: 'Kontakte', hint: 'CRM' },
    ];
    expect(rankQuickTargets(targets, null, ['table:b:t9']).map((t) => t.id)).toEqual(['table:b:t9', 'table:a:t1']);
    expect(rankQuickTargets(targets, 'aufg').map((t) => t.id)).toEqual(['table:a:t1']);
    expect(rankQuickTargets(targets, 'crm').map((t) => t.id)).toEqual(['table:b:t9']);
  });
});

describe('Befehlsmenü: Ziele und Schnellanlage im Dienst (ADR-0084)', () => {
  it('Schnellanlage nur mit Titel, als gewöhnliche Änderung mit Rückgängig; Pflichtfelder → quick.needs_form', async () => {
    const ws = unwrap(await openWorkspace(await createMemoryStorage()));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const designer = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const user = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    const def: AppDefinition = JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));
    unwrap(await designer.installApp(def));
    const appId = def.app.id;
    const [fz, halter] = def.tables;

    const targets = await user.commandTargets();
    expect(targets).toHaveLength(1);
    expect(targets[0]!.tables.map((t) => [t.name, t.quick])).toEqual([
      ['Fahrzeuge', false],
      ['Halter', true],
    ]);

    const created = unwrap(await user.quickCreate(appId, halter!.id, '  Erika Mustermann  '));
    const rec = await user.getRecord(appId, halter!.id, created.recordId);
    expect(rec?.values[halter!.primaryFieldId]).toBe('Erika Mustermann');
    unwrap(await user.undo(created.txId));
    expect(await user.getRecord(appId, halter!.id, created.recordId)).toBeNull();

    const needs = await user.quickCreate(appId, fz!.id, 'HH-X 1');
    expect(!needs.ok && needs.error.code).toBe('quick.needs_form');
    expect(!needs.ok && needs.error.message).toContain('Hersteller');
    const empty = await user.quickCreate(appId, halter!.id, '   ');
    expect(!empty.ok && empty.error.code).toBe('quick.empty');
    const missing = await user.quickCreate(appId, 'tbl_gibtsnicht00', 'x');
    expect(!missing.ok && missing.error.code).toBe('quick.not_found');
  });
});
