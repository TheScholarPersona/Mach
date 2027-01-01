import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version as string;

/** Eine Datei ohne weitere Abhängigkeiten: dist/cuong-os-server.mjs (ADR-0113). */
export default defineConfig({
  define: { __FORGE_VERSION__: JSON.stringify(version) },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: 'src/main.ts',
    target: 'node22',
    outDir: 'dist',
    emptyOutDir: true,
    minify: false,
    rollupOptions: { output: { entryFileNames: 'cuong-os-server.mjs', format: 'es', inlineDynamicImports: true } },
  },
});
