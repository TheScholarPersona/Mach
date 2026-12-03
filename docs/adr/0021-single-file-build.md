# ADR-0021: Vite-Build erzeugt eine einzelne HTML-Datei

- **Status:** Akzeptiert
- **Kategorie:** [FEST] (Anwendervorgabe 2026-11-28: „Vite muss am Ende Single file erzeugen") / [EMPFEHLUNG] (Umsetzung) / [ANNAHME] (technische Machbarkeit im Detail, Spike S6)
- **Datum:** 2026-11-28
- **Ändert:** [ADR-0012](0012-pwa-als-primaere-auslieferung.md) (Auslieferungsform), [00 Überblick](../architecture/00-ueberblick.md) §3 (Abweichung „Einzelne HTML-Datei" entfällt)
- **Umkehrkosten:** gering (reine Build-Konfiguration), solange die Regeln in §3 eingehalten werden

## Kontext

Der Anwender legt fest, dass der Vite-Build am Ende **eine einzelne, eigenständige HTML-Datei** erzeugt. Das passt zu den Zielen Portabilität, Langlebigkeit und Unabhängigkeit (Handover §2, Referenz TiddlyWiki) und zum späteren Standalone-Export (Handover §10).

Die frühere Empfehlung (Vite-Projekt mit mehreren Dateien, Einzeldatei nur als Exportziel) wird damit ersetzt. Die technischen Hürden bleiben bestehen und werden hier gelöst:

| Bestandteil | Normalerweise | Problem in einer Einzeldatei |
|---|---|---|
| JavaScript, CSS | eigene Dateien | lösbar: inline |
| SQLite-WASM (`sqlite3.wasm`, ca. 1 MB **[ANNAHME]**) | per `fetch` geladen | muss eingebettet und aus Bytes instanziiert werden |
| Datenbank-Worker | eigene Skriptdatei | muss aus einem eingebetteten Skript über eine Blob-URL gestartet werden |
| Service Worker (Offline-Cache) | eigene Datei `sw.js` | **nicht einbettbar**: Browser erlauben Service Worker nur aus einer echten Datei desselben Ursprungs |
| Web-App-Manifest, Icons | eigene Dateien | Icons als `data:`-URL möglich; Manifest eingeschränkt |
| Content Security Policy | `script-src 'self'` | Inline-Skripte erfordern Hashes in der CSP |

## Entscheidung

### 1. Build-Ergebnis

`pnpm build` erzeugt im Ordner `dist/`:

| Datei | Pflicht | Inhalt |
|---|---|---|
| **`forge.html`** | **ja, das eigentliche Produkt** | gesamte Anwendung: Studio und Runtime, JS, CSS, Schriften, Icons, SQLite-WASM, Datenbank-Worker. Keine externen Verweise, keine Netzwerkzugriffe beim Start. |
| `sw.js`, `manifest.webmanifest` | **nein, optionale Begleiter** | nur für das Hosting als installierbare Offline-PWA (siehe §2). `forge.html` funktioniert vollständig ohne sie. |
| `forge.html.sha256` | ja | Prüfsumme für Updates und Integrität |

Die Datei ist versioniert (`<meta name="forge-version" content="0.1.0">`) und trägt die Plattform-Schemaversion, damit sie ältere und neuere Workspaces korrekt erkennt.

### 2. Betriebsarten der Einzeldatei

| Betriebsart | Funktioniert | Einschränkung | Status |
|---|---|---|---|
| Über HTTPS von einem beliebigen statischen Host oder `localhost` aufgerufen | vollständig; Daten im OPFS dieses Ursprungs | ohne `sw.js` offline nur, solange die Seite im Browser-Cache liegt | [EMPFEHLUNG] |
| Wie oben **plus** `sw.js` und Manifest daneben | installierbare PWA, zuverlässig offline, auch als Home-Bildschirm-App auf iPhone/iPad | zwei winzige Zusatzdateien, vom selben Build erzeugt | [EMPFEHLUNG] für den Alltagsbetrieb auf Apple-Geräten |
| Lokal per `file://` geöffnet (Doppelklick) | **unsicher**: OPFS und dauerhafter Speicher sind bei `file://` je nach Browser nicht oder nur eingeschränkt verfügbar | Fallback: Betrieb im Speicher mit Pflicht-Export, deutlicher Warnhinweis | [ANNAHME], Spike S6 |
| Eingebettet in eine spätere native Hülle (Capacitor/WebView) | ja; die Hülle lädt `forge.html` | – | [OFFEN] |

### 3. Technische Regeln

1. **Vite + `vite-plugin-singlefile`** (Lizenz vor Nutzung prüfen **[ANNAHME]**) für das Inlining von JS und CSS; `build.assetsInlineLimit` so hoch, dass alle Assets eingebettet werden; kein Code-Splitting, keine dynamischen Importe aus Dateien.
2. **Datenbank-Worker** wird über Vites Inline-Worker eingebunden (`import DbWorker from './db.worker?worker&inline'`), also als Blob-URL gestartet. Der Worker hat denselben Ursprung wie die Seite und damit Zugriff auf deren OPFS **[ANNAHME, Spike S6]**.
3. **SQLite-WASM** wird als Bytes eingebettet (Base64 oder komprimiert) und im Worker direkt aus diesen Bytes instanziiert, nicht per `fetch` einer Datei. Ob die offizielle Bibliothek das sauber unterstützt (z. B. über Emscripten-Optionen wie `wasmBinary`/`instantiateWasm`), prüft Spike S6. Fallback: `wa-sqlite`, das die Übergabe der WASM-Bytes einfacher erlaubt.
4. **Größenbudget:** `forge.html` ≤ 5 MB unkomprimiert (Ziel für 0.1: ≤ 3 MB). Große eingebettete Daten (WASM, Schriften) werden mit gzip komprimiert eingebettet und beim Start über `DecompressionStream` entpackt (Safari ≥ 16.4 **[ANNAHME]**). Das Budget wird in CI geprüft.
5. **Startzeit:** Ohne Code-Splitting wird die gesamte Anwendung beim Start geparst. Ziel: interaktiv < 2 s auf einem aktuellen iPhone. Schwere, selten genutzte Teile (z. B. Diagramme ab 0.6) werden als eingebettete, **erst bei Bedarf ausgeführte** Module abgelegt.
6. **Content Security Policy** als `<meta http-equiv>` in der Datei: `default-src 'none'; script-src 'sha256-…' 'wasm-unsafe-eval'; worker-src blob:; style-src 'sha256-…'; img-src data: blob:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'`. Die Hashes werden beim Build berechnet. `'unsafe-inline'` und `'unsafe-eval'` bleiben verboten. `connect-src` wird erst ab 0.7 um die eigene Server-URL erweitert (konfigurierbar).
7. **Keine externen Ressourcen:** keine CDNs, keine Web-Fonts aus dem Netz, keine Analyse-Skripte. CI startet die Datei mit blockiertem Netzwerk und prüft, dass keine Anfrage erfolgt.
8. **Reproduzierbarkeit:** Gleicher Quellcode + gleiches Lockfile ergibt eine bytegleiche `forge.html` (gleiche Prüfsumme). CI vergleicht zwei Builds.

### 4. Daten liegen nicht in der Datei

Die Einzeldatei enthält **nur die Anwendung, keine Nutzerdaten**. Die Daten liegen im Browserspeicher (OPFS), und zwar **gebunden an den Ursprung** (Protokoll + Host + Port), von dem die Datei geladen wurde.

Konsequenz, die in der Oberfläche und Dokumentation klar kommuniziert werden muss: Wird `forge.html` von einer **anderen Adresse** geöffnet (anderer Host, anderer Port, `file://` statt `https://`), sieht sie einen **leeren** Workspace. Die Daten sind nicht weg, aber nur unter der alten Adresse erreichbar. Umzug = Backup-Paket exportieren und unter der neuen Adresse importieren. Die App zeigt deshalb im Einstellungsbereich die aktuelle Adresse als „Speicherort der Daten" an.

Das ist zugleich ein Argument gegen TiddlyWiki-artiges „Daten in die HTML-Datei zurückschreiben": Das würde bei jeder Änderung die ganze Datei neu schreiben, funktioniert auf iOS nicht ohne Weiteres und widerspricht der Trennung von Anwendung und Daten (Handover §6). **Nicht vorgesehen** [EMPFEHLUNG].

### 5. Updates

- Update = neue `forge.html` an derselben Adresse ablegen (mit `sw.js`: der Service Worker erkennt die neue Version und bietet den Wechsel an).
- Beim ersten Start einer neuen Version laufen Plattformmigrationen mit automatischem Snapshot ([08](../architecture/08-migrationen.md)).
- Öffnet eine **ältere** `forge.html` einen Workspace einer neueren Version, arbeitet sie nur lesend.
- Alte Versionen der Datei sollen aufbewahrt werden (z. B. `forge-0.1.0.html`); zusammen mit einem Backup-Paket ergibt das einen vollständig reproduzierbaren Stand, auch in vielen Jahren.

### 6. Zusammenhang mit dem Standalone-Export (0.9)

Derselbe Build-Mechanismus erzeugt später `meine-app.html`: nur die Runtime, ohne Studio, mit eingebetteter App-Definition und optional eingebetteten Startdaten. Die Einzeldatei-Fähigkeit ist damit von Anfang an erprobt.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Mehrere Dateien (übliches Vite-Projekt) | widerspricht der Vorgabe des Anwenders |
| Einzeldatei ohne optionale `sw.js` in jedem Fall | keine zuverlässige Offline-Installation als Home-Bildschirm-App auf iOS **[ANNAHME]**; daher als optionaler Begleiter erlaubt |
| Daten in die HTML-Datei schreiben (TiddlyWiki-Prinzip) | siehe §4 |
| SQLite durch eine reine JS-Datenhaltung ersetzen, um WASM zu vermeiden | widerspricht ADR-0004; WASM lässt sich einbetten |

## Konsequenzen

- Phase 1.1 richtet den Single-File-Build **von Anfang an** ein, nicht erst am Ende. Jeder CI-Lauf erzeugt und testet `forge.html`.
- Neuer **Spike S6** (vor Phase 3): eingebetteter Blob-Worker + aus Bytes instanziiertes SQLite-WASM + `opfs-sahpool` in Safari (macOS, iPadOS, iOS), Chrome, Firefox; Verhalten unter `https://`, `localhost` und `file://`; Startzeit und Dateigröße.
- Die Paketstruktur bleibt unverändert; nur `apps/forge-web` bekommt die Build-Konfiguration.

## Überprüfung

Wenn Spike S6 zeigt, dass Blob-Worker mit OPFS oder WASM aus Bytes in Safari nicht zuverlässig funktionieren, wird mit dem Anwender entschieden, ob die Datenbank-Komponente als zweite Datei zulässig ist.
