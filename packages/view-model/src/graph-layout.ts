/**
 * Kräftebasiertes Layout (Fruchterman–Reingold) für den Wissensgraph (Stufe G3).
 * Rein und deterministisch: gleiche Eingabe → gleiche Positionen (Start auf einer Spirale, kein Zufall).
 */

export interface LayoutOptions {
  /** Kantenlänge des quadratischen Zielbereichs. */
  size?: number;
  iterations?: number;
}

export interface Point {
  x: number;
  y: number;
}

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export function forceLayout(n: number, edges: readonly (readonly [number, number])[], opts: LayoutOptions = {}): Point[] {
  const size = opts.size ?? 1000;
  if (n <= 0) return [];
  if (n === 1) return [{ x: size / 2, y: size / 2 }];
  const iterations = opts.iterations ?? (n > 200 ? 150 : 250);
  const k = Math.sqrt((size * size) / n) * 0.75;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const r = (size / 2.2) * Math.sqrt((i + 0.5) / n);
    px[i] = Math.cos(i * GOLDEN) * r;
    py[i] = Math.sin(i * GOLDEN) * r;
  }
  const valid = edges.filter(([a, b]) => a !== b && a >= 0 && b >= 0 && a < n && b < n);
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  let temp = size / 8;
  const cool = temp / (iterations + 1);
  for (let it = 0; it < iterations; it++) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        let ex = px[i]! - px[j]!;
        let ey = py[i]! - py[j]!;
        let d2 = ex * ex + ey * ey;
        if (d2 < 1e-6) {
          // gleiche Position: deterministisch auseinanderschieben
          ex = ((i - j) % 7) + 0.5;
          ey = ((i + j) % 5) - 2.5;
          d2 = ex * ex + ey * ey;
        }
        const f = (k * k) / d2;
        dx[i]! += ex * f;
        dy[i]! += ey * f;
        dx[j]! -= ex * f;
        dy[j]! -= ey * f;
      }
    for (const [a, b] of valid) {
      const ex = px[a]! - px[b]!;
      const ey = py[a]! - py[b]!;
      const d = Math.sqrt(ex * ex + ey * ey) || 0.01;
      const f = d / k;
      dx[a]! -= ex * f;
      dy[a]! -= ey * f;
      dx[b]! += ex * f;
      dy[b]! += ey * f;
    }
    for (let i = 0; i < n; i++) {
      // Schwerkraft zur Mitte hält unverbundene Teile beisammen
      dx[i]! -= px[i]! * 0.06 * (k / 10);
      dy[i]! -= py[i]! * 0.06 * (k / 10);
      const d = Math.sqrt(dx[i]! * dx[i]! + dy[i]! * dy[i]!);
      if (d > 0) {
        const s = Math.min(d, temp) / d;
        px[i]! += dx[i]! * s;
        py[i]! += dy[i]! * s;
      }
    }
    temp -= cool;
  }
  // In den Zielbereich einpassen (Rand 5 %)
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, px[i]!);
    maxX = Math.max(maxX, px[i]!);
    minY = Math.min(minY, py[i]!);
    maxY = Math.max(maxY, py[i]!);
  }
  const span = Math.max(maxX - minX, maxY - minY, 1e-9);
  const scale = (size * 0.9) / span;
  const offX = (size - (maxX - minX) * scale) / 2;
  const offY = (size - (maxY - minY) * scale) / 2;
  return Array.from({ length: n }, (_, i) => ({ x: Math.round((offX + (px[i]! - minX) * scale) * 10) / 10, y: Math.round((offY + (py[i]! - minY) * scale) * 10) / 10 }));
}
