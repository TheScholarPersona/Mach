import { describe, expect, it } from 'vitest';
import { activateDatabase, addDatabase, databaseFileName, databaseLocations, newDatabaseId, parseRegistry, removeDatabase, renameDatabase, serializeRegistry, DEFAULT_DATABASE_ID } from '../src/index.ts';

// Mehrere Datenbanken (ADR-0061): Verzeichnis, Namen, Speicherorte nur aus der ID
const NOW = '2026-12-07T10:00:00.000Z';
const ID = 'db_abcdefghij';

describe('Verzeichnis der Datenbanken (ADR-0061)', () => {
  it('ohne oder mit beschädigtem Verzeichnis gilt die bisherige Datenbank mit unveränderten Speicherorten', () => {
    for (const text of [null, '', '{', '[]', '{"version":2}']) {
      const r = parseRegistry(text, NOW);
      expect([r.active, r.databases.map((d) => [d.id, d.name])]).toEqual([DEFAULT_DATABASE_ID, [[DEFAULT_DATABASE_ID, 'Meine Daten']]]);
    }
    expect(databaseLocations(DEFAULT_DATABASE_ID)).toEqual({ file: 'forge-workspace', blobs: 'forge-blobs', snapshots: 'forge-snapshots' });
    expect(databaseLocations(ID)).toEqual({ file: ID, blobs: `forge-blobs-${ID}`, snapshots: `forge-snapshots-${ID}` });
    // Unbekannte, doppelte und fremde Einträge werden übergangen; unbekannte aktive → die erste
    const odd = parseRegistry(JSON.stringify({ version: 1, active: '../x', databases: [{ id: ID, name: ' Firma ' }, { id: ID, name: 'doppelt' }, { id: '../etc', name: 'böse' }] }), NOW);
    expect([odd.active, odd.databases.map((d) => d.id + ':' + d.name)]).toEqual([DEFAULT_DATABASE_ID, ['forge-workspace:Meine Daten', `${ID}:Firma`]]);
  });

  it('anlegen, umbenennen, wechseln, löschen – mit eindeutigen Namen; die geöffnete und die letzte bleiben', () => {
    let reg = parseRegistry(null, NOW);
    const a = addDatabase(reg, { id: ID, name: '  Firma   GmbH ', now: NOW });
    expect(a.ok && a.value.databases[1]!.name).toBe('Firma GmbH');
    reg = a.ok ? a.value : reg;
    const dup = addDatabase(reg, { id: 'db_0123456789', name: 'firma gmbh', now: NOW });
    expect(!dup.ok && dup.error.code).toBe('database.name_taken');
    const bad = addDatabase(reg, { id: 'forge-blobs', name: 'X', now: NOW });
    expect(!bad.ok && bad.error.code).toBe('database.id');
    expect((addDatabase(reg, { id: 'db_0123456789', name: '   ', now: NOW }) as { ok: boolean }).ok).toBe(false);
    const ren = renameDatabase(reg, ID, 'Firma');
    expect(ren.ok && ren.value.databases[1]!.name).toBe('Firma');
    reg = ren.ok ? ren.value : reg;
    const act = activateDatabase(reg, ID);
    expect(act.ok && act.value.active).toBe(ID);
    reg = act.ok ? act.value : reg;
    const open = removeDatabase(reg, ID);
    expect(!open.ok && open.error.code).toBe('database.active');
    const rm = removeDatabase(reg, DEFAULT_DATABASE_ID);
    expect(rm.ok && rm.value.databases.map((d) => d.id)).toEqual([ID]);
    const last = removeDatabase(rm.ok ? rm.value : reg, ID);
    expect(!last.ok && last.error.code).toBe('database.active');
    // Rundweg über die Datei
    expect(parseRegistry(serializeRegistry(reg), NOW)).toEqual(reg);
  });

  it('IDs nur aus Kleinbuchstaben und Ziffern; Dateiname beim Speichern trägt den Namen der Datenbank', () => {
    const id = newDatabaseId(new Uint8Array([0, 1, 2, 35, 36, 255, 100, 7, 8, 9]));
    expect(id).toMatch(/^db_[a-z0-9]{10}$/);
    expect(databaseFileName('Privat & Familie', 'forge-meine-daten-2026-12-07-10-15-00.forgebackup')).toBe('cuong-privat-familie-2026-12-07-10-15-00.forgebackup');
    expect(databaseFileName('Firma', 'forge-x-2026-12-07-10-15-00.forgebackup.age')).toBe('cuong-firma-2026-12-07-10-15-00.forgebackup.age');
    expect(databaseFileName('Firma', 'anders.zip')).toBe('anders.zip');
  });
});
