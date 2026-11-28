// Baut beide Varianten: mit CSP (Produktvariante) und ohne CSP (nur Diagnose).
import { build } from 'vite';
for (const csp of ['1', '0']) {
  process.env.SPIKE_CSP = csp;
  await build({ configFile: new URL('../vite.config.ts', import.meta.url).pathname, logLevel: 'warn' });
}
