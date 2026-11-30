# Vergleich: „FORGE Studio 3.0 – Intelligent Personal OS“ und FORGE in diesem Repository

- **Stand:** 2026-11-30
- **Gegenstand:** hochgeladenes Paket `FORGE_Studio_3.0_Intelligent_Personal_OS.zip` (165 Dateien, 3,2 MB) gegen den Stand dieses Repositorys (Commit 483d72c, `release/forge.html`)
- **Methode:** Lesen der mitgelieferten Dokumentation und Testergebnisse, statische Analyse des Quelltexts, Bedienung der HTML-Datei in Chromium **ohne Netzwerkzugriff** mit gezielten Proben. Mitgelieferte Python-, Node- und Swift-Programme wurden **nicht ausgeführt**. Kein Test in Safari.
- **Vorgänger:** [Vergleich mit Studio 0.9](forge-studio-0.9.md)

## 1. Kurzfassung

Studio 3.0 ist die konsequente Weiterentwicklung von Studio 0.9 zu einer breiten Plattform. Dazu gehören:

- Nexus-Startseite, universelle Suche, Marktplatz, Dokumententresor, Wissensgraph („Mind“);
- lokale KI über Ollama, Agenten, Application Factory;
- Python-Server mit Anmeldung und TLS, Node-RED-Anbindung mit Beispielflows;
- Apple-Projekt (WKWebView-Hülle mit nativem Speicher und Face ID).

Die mitgelieferte Dokumentation ist ausführlich und ehrlich über offene Punkte.

| | Studio 3.0 | FORGE (Repository) |
|---|---|---|
| **Stärke** | Funktionsbreite, Bedienkonzept, Integrationen (Server, Node-RED, KI, Apple), verschlüsselte Backups | Datenkern: relationales SQLite im OPFS, exakte Beträge, Journal, Migrationen mit Vorschau, strikte Einzeldatei mit CSP, belegte Tests im Browser |
| **Schwäche** | Datenkern: gesamter Arbeitsbereich als ein JSON-Schnappschuss, Gleitkomma für Geld, Code-Nachladen per `new Function`, keine CSP; zentrale Teile laut eigener Doku praktisch nicht verifiziert | Funktionsbreite: Studio-Grundgerüst; keine Verknüpfungen, Formeln, Dashboards, Server, KI |

**Empfehlung [EMPFEHLUNG]:**
1. Dieses Repository bleibt die **Basis**.
2. Studio 3.0 dient als **Produkt- und Funktionsreferenz** für die Versionen 0.3 bis 1.0 und für die Integrationen.
3. Den Code nicht zusammenführen. Die Oberfläche von 3.0 arbeitet synchron auf einem einzigen Gesamtzustand im Speicher (`change(s => …)`). Unser Kern arbeitet asynchron, transaktional und relational. Eine Verbindung wäre ein Neubau der Oberfläche, kein Umbau.

## 2. Was sich gegenüber Studio 0.9 verbessert hat (geprüft)

| Punkt | 0.9 | 3.0 | Beleg |
|---|---|---|---|
| Speicher | `localStorage` (~5 MB) | **IndexedDB** mit Revisionsprüfung (compare-and-swap) | Code `ForgePrimary`, Statusanzeige „IndexedDB · bestätigt“ |
| Zwei Tabs | stiller Datenverlust | **Konflikt wird erkannt und gemeldet** („Anderes Fenster oder Speicherstand geändert …“); Änderung des zweiten Tabs wird nicht übernommen | Probe |
| Backups | unverschlüsselt | AES-GCM, PBKDF2 mit 600 000 Iterationen; separates Dateibackup | Code `ForgeVault`, `backup-crypto.js` |
| Schadcode in Daten | nicht ausgeführt | weiterhin nicht ausgeführt | Probe in allen Hauptbereichen |
| Netzwerk beim Start | keine Anfragen | keine Anfragen | Probe |

## 3. Was unverändert kritisch ist

| Punkt | Befund | Folge |
|---|---|---|
| **Datenmodell im Browser** | Der ganze Arbeitsbereich ist ein JSON-Dokument; jede Änderung schreibt es neu (`save(snapshot) → setItem(key, JSON.stringify(snapshot))`) | Aufwand wächst mit dem Gesamtbestand, nicht mit der Änderung; keine Abfragen über Indizes; Gleichzeitigkeit nur auf Ebene des Gesamtdokuments |
| **Geldbeträge** | weiterhin `Number(raw)` (Gleitkomma) | Rundungsfehler bei Summen und Vergleichen möglich (ADR-0007) |
| **Nachgeladener Code** | sql.js wird bei Bedarf von jsDelivr geladen, in IndexedDB zwischengespeichert und per `new Function` ausgeführt, ohne Integritätsprüfung | Lieferketten-Risiko; mit einer strikten CSP nicht vereinbar |
| **CSP** | keine | Schutz hängt allein am Escaping (das allerdings konsequent ist) |
| **SQLite auf dem Server** | generisches Wertemodell (`forge_values`), Schema-Version 29 | mit fremden Werkzeugen schwer auswertbar (ADR-0003) |
| **Apple-Hülle** | `NativeStore` speichert Rohdaten je Schlüssel (`primary_rows(scope, key, rev, raw)`) – SQLite als Schlüssel-Wert-Speicher | gleiche Grenzen wie im Browser |
| **Verifikation** | laut `START_3.0.md`/`TESTERGEBNISSE_3.0.txt`: echter Browser in der Entwicklungsumgebung blockiert (`ERR_BLOCKED_BY_ADMINISTRATOR`); Apple nie kompiliert; Safari/PWA, Keychain, Face ID, Share Sheet, SQLCipher, echte Node-RED- und Ollama-Läufe **nicht praktisch verifiziert** | Funktionen existieren im Code, ihre Wirksamkeit auf deinen Geräten ist offen |

## 4. Was FORGE aus Studio 3.0 übernehmen sollte (als Referenz, nicht als Code)

| Idee aus 3.0 | Ziel in FORGE | Bezug |
|---|---|---|
| Nexus-Startseite mit Kennzahlen, universeller Suche, Systemzustand | 0.4–0.6 (Suche mit FTS5, Dashboards) | Doku 11 |
| Verschlüsselte Backups AES-GCM + PBKDF2 (600 000) | Spike S4 – Parameter decken sich mit Doku 07 §3; Format offen dokumentieren | ADR-0017, Schuld D2 |
| Dokumententresor mit Versionen | Blob-Store 0.2 | ADR-0016 |
| Node-RED: Beispielflows, Token-Trennung (API ↔ Flow), Gateway | 0.7/0.8 | ADR-0020 – Konzept deckt sich, 3.0 liefert konkrete Flows als Vorlage |
| Python-Server mit Anmeldung, TLS im LAN | 0.7 (Sync-Relay) | ADR-0013 |
| Apple-Hülle: WKWebView, Keychain, Face ID, Bridge-Protokoll | nur falls Spike S2 es erfordert | ADR-0012 |
| Lokale KI über Ollama, Agenten mit Freigaben | 1.0 | ADR-0018 – Grundsatz „nur Entwürfe, Freigabe durch Anwender“ beibehalten |
| Onboarding, System Health, Marktplatz für Vorlagen | 0.2+ | – |
| Ehrliche Release-Dokumentation mit „NOT RUN“-Kennzeichnung | sofort | Teststrategie Doku 10 |

## 5. Offene Frage an den Anwender

Studio 3.0 und dieses Repository entwickeln sich parallel. Vor weiterer Arbeit sollte feststehen:

1. Welche Linie ist führend? Empfehlung: dieses Repository als Basis (Begründung §1, §3).
2. Gibt es in Studio 3.0 Daten, die übernommen werden müssen? Falls ja, wird ein Importer für das 3.0-Format (Workspace-JSON, Format 1) vorgezogen.
