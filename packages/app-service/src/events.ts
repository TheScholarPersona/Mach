/** Ereignisse NACH dem Commit, abgeleitet aus dem Journal der Transaktion (eine Quelle der Wahrheit). */
import type { StoredJournalEntry } from '@forge/data-engine';
import type { DomainEvent, EventFilter, Origin } from './types.ts';

const KIND_TO_TYPE: Record<string, DomainEvent['type'] | undefined> = {
  'record.insert': 'record.created',
  'record.update': 'record.updated',
  'record.delete': 'record.deleted',
  'record.restore': 'record.restored',
  'record.purge': 'record.purged',
  'definition.publish': 'definition.published',
};

export function eventsFromJournal(entries: readonly StoredJournalEntry[], origin: Origin): DomainEvent[] {
  const out: DomainEvent[] = [];
  for (const e of entries) {
    const type = KIND_TO_TYPE[e.kind];
    if (!type) continue;
    const meta = { eventVersion: 1 as const, opId: e.opId, cursor: String(e.seq), hlc: e.hlc, txId: e.txId, actor: e.actor, origin };
    if (type === 'definition.published') out.push({ ...meta, type, appId: e.appId!, revision: Number(e.payload.revision) });
    else {
      const values = e.payload.values as Record<string, unknown> | undefined;
      out.push({ ...meta, type, appId: e.appId!, tableId: e.tableId!, recordId: e.recordId!, ...(type === 'record.updated' && values ? { changedFields: Object.keys(values) } : {}) });
    }
  }
  return out;
}

export class EventBus {
  private readonly subs = new Set<{ filter: EventFilter; cb: (e: DomainEvent) => void }>();

  subscribe(filter: EventFilter, cb: (e: DomainEvent) => void): () => void {
    const s = { filter, cb };
    this.subs.add(s);
    return () => this.subs.delete(s);
  }

  publish(events: readonly DomainEvent[]): void {
    for (const e of events) {
      for (const { filter, cb } of this.subs) {
        if (filter.types && !filter.types.includes(e.type)) continue;
        if (filter.appId && 'appId' in e && e.appId !== filter.appId) continue;
        if (filter.tableId && 'tableId' in e && e.tableId !== filter.tableId) continue;
        try {
          cb(e);
        } catch {
          // Ein fehlerhafter Abonnent darf weder andere Abonnenten noch den Schreibvorgang beeinträchtigen.
        }
      }
    }
  }
}
