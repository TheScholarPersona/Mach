// Lasttest „Alltag“: mehrere Apps, langes Journal, viele offene Aufgaben – misst die Aufrufe, die beim Öffnen der Seiten laufen.
//   FORGE_BENCH=1 pnpm vitest run --reporter=verbose packages/app-service/test/everyday.bench.test.ts
// Mit FORGE_BENCH_OUT=<Datei> entsteht zusätzlich ein Backup mit denselben Daten, um die Oberfläche im Browser zu messen.
// Nur auf Anforderung, nicht in `verify`. Ergebnisse stehen in docs/benchmarks.md (Node, SQLite im Arbeitsspeicher).
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import { openWorkspace } from '@forge/data-engine';
import type { SqlTx, StoragePort } from '@forge/ports';
import type { AppDefinition } from '@forge/definition';
import { ForgeService } from '../src/index.ts';

const RUN = process.env.FORGE_BENCH === '1';
const FACTOR = Number(process.env.FORGE_BENCH_FACTOR ?? 1);
const TEMPLATES = new URL('../../../schema/templates/', import.meta.url);

/** Zählt Transaktionen und Anweisungen, ohne das Verhalten zu ändern. */
function counting(inner: StoragePort) {
  const n = { tx: 0, sql: 0 };
  const storage = new Proxy(inner, {
    get(target, key) {
      if (key === 'transaction') {
        return <T>(fn: (tx: SqlTx) => Promise<T>, mode?: 'read' | 'write') => {
          n.tx++;
          return target.transaction((tx) => fn({ run: (s, p) => (n.sql++, tx.run(s, p)), all: (s, p) => (n.sql++, tx.all(s, p)) } as SqlTx), mode);
        };
      }
      const v = Reflect.get(target, key) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
  return { storage, n };
}

describe.skipIf(!RUN)('Lasttest „Alltag“', () => {
  it('Aufrufe der Seiten bei neun Apps, rund 28 500 Einträgen und langem Journal', async () => {
    const { storage, n } = counting(await createMemoryStorage());
    const ws = unwrap(await openWorkspace(storage));
    const svc = new ForgeService(ws, { forgeVersion: '0.0.0', openTempStorage: () => createMemoryStorage('wsp_tmp0000000') });
    const ds = svc.session({ actor: 'user:local', role: 'designer', origin: 'ui' });
    const rt = svc.session({ actor: 'user:local', role: 'user', origin: 'ui' });
    const apps: Record<string, { id: string; def: AppDefinition }> = {};
    for (const f of readdirSync(TEMPLATES).filter((x) => x.endsWith('.json'))) {
      const r = unwrap(await ds.installTemplate(JSON.parse(readFileSync(new URL(f, TEMPLATES), 'utf8')), { withData: true }));
      apps[f.split('.')[0]!] = { id: r.appId, def: await rt.getDefinition(r.appId) };
    }
    const table = (app: string, key: string) => apps[app]!.def.tables.find((t) => t.key === key)!;
    const field = (app: string, t: string, key: string) => table(app, t).fields.find((f) => f.key === key)!;
    const choices = (app: string, t: string, key: string) => (field(app, t, key).options?.choices ?? []).map((c) => c.label);
    const day = (i: number) => new Date(Date.now() + ((i % 400) - 200) * 86_400_000).toISOString().slice(0, 10);
    const add = async (app: string, t: string, rows: Record<string, unknown>[]) => {
      const r = unwrap(await rt.importData(apps[app]!.id, rows, { mode: 'add', target: table(app, t).id }));
      expect(r.executed, JSON.stringify(r.tables[0]?.errors.slice(0, 2))).toBe(true);
    };
    const many = (c: number, f: (i: number) => Record<string, unknown>) => Array.from({ length: Math.round(c * FACTOR) }, (_, i) => f(i));
    const art = choices('haushaltsbuch', 'buchungen', 'art');
    const kat = choices('haushaltsbuch', 'buchungen', 'kategorie');
    await add('haushaltsbuch', 'buchungen', many(18_000, (i) => ({ titel: `Buchung ${i}`, betrag: `${i % 900}.${String(i % 100).padStart(2, '0')}`, datum: day(i), art: art[i % art.length], kategorie: kat[i % kat.length] })));
    const st = choices('aufgaben', 'aufgaben', 'status');
    await add('aufgaben', 'aufgaben', many(5_000, (i) => ({ titel: `Aufgabe ${i}`, status: st[i % 7 === 0 ? 0 : st.length - 1], faellig: i % 9 ? day(i) : null })));
    await add('lifeos', 'aufgaben', many(2_000, (i) => ({ titel: `Life ${i}`, faellig_am: day(i), erledigt: i % 5 !== 0 })));
    await add('wiki', 'seiten', many(1_500, (i) => ({ titel: `Seite ${i}`, inhalt: `Text zu Thema ${i} mit [[Seite ${(i * 7) % 1500}]] und [[Seite ${(i * 13) % 1500}]].` })));
    await add('crm', 'kontakte', many(2_000, (i) => ({ name: `Kontakt ${i}` })));
    // Langes Journal: Buchungen mehrfach ändern
    const bt = table('haushaltsbuch', 'buchungen');
    const ids = (await rt.query(apps.haushaltsbuch!.id, { tableId: bt.id, limit: 5_000 })).records.map((r) => r.id);
    for (let i = 0; i < Math.round(8 * FACTOR); i++) unwrap(await rt.bulkEdit(apps.haushaltsbuch!.id, bt.id, ids, { kind: 'set', fieldId: field('haushaltsbuch', 'buchungen', 'notiz').id, value: `Stand ${i}` }));
    const due = (await rt.dueCandidates()).flatMap((a) => a.tables.map((t) => t.suggestion)).filter((s) => [table('aufgaben', 'aufgaben').id, table('lifeos', 'aufgaben').id].includes(s.tableId));
    unwrap(await rt.updateNexusSettings({ due }));
    unwrap(await rt.toggleFavorite({ kind: 'table', appId: apps.aufgaben!.id, tableId: table('aufgaben', 'aufgaben').id }));

    if (process.env.FORGE_BENCH_OUT) writeFileSync(process.env.FORGE_BENCH_OUT, (await rt.createBackup()).bytes);

    const today = new Date().toISOString().slice(0, 10);
    const task = (await rt.tasks()).items[0]!;
    const rows: string[] = [];
    const time = async (name: string, fn: () => Promise<unknown>) => {
      const runs: number[] = [];
      await fn(); // Aufwärmen
      const before = { ...n };
      for (let i = 0; i < 5; i++) {
        const s = performance.now();
        await fn();
        runs.push(performance.now() - s);
      }
      runs.sort((a, b) => a - b);
      rows.push(`  ${name.padEnd(46)} ${runs[2]!.toFixed(1).padStart(8)} ms  ${String(Math.round((n.tx - before.tx) / 5)).padStart(4)} Tx  ${String(Math.round((n.sql - before.sql) / 5)).padStart(4)} SQL`);
    };
    await time('App-Liste (listApps)', () => rt.listApps());
    await time('Seitenleiste (Vorschläge, Apps, Einst., HTML)', async () => [await rt.listProposals({ pendingOnly: true }), await rt.listApps(), await rt.settings(), await rt.listHtmlApps()]);
    await time('Startseite: Nexus', () => rt.nexus(8));
    await time('Startseite: Fällig', () => rt.dueItems(7));
    await time('Startseite: Favoriten', () => rt.favorites());
    await time('Startseite: Skyline', () => rt.skyline());
    await time('Startseite: alle Aufrufe', async () => [await rt.settings(), await rt.nexus(8), await rt.skyline(), await rt.favorites(), await rt.dueItems(7), await rt.dueCandidates(), await rt.nexusSettings(), await rt.automationNotices(), await rt.automationApprovals()]);
    await time('Aufgaben', () => rt.tasks());
    await time('Planung (Woche)', () => rt.planning(today, 7));
    await time('Kalender (42 Tage)', () => rt.calendarEvents(today, new Date(Date.now() + 41 * 86_400_000).toISOString().slice(0, 10)));
    await time('Dokumente', () => rt.documents({}));
    await time('Zeitstrahl', () => rt.timeline({}));
    await time('Befehlsmenü: Ziele', () => rt.commandTargets());
    await time('Suche über alle Apps', () => rt.searchAll('Seite 12', 5));
    await time('Liste: erste Seite (500)', () => rt.query(apps.haushaltsbuch!.id, { tableId: bt.id, limit: 500, orderBy: [{ fieldId: field('haushaltsbuch', 'buchungen', 'datum').id, dir: 'desc' }] }));
    await time('Life-OS-Cockpit', () => rt.lifeOs(apps.lifeos!.id));
    await time('Systemzustand', () => rt.systemHealth({ persistent: true, opfsPresent: true, selfTestFailures: [] } as never));
    await time('Rückverweise (Wiki)', async () => rt.wikiBacklinks(apps.wiki!.id, table('wiki', 'seiten').id, (await rt.query(apps.wiki!.id, { tableId: table('wiki', 'seiten').id, limit: 1 })).records[0]!.id));
    let v = 0;
    await time('Aufgabe ändern (Command)', async () => {
      const cur = (await rt.getRecord(task.appId, task.tableId, task.recordId))!;
      const t = apps.aufgaben!.id === task.appId ? table('aufgaben', 'aufgaben') : table('lifeos', 'aufgaben');
      const r = await rt.execute({ type: 'record.update', appId: task.appId, tableId: task.tableId, recordId: task.recordId, patch: { [t.primaryFieldId]: `Titel ${v++}` }, expectedVersion: cur.version });
      if (!r.ok) throw new Error(r.error.message);
    });
    const journal = (await rt.storageInfo()).journalEntries;
    console.log(`\nLasttest „Alltag“: ${Object.keys(apps).length} Apps, Journal ${journal.toLocaleString('de-DE')} Einträge (Median aus 5 Läufen)\n${rows.join('\n')}\n`);
  }, 600_000);
});
