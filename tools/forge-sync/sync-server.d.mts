// Typen des Sync-Servers für Tests in TypeScript (ADR-0082).
import type { Server } from 'node:http';
export declare const SYNC_PROTOCOL: number;
export declare function createSyncServer(opts: { token: string; dataDir: string }): Server;
export declare const TOKEN_FILE: string;
export declare function loadOrCreateToken(dataDir: string, env?: Record<string, string | undefined>): Promise<{ token: string; source: 'env' | 'file' | 'new' }>;
