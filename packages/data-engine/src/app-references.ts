import type { SqlTx } from '@forge/ports';
import { writeJournal, type WriteContext } from './journal.ts';

export interface ReferencePoint {
  appId: string;
  tableId: string;
  recordId: string;
  part?: string;
}

const key = (p: ReferencePoint) => JSON.stringify([p.appId, p.tableId, p.recordId]);
const point = (key: string, part: string): ReferencePoint => {
  const [appId, tableId, recordId] = JSON.parse(key) as string[];
  return { appId: appId!, tableId: tableId!, recordId: recordId!, ...(part ? { part } : {}) };
};

export async function readAppReferences(tx: SqlTx, p: ReferencePoint) {
  const k = key(p);
  const rows = await tx.all<{ source: string; source_part: string; target: string; target_part: string }>(
    'SELECT * FROM _forge_app_reference WHERE (source=? AND (? IS NULL OR source_part=?)) OR (target=? AND (? IS NULL OR target_part=?))',
    [k, p.part ?? null, p.part ?? '', k, p.part ?? null, p.part ?? ''],
  );
  return rows.map((r) => ({ source: point(r.source, r.source_part), target: point(r.target, r.target_part), incoming: r.target === k }));
}

export async function changeAppReference(tx: SqlTx, ctx: WriteContext, source: ReferencePoint, target: ReferencePoint, remove: boolean) {
  const values = [key(source), source.part ?? '', key(target), target.part ?? ''];
  const sql = remove
    ? 'DELETE FROM _forge_app_reference WHERE source=? AND source_part=? AND target=? AND target_part=?'
    : 'INSERT INTO _forge_app_reference(source,source_part,target,target_part) VALUES(?,?,?,?) ON CONFLICT DO NOTHING';
  const { changes } = await tx.run(sql, values);
  if (changes) await writeJournal(tx, ctx, { kind: remove ? 'reference.remove' : 'reference.add', payload: { source, target } });
}
