/**
 * Reihenfolge gleichzeitiger Aufrufe (ADR-0113). Im Browser gibt es einen Bediener, auf dem Server mehrere Geräte zugleich.
 * Einträge schützt die Versionsprüfung des Kerns. Zwei Fälle deckt sie nicht ab:
 *  1. Einstellungen werden gelesen, geändert und ganz zurückgeschrieben → nacheinander.
 *  2. Wechsel und Wiederherstellen tauschen die Datenbank aus → warten auf laufende Aufrufe und halten neue so lange an.
 */
import type { ForgeApi } from '@forge/rpc';

const SETTINGS: ReadonlySet<keyof ForgeApi> = new Set<keyof ForgeApi>([
  'createDatabase', 'renameDatabase', 'deleteDatabase', 'openDatabaseFromBackup', 'updateNexusSettings', 'toggleFavorite', 'setPlanFocus', 'setPlanBlock', 'setGoalSources',
  'setOnboardingDismissed', 'markNoticesRead', 'decideProposal', 'setNetworkAllow', 'saveConnection', 'deleteConnection', 'setSyncSettings', 'setAppleSettings', 'disconnectApple',
  'setLocalAiSettings', 'setRestApiSettings', 'setBackupProtection', 'saveTemplate', 'deleteTemplate', 'saveHandovers', 'saveDraft', 'discardDraft', 'publish', 'saveHtmlState',
]);
const EXCLUSIVE: ReadonlySet<keyof ForgeApi> = new Set<keyof ForgeApi>(['switchDatabase', 'restoreBackup', 'restoreSnapshot']);

export class Gate {
  private active = 0;
  private idle: (() => void) | null = null;
  private exclusive: Promise<unknown> | null = null;
  private settings: Promise<unknown> = Promise.resolve();

  /** `maxWaitMs`: So lange wartet ein Wechsel höchstens, z. B. auf die Antwort einer lokalen KI. */
  constructor(private readonly maxWaitMs = 10_000) {}

  /** `start` läuft erst, wenn kein Wechsel (mehr) läuft – Prüfungen des Zustands gehören dort hinein. */
  async run<T>(method: string, start: () => Promise<T>): Promise<T> {
    while (this.exclusive) await this.exclusive.catch(() => {});
    if (EXCLUSIVE.has(method as keyof ForgeApi)) {
      const p = this.drained().then(start);
      this.exclusive = p;
      try {
        return await p;
      } finally {
        this.exclusive = null;
      }
    }
    this.active++;
    try {
      if (!SETTINGS.has(method as keyof ForgeApi)) return await start();
      const p = this.settings.then(start, start);
      this.settings = p.catch(() => {});
      return await p;
    } finally {
      if (--this.active === 0) this.idle?.();
    }
  }

  private async drained(): Promise<void> {
    if (!this.active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([new Promise<void>((r) => (this.idle = r)), new Promise<void>((r) => (timer = setTimeout(r, this.maxWaitMs)))]);
    clearTimeout(timer);
    this.idle = null;
  }
}
