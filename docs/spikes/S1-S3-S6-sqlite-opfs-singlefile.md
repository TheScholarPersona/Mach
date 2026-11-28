# Spike S1 · S3 · S6 – SQLite-WASM, OPFS, mehrere Tabs, Einzeldatei

- **Stand:** 2026-11-28
- **Status:** Teil 1 (Chromium, automatisiert) **abgeschlossen** · Teil 2 (Apple-Geräte, manuell) **offen**
- **Code:** [`spikes/s1-s6-sqlite-singlefile/`](../../spikes/s1-s6-sqlite-singlefile/) (Wegwerfcode, nicht Teil des Produkts)
- **Testdatei:** [`release/forge-spike.html`](../../spikes/s1-s6-sqlite-singlefile/release/forge-spike.html) (769 KB, SHA-256 `cfe87edf…2635fe`)
- **Betrifft:** [ADR-0011](../adr/0011-sqlite-wasm-und-opfs.md), [ADR-0012](../adr/0012-pwa-als-primaere-auslieferung.md), [ADR-0021](../adr/0021-single-file-build.md)

## 1. Fragestellung

| Spike | Frage |
|---|---|
| S1 | Läuft das offizielle SQLite-WASM mit dem VFS `opfs-sahpool` dauerhaft, schnell genug und mit allen benötigten SQLite-Funktionen? |
| S3 | Wie verhält sich die Anwendung, wenn sie in mehreren Tabs geöffnet ist? |
| S6 | Lässt sich das Ganze inklusive WASM und Worker als **eine** HTML-Datei mit strikter CSP ausliefern? |

## 2. Aufbau

- Vite 7.3.8 + `vite-plugin-singlefile` 2.3.4 → `forge-spike.html` (mit CSP) und `forge-spike-nocsp.html` (Diagnose).
- `@sqlite.org/sqlite-wasm` 3.54.1-build1. `sqlite3.wasm` (879 KB) wird **gzip-komprimiert als Base64** eingebettet, im Haupt-Thread dekodiert, als Transferable an den Worker übergeben, dort mit `DecompressionStream` (Fallback `fflate`) entpackt und über die Emscripten-Option `wasmBinary` instanziiert.
- Datenbank-Worker als **klassischer Inline-Worker** (Blob-URL).
- CSP als `<meta>`, Hashes nach dem Inlining berechnet: `default-src 'none'; script-src 'sha256-…' 'wasm-unsafe-eval'; worker-src blob:; style-src 'sha256-…'; img-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'`.
- Leader-Wahl über `navigator.locks.request(…, { ifAvailable: true })`. Nur der Leader öffnet die Datenbank.
- Die Seite misst und zeigt alles an und erzeugt einen JSON-Bericht (kopieren oder teilen).

Bauen und prüfen: `npm ci && npm run build && npm run check && npm test` im Spike-Ordner.

## 3. Ergebnisse Teil 1 – Chromium 158 (headless, Linux-Container)

| Prüfung | Ergebnis |
|---|---|
| Einzeldatei | ✓ genau eine Datei pro Variante, **769 KB** (Budget 3 MB) |
| Reproduzierbarer Build | ✓ zweiter Build bytegleich |
| Netzwerkzugriffe beim Start | ✓ keine |
| CSP-Verstöße | ✓ keine; `wasm-unsafe-eval` und `worker-src blob:` genügen |
| SQLite aus eingebetteten Bytes | ✓ entpacken ~7–12 ms, WASM-Init ~20–40 ms |
| `opfs-sahpool` (http://localhost) | ✓ Init ~20–50 ms |
| Persistenz über Neuladen | ✓ Startzähler 1 → 2 |
| Zeit bis bedienbar (DB offen + erster Schreibzugriff) | ✓ **170–250 ms**, auch mit 16-MB-Datenbank |
| STRICT, Fremdschlüssel, JSON, FTS5, `DROP COLUMN`, partieller Unique-Index, `RETURNING`, Rollback | ✓ alle vorhanden |
| `journal_mode` | `delete` (kein WAL in OPFS) |
| 64-Bit-Ganzzahlen | ✓ exakt; Werte > 2⁵³ kommen als `BigInt`, kleinere als `number` |
| 10 000 Inserts in einer Transaktion | ✓ ~300 ms |
| Filter + Sortierung auf 100 000 Zeilen (Top 100, mit Index) | ✓ 2–3 ms |
| Gruppierung + Summe über 100 000 Zeilen | ✓ 10–15 ms |
| `VACUUM INTO` (Snapshot) bei 16 MB | ⚠ **~1,9 s** |
| `integrity_check` bei 16 MB | ⚠ ~190 ms |
| Zweiter Tab (S3) | ✓ erkennt den Leader, öffnet die Datenbank nicht |
| `file://` | ⚠ Modul-Worker aus Blob blockiert (behoben, s. u.); **kein OPFS** → Speicher-Modus mit Warnung, wie in ADR-0021 erwartet |

Diese Zahlen stammen aus einem Container ohne Grafik. Sie belegen die **Machbarkeit**, nicht die Leistung auf dem iPhone.

## 4. Befunde und Konsequenzen

| # | Befund | Konsequenz | Kategorie |
|---|---|---|---|
| B1 | `wasmBinary` funktioniert, ist in den TypeScript-Typen der Bibliothek aber nicht deklariert. Die Bibliothek verweist per `new URL(…, import.meta.url)` auf `sqlite3.wasm`, `sqlite3-opfs-async-proxy.js` und `sqlite3-worker1.mjs`; Vite würde diese als zusätzliche Dateien ausgeben bzw. doppelt einbetten. | Ein Build-Plugin ersetzt diese drei Verweise. Es **bricht den Build ab**, wenn die Muster fehlen. Bibliotheksversion pinnen; Update nur mit erneutem Lauf dieses Spikes. | [EMPFEHLUNG] |
| B2 | Unter `file://` blockiert Chromium **Modul-Worker** aus Blob-URLs, klassische Worker laufen. | Datenbank-Worker als klassischer Worker (`worker.format: 'iife'`). Ergänzung zu ADR-0021 §3.2. | [EMPFEHLUNG] |
| B3 | Unter `file://` gibt es in Chromium kein OPFS. | Bestätigt ADR-0021 §2: `file://` nur als Notbetrieb im Speicher. Für den Alltag HTTPS oder `localhost`. | bestätigt |
| B4 | Snapshot per `VACUUM INTO` kostet bei 16 MB ~2 s. | Snapshot vor Migrationen ([08](../architecture/08-migrationen.md)) und Backups im Worker mit Fortschrittsanzeige, nie im Startpfad. Alternative für schnelle Snapshots: Rohkopie der Datei (`exportFile`) in einer Schreibpause; in Phase 2 vergleichen. | [EMPFEHLUNG] |
| B5 | Gemischte Rückgabe `number`/`BigInt` bei INTEGER. | Feldtyp-Codecs ([05](../architecture/05-module-und-schnittstellen.md) §4) akzeptieren beides; Geldrechnung intern mit `bigint` ([ADR-0007](../adr/0007-geld-und-dezimalzahlen.md)). | [EMPFEHLUNG] |
| B6 | Lizenz: Das npm-Paket `@sqlite.org/sqlite-wasm` steht unter **Apache-2.0**, SQLite selbst ist gemeinfrei. | Beide unproblematisch; Angabe in [02](../architecture/02-variantenvergleich.md) korrigiert. | korrigiert |
| B7 | Die Größe ist unkritisch: 769 KB für SQLite + Spike-Code, davon ~520 KB komprimiertes WASM (Base64). | Budget 3 MB für 0.1 bleibt realistisch, auch mit React und Studio. | bestätigt |

## 5. Teil 2 – Test auf Apple-Geräten (offen)

### 5.1 Datei bereitstellen

OPFS braucht einen **sicheren Kontext**. Eine Adresse wie `http://192.168.x.x` aus dem Heimnetz reicht auf iPhone und iPad **nicht**.

| Weg | Für | Aufwand |
|---|---|---|
| `forge-spike.html` auf einen beliebigen HTTPS-Webspace laden (eigener Server, GitHub Pages, Cloudflare Pages, Netlify o. ä.) | iPhone, iPad, Mac | gering |
| Auf dem Mac: `npx serve spikes/s1-s6-sqlite-singlefile/release` → `http://localhost:3000/forge-spike.html` | nur Mac | sehr gering |
| Auf dem Mac per Doppelklick (`file://`) | nur Mac, Notbetrieb | keiner |

### 5.2 Ablauf je Gerät

1. Seite in Safari öffnen → Ergebnis ablesen → **„Bericht speichern/teilen"**.
2. Seite neu laden → Startzähler muss steigen.
3. Zweiten Tab mit derselben Adresse öffnen → muss „anderer Tab hält die Datenbank" zeigen.
4. iPhone/iPad: **Teilen → Zum Home-Bildschirm**, von dort starten → „Speicher dauerhaft anfordern" → Bericht teilen.
5. Gerät neu starten → Home-Bildschirm-App öffnen → Zähler muss steigen.
6. **Nach 14 Tagen ohne Nutzung** erneut öffnen → Zähler muss steigen (Prüfung der Speicherräumung, Abnahmekriterium 5 in [11](../architecture/11-mvp-und-implementierungsreihenfolge.md)).
7. „Datenbank exportieren/teilen" → in der Dateien-App sichern (Test des Teilen-Dialogs für Backups).
8. Falls etwas fehlschlägt: dieselben Schritte mit `forge-spike-nocsp.html`, um CSP als Ursache auszuschließen.

### 5.3 Ergebnismatrix (bitte ausfüllen bzw. Berichte schicken)

| Gerät / Betriebssystem | Browser / Modus | S1 | S3 | S6 | Persistenz nach Neustart | nach 14 Tagen | `persist()` | Start (ms) | Bemerkung |
|---|---|---|---|---|---|---|---|---|---|
| MacBook / macOS … | Safari, HTTPS | | | | | | | | |
| MacBook / macOS … | Safari, `file://` | | | | – | – | | | Notbetrieb erwartet |
| MacBook / macOS … | Chrome oder Firefox | | | | | | | | |
| iPad / iPadOS … | Safari-Tab | | | | | | | | |
| iPad / iPadOS … | Home-Bildschirm | | | | | | | | |
| iPhone / iOS … | Safari-Tab | | | | | | | | |
| iPhone / iOS … | Home-Bildschirm | | | | | | | | |

## 6. Entscheidungsregel nach Teil 2

- **Alle Apple-Zeilen S1/S6 bestanden und Persistenz nach 14 Tagen gegeben** → ADR-0011, ADR-0012 und ADR-0021 werden auf „Akzeptiert" gesetzt (neue ADR-Version), Phase 1 beginnt.
- **S6 scheitert nur mit CSP** → CSP-Anpassung in einem ADR, Einzeldatei bleibt.
- **Blob-Worker oder WASM aus Bytes scheitern in Safari** → Rückfrage beim Anwender, ob eine zweite Datei zulässig ist (ADR-0021 §Überprüfung).
- **Daten gehen auf iOS verloren** → Spike S2 vertiefen, native Hülle (ADR-0012) bewerten.
