import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { readFileSync } from 'node:fs';
import { forgeSingleFile } from '../../tools/build/forge-single-file.ts';
import { embeddedSqliteWasm, patchSqliteAssetUrls } from '../../tools/build/sqlite-wasm-embed.ts';

const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version as string;

export default defineConfig({
  define: { __FORGE_VERSION__: JSON.stringify(version) },
  plugins: [patchSqliteAssetUrls(), embeddedSqliteWasm(new URL('.', import.meta.url).pathname), viteSingleFile({ removeViteModuleLoader: true }), forgeSingleFile({ fileName: 'cuong-os.html' })],
  // Klassischer Worker: Modul-Worker aus Blob-URLs werden z. B. unter file:// blockiert (Spike S6, B2).
  worker: { format: 'iife', plugins: () => [patchSqliteAssetUrls()] },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    modulePreload: { polyfill: false },
    reportCompressedSize: false,
  },
});
