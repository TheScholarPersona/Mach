/**
 * UUIDv7 (RFC 9562) für Datensatz-IDs (ADR-0006): zeitlich sortierbar, ohne Koordination eindeutig.
 * Monoton innerhalb eines Generators (Methode 1: 12-Bit-Zähler in rand_a, bei Überlauf nächste Millisekunde).
 */
import type { Clock, RandomSource } from './env.ts';
import { cryptoRandom, systemClock } from './env.ts';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuidV7(value: unknown): value is string {
  return typeof value === 'string' && UUID_V7.test(value);
}

export function uuidV7Timestamp(uuid: string): number {
  return parseInt(uuid.slice(0, 8) + uuid.slice(9, 13), 16);
}

export class UuidV7Generator {
  private lastMs = -1;
  private counter = 0;

  constructor(
    private readonly clock: Clock = systemClock,
    private readonly random: RandomSource = cryptoRandom,
  ) {}

  next(): string {
    let ms = Math.max(this.clock.nowMs(), this.lastMs);
    if (ms === this.lastMs) {
      this.counter++;
      if (this.counter > 0xfff) {
        ms = this.lastMs + 1;
        this.counter = this.random.bytes(1)[0]! & 0x7f;
      }
    } else {
      // Startwert in der unteren Hälfte, damit viele Folge-IDs in derselben Millisekunde Platz haben.
      const r = this.random.bytes(2);
      this.counter = ((r[0]! << 8) | r[1]!) & 0x7ff;
    }
    this.lastMs = ms;

    const rnd = this.random.bytes(8);
    const b = new Uint8Array(16);
    let t = ms;
    for (let i = 5; i >= 0; i--) {
      b[i] = t % 256;
      t = Math.floor(t / 256);
    }
    b[6] = 0x70 | ((this.counter >> 8) & 0x0f);
    b[7] = this.counter & 0xff;
    b[8] = 0x80 | (rnd[0]! & 0x3f);
    for (let i = 9; i < 16; i++) b[i] = rnd[i - 8]!;

    const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
}
