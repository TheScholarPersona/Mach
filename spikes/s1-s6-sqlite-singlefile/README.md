# Spike S1 · S3 · S6

Wegwerfcode zur Prüfung von SQLite-WASM + OPFS, Mehrfach-Tabs und Einzeldatei-Build.
Ergebnisse und Testanleitung: [`docs/spikes/S1-S3-S6-sqlite-opfs-singlefile.md`](../../docs/spikes/S1-S3-S6-sqlite-opfs-singlefile.md).

- `release/forge-spike.html` – fertige Testdatei (mit CSP), direkt auf einen HTTPS-Webspace legen
- `release/forge-spike-nocsp.html` – Diagnosevariante ohne CSP
- `release/SHA256SUMS` – Prüfsummen

```sh
npm ci
npm run build   # tsc + beide Varianten nach dist/
npm run check   # Single-File-Regeln + bytegleicher Zweit-Build
npm test        # automatischer Lauf in Chromium (Playwright)
```
