/**
 * Zugriff auf Zeit und Zufall nur über diese Schnittstellen, damit der Kern deterministisch testbar bleibt.
 * Die Ports-Schicht exportiert sie als ClockPort und RandomPort.
 */
export interface Clock {
  /** Millisekunden seit 1970-01-01T00:00:00Z. */
  nowMs(): number;
}

export interface RandomSource {
  /** Kryptografisch sichere Zufallsbytes. */
  bytes(n: number): Uint8Array;
}

export const systemClock: Clock = { nowMs: () => Date.now() };

/** Web-Crypto ist in Browsern, Workern und Node ≥ 19 als globalThis.crypto verfügbar (Web-Standard, keine Browser-API). */
export const cryptoRandom: RandomSource = {
  bytes(n: number): Uint8Array {
    const out = new Uint8Array(n);
    globalThis.crypto.getRandomValues(out);
    return out;
  },
};
