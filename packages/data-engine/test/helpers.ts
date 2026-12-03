import { readFileSync } from 'node:fs';
import { createMemoryStorage } from '@forge/adapter-sqlite-wasm';
import { unwrap } from '@forge/foundation';
import type { AppDefinition } from '@forge/definition';
import { openWorkspace, type Workspace } from '../src/index.ts';

export const exampleDefinition = (): AppDefinition =>
  JSON.parse(readFileSync(new URL('../../../schema/examples/fahrzeugverwaltung.forge.json', import.meta.url), 'utf8'));

export async function freshWorkspace(): Promise<Workspace> {
  return unwrap(await openWorkspace(await createMemoryStorage()));
}

export const ACTOR = 'user:local';
