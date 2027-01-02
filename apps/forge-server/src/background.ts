/**
 * Arbeit ohne geöffnete Seite (ADR-0115): zu jeder vollen Minute Mitteilungen, alle fünf Minuten der Abgleich mit Apple.
 * Zeitgesteuerte Automationen stößt der Kern selbst an, tägliche Backups der Datenordner (ADR-0113).
 */
import type { DataFolder } from './data.ts';
import type { Gate } from './gate.ts';
import type { Notifier, NotifierOptions } from './notifier.ts';

const MINUTE = 60_000;
const APPLE_EVERY_MS = 5 * MINUTE;

/** Was der geöffnete Datenbestand gerade zu melden hat – mit den Rechten, die die Person auch in der Oberfläche hat. */
export const dueFrom =
  (data: DataFolder, gate: Gate): NotifierOptions['due'] =>
  (settings, since, known) =>
    gate.run('dueNotifications', async () => {
      await data.core.open();
      return data.core.service().session({ actor: 'user:local', role: 'user', origin: 'ui' }).dueNotifications(settings, since, known);
    });

export class Background {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastApple = 0;
  /** Laufende Arbeiten; dieselbe startet nicht ein zweites Mal. */
  private readonly running = new Map<string, Promise<void>>();

  constructor(
    private readonly data: DataFolder,
    private readonly gate: Gate,
    private readonly notifier: Notifier,
    private readonly now: () => number = Date.now,
  ) {}

  start(): void {
    // Jedes Mal neu ausgerichtet, damit „15 Minuten vorher“ auch nach einem Ruhezustand des Rechners stimmt
    this.timer = setTimeout(() => {
      this.start();
      void this.tick();
    }, MINUTE - (this.now() % MINUTE) + 50);
    this.timer.unref();
  }

  /** Stößt fällige Arbeiten nebeneinander an: Ein langsamer Abgleich hält keine Mitteilung auf. Endet, wenn alle fertig sind. */
  async tick(): Promise<void> {
    this.run('mitteilungen', () => this.notifier.tick());
    if (this.now() - this.lastApple >= APPLE_EVERY_MS - 10_000) {
      this.lastApple = this.now();
      this.run('apple', () => this.apple());
    }
    await Promise.all(this.running.values());
  }

  private run(name: string, work: () => Promise<void>): void {
    if (this.running.has(name)) return;
    const p = work()
      .catch((e: unknown) => console.error(`Hintergrund (${name}): ${(e as Error)?.message ?? e}`))
      .finally(() => this.running.delete(name));
    this.running.set(name, p);
  }

  /** Ergebnis und Fehler hält der Kern fest; sie stehen wie bisher unter „Integrationen“. */
  private async apple(): Promise<void> {
    await this.gate.run('appleSync', async () => {
      await this.data.core.open();
      const s = await this.data.core.api.appleSettings();
      if (s.enabled && s.hasToken && s.links.length) await this.data.core.api.appleSync();
    });
  }

  /** Hält die Uhr an und wartet kurz auf Laufendes, bevor die Datenbank schließt. */
  async stop(maxWaitMs = 3_000): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    let limit: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([Promise.all(this.running.values()), new Promise((r) => (limit = setTimeout(r, maxWaitMs)))]);
    clearTimeout(limit);
  }
}
