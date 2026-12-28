// Typen für Tests in packages/app-service (das Programm selbst ist reines JavaScript ohne Abhängigkeiten).
import type { Server } from 'node:http';
export interface BridgeItem { id: string; listId: string; title: string; notes: string; location: string; allDay: boolean; start: string | null; end: string | null; done: boolean; priority: number; modified: string; recurring: boolean; locked: boolean }
export class MemoryStore {
  constructor(lists?: Record<'event' | 'reminder', { id: string; title: string; writable: boolean }[]>, now?: () => number);
  access: Record<'event' | 'reminder', string>;
  put(kind: 'event' | 'reminder', listId: string, item: Partial<BridgeItem>, id?: string): BridgeItem;
  remove(id: string): void;
  get(id: string): BridgeItem | null;
  all(kind: 'event' | 'reminder', listId: string): BridgeItem[];
}
export function createAppleBridge(opts: { token: string; store: unknown }): Server;
