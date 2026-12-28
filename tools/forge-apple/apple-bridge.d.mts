// Typen für Tests in packages/app-service (das Programm selbst ist reines JavaScript ohne Abhängigkeiten).
import type { Server } from 'node:http';
export interface BridgeItem { id: string; listId: string; title: string; notes: string; location: string; allDay: boolean; start: string | null; end: string | null; done: boolean; priority: number; modified: string; recurring: boolean; locked: boolean; given?: string; family?: string; company?: string; phone?: string; email?: string; birthday?: string | null }
export class MemoryStore {
  constructor(lists?: Record<'event' | 'reminder' | 'contact', { id: string; title: string; writable: boolean }[]>, now?: () => number);
  access: Record<'event' | 'reminder' | 'contact', string>;
  put(kind: 'event' | 'reminder' | 'contact', listId: string, item: Partial<BridgeItem>, id?: string): BridgeItem;
  remove(id: string): void;
  get(id: string): BridgeItem | null;
  all(kind: 'event' | 'reminder' | 'contact', listId: string): BridgeItem[];
}
export function createAppleBridge(opts: { token: string; store: unknown }): Server;
