import { describe, expect, it } from 'vitest';
import { unwrap } from '@forge/foundation';
import { columnName, createApp, loadActiveApp, tableName } from '../src/index.ts';
import { ACTOR, exampleDefinition, freshWorkspace } from './helpers.ts';

describe('App anlegen (DDL)', () => {
  it('erzeugt STRICT-Tabellen mit Spalten nur für gespeicherte Felder', async () => {
    const ws = await freshWorkspace();
    const def = exampleDefinition();
    const app = unwrap(await createApp(ws, def, { actor: ACTOR }));
    expect(app.revision).toBe(3);
    const info = await ws.storage.transaction(async (tx) => ({
      cols: await tx.all<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info(?)`, [tableName('tbl_8k2m4q7x1p')]),
      strict: await tx.all<{ strict: number }>(`SELECT strict FROM pragma_table_list WHERE name = ?`, [tableName('tbl_8k2m4q7x1p')]),
      halter: await tx.all<{ name: string }>(`SELECT name FROM pragma_table_info(?)`, [tableName('tbl_1z3x5c7v9b')]),
      fks: await tx.all<{ table: string; from: string }>(`SELECT "table", "from" FROM pragma_foreign_key_list(?)`, [tableName('tbl_8k2m4q7x1p')]),
      indexes: await tx.all<{ name: string }>(`SELECT name FROM pragma_index_list(?)`, [tableName('tbl_8k2m4q7x1p')]),
    }), 'read');
    const byName = Object.fromEntries(info.cols.map((c) => [c.name, c.type]));
    expect(info.strict[0]!.strict).toBe(1);
    expect(byName[columnName('fld_7p1x5m8q2c')]).toBe('INTEGER'); // Kaufpreis in Cent
    expect(byName[columnName('fld_5t7y9u1i3o')]).toBe('TEXT'); // Kraftstoff (Options-ID)
    expect(byName[columnName('fld_4d6f8g0h2j')]).toBeUndefined(); // Formel: keine Spalte
    expect(byName[columnName('fld_6k8l0z2x4c')]).toBeUndefined(); // created_at: Systemspalte
    expect(info.halter.map((c) => c.name)).not.toContain(columnName('fld_9n1m3q5w7e')); // Rückwärtsfeld: keine Spalte
    expect(info.fks).toEqual([{ table: tableName('tbl_1z3x5c7v9b'), from: columnName('fld_2a4s6d8f0g') }]);
    expect(info.indexes.map((i) => i.name).sort()).toEqual(['i_tbl_8k2m4q7x1p__alive', 'r_fld_2a4s6d8f0g', 'sqlite_autoindex_t_tbl_8k2m4q7x1p_1', 'u_fld_9b1n3m5k7j', 'x_idx_1m3n5b7v9c'].sort());
  });

  it('erzeugt lesbare Views und protokolliert die Veröffentlichung', async () => {
    const ws = await freshWorkspace();
    unwrap(await createApp(ws, exampleDefinition(), { actor: ACTOR }));
    const r = await ws.storage.transaction(async (tx) => ({
      views: await tx.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'view' ORDER BY name"),
      cols: await tx.all<{ name: string }>("SELECT name FROM pragma_table_info('v_fahrzeugverwaltung__fahrzeuge')"),
      journal: await tx.all<{ kind: string; app_id: string; actor: string }>('SELECT kind, app_id, actor FROM _forge_journal'),
      revision: await tx.all<{ status: string; source: string }>('SELECT status, source FROM _forge_app_revision'),
    }), 'read');
    expect(r.views.map((v) => v.name)).toEqual(['v_fahrzeugverwaltung__fahrzeuge', 'v_fahrzeugverwaltung__halter']);
    expect(r.cols.map((c) => c.name)).toEqual(['_id', '_created_at', '_updated_at', '_version', 'kennzeichen', 'hersteller', 'modell', 'kaufpreis', 'kaufdatum', 'kilometerstand', 'kraftstoff', 'aktiv', 'halter', 'erstellt']);
    expect(r.journal).toEqual([{ kind: 'definition.publish', app_id: 'app_4f8k2m9q1x', actor: ACTOR }]);
    expect(r.revision).toEqual([{ status: 'published', source: 'studio' }]);
  });

  it('lehnt ungültige, doppelte und app-übergreifende Definitionen ab – ohne Teiländerungen', async () => {
    const ws = await freshWorkspace();
    const invalid = exampleDefinition();
    invalid.tables[0]!.primaryFieldId = 'fld_gibtesnicht01';
    const r1 = await createApp(ws, invalid, { actor: ACTOR });
    expect(!r1.ok && r1.error.code).toBe('publish.invalid');
    unwrap(await createApp(ws, exampleDefinition(), { actor: ACTOR }));
    const r2 = await createApp(ws, exampleDefinition(), { actor: ACTOR });
    expect(!r2.ok && r2.error.code).toBe('publish.app_exists');
    const n = await ws.storage.transaction((tx) => tx.all<{ n: number }>("SELECT count(*) AS n FROM sqlite_schema WHERE type = 'table' AND name LIKE 't\\_%' ESCAPE '\\'"), 'read');
    expect(n[0]!.n).toBe(2);
  });

  it('übersteht Bezeichnungen mit Anführungszeichen in der View', async () => {
    const ws = await freshWorkspace();
    const def = exampleDefinition();
    def.tables[0]!.fields.find((f) => f.key === 'kraftstoff')!.options!.choices![0]!.label = `Super' OR 1=1; DROP TABLE x; --`;
    unwrap(await createApp(ws, def, { actor: ACTOR }));
    const model = unwrap(await loadActiveApp(ws, 'app_4f8k2m9q1x'));
    expect(model.def.app.revision).toBe(3);
  });
});
