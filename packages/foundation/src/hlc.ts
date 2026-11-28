/**
 * Hybride logische Uhr (ADR-0010, docs/architecture/06-persistenz-und-synchronisation.md §2).
 * Format: `<ms, 13 Ziffern>-<Zähler, 4 hex>-<Geräte-ID>`; lexikografisch = zeitlich sortierbar.
 */
import type { Clock } from './env.ts';
import { systemClock } from './env.ts';
import { err, forgeError, ok, type Result } from './result.ts';

export interface HlcTimestamp {
  ms: number;
  counter: number;
  node: string;
}

const MAX_COUNTER = 0xffff;
const HLC_PATTERN = /^(\d{13})-([0-9a-f]{4})-([a-z]{3}_[0-9a-z]{10,26})$/;
/** Fremde Zeitstempel, die mehr als diese Spanne in der Zukunft liegen, werden abgelehnt. */
export const DEFAULT_MAX_DRIFT_MS = 24 * 60 * 60 * 1000;

export function formatHlc(t: HlcTimestamp): string {
  return `${String(t.ms).padStart(13, '0')}-${t.counter.toString(16).padStart(4, '0')}-${t.node}`;
}

export function parseHlc(s: string): Result<HlcTimestamp> {
  const m = HLC_PATTERN.exec(s);
  if (!m) return err(forgeError('hlc.invalid', `Ungültiger HLC-Zeitstempel: ${s}`));
  return ok({ ms: Number(m[1]), counter: parseInt(m[2]!, 16), node: m[3]! });
}

export function compareHlc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export class HybridLogicalClock {
  private last: HlcTimestamp;

  constructor(
    readonly node: string,
    private readonly clock: Clock = systemClock,
    private readonly maxDriftMs = DEFAULT_MAX_DRIFT_MS,
    initial?: string,
  ) {
    this.last = { ms: 0, counter: 0, node };
    if (initial) {
      const p = parseHlc(initial);
      if (p.ok) this.last = { ms: p.value.ms, counter: p.value.counter, node };
    }
  }

  /** Zeitstempel für ein lokales Ereignis. */
  now(): string {
    const phys = this.clock.nowMs();
    if (phys > this.last.ms) this.last = { ms: phys, counter: 0, node: this.node };
    else this.bump();
    return formatHlc(this.last);
  }

  /** Verarbeitet einen empfangenen Zeitstempel und liefert den nächsten lokalen. */
  receive(remote: string): Result<string> {
    const p = parseHlc(remote);
    if (!p.ok) return p;
    const r = p.value;
    const phys = this.clock.nowMs();
    if (r.ms - phys > this.maxDriftMs) {
      return err(forgeError('hlc.drift', 'Fremder Zeitstempel liegt zu weit in der Zukunft', { details: { remote, phys } }));
    }
    const ms = Math.max(phys, this.last.ms, r.ms);
    let counter: number;
    if (ms === this.last.ms && ms === r.ms) counter = Math.max(this.last.counter, r.counter) + 1;
    else if (ms === this.last.ms) counter = this.last.counter + 1;
    else if (ms === r.ms) counter = r.counter + 1;
    else counter = 0;
    this.last = counter > MAX_COUNTER ? { ms: ms + 1, counter: 0, node: this.node } : { ms, counter, node: this.node };
    return ok(formatHlc(this.last));
  }

  private bump(): void {
    if (this.last.counter >= MAX_COUNTER) this.last = { ms: this.last.ms + 1, counter: 0, node: this.node };
    else this.last = { ...this.last, counter: this.last.counter + 1 };
  }
}
