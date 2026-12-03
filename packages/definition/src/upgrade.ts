/**
 * Formatmigrationen (M2, docs/architecture/08-migrationen.md §2): reine Funktionen vN → vN+1.
 * Upgrader werden NIE entfernt. Für jede Version liegen Fixtures in packages/definition/test/fixtures/vN/.
 */
import { err, forgeError, ok, type Result } from '@forge/foundation';

export const CURRENT_FORMAT_VERSION = 1;

/** Schlüssel = Ausgangsversion. Beispiel für später: `1: (d) => ({ ...d, formatVersion: 2, … })`. */
export const UPGRADERS: Readonly<Record<number, (def: Record<string, unknown>) => Record<string, unknown>>> = {};

export interface UpgradeResult {
  definition: Record<string, unknown>;
  fromVersion: number;
}

export function upgradeDefinition(raw: unknown): Result<UpgradeResult> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return err(forgeError('definition.not_object', 'Definition muss ein JSON-Objekt sein'));
  const d = raw as Record<string, unknown>;
  if (d.format !== 'forge.app') return err(forgeError('definition.format', 'Keine CUONG-OS-App-Definition (format ≠ "forge.app")'));
  const v = d.formatVersion;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) return err(forgeError('definition.format_version', 'formatVersion fehlt oder ist ungültig'));
  if (v > CURRENT_FORMAT_VERSION) {
    return err(forgeError('definition.format_too_new', `Formatversion ${v} ist neuer als diese Runtime (${CURRENT_FORMAT_VERSION}). Nur lesend öffnen und CUONG OS aktualisieren.`));
  }
  let cur = structuredClone(d);
  for (let from = v; from < CURRENT_FORMAT_VERSION; from++) {
    const up = UPGRADERS[from];
    if (!up) return err(forgeError('definition.upgrader_missing', `Kein Upgrader für Formatversion ${from}`));
    cur = up(cur);
  }
  return ok({ definition: cur, fromVersion: v });
}
