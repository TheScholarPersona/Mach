# 02 – Vergleich der Architekturvarianten

Bewertung: ++ sehr gut · + gut · o neutral · – schwach · –– sehr schwach. Gewichte spiegeln die Ziele aus Handover §2. Die Bewertungen sind Einschätzungen **[EMPFEHLUNG]** und keine Messergebnisse.

## 1. Datenmodell (Handover §7, Frage 1)

| Kriterium | Gewicht | A: Physische Tabellen | B: Generisch (EAV/JSON) | C: Hybrid |
|---|---|---|---|---|
| Abfrageleistung, Indizes, Aggregation | hoch | ++ | – | ++ |
| Referenzielle Integrität nativ | hoch | ++ | –– | ++ |
| Lesbarkeit der Datei mit fremden Werkzeugen (Langlebigkeit) | hoch | ++ | – | ++ (über generierte Views) |
| Dynamische Schemaänderungen | mittel | – | ++ | o |
| Synchronisierbarkeit generisch | mittel | – | + | + (über Journal, nicht über Tabellen) |
| Implementierungsaufwand | mittel | o | + | o |
| Speicherort der Definitionen | – | ungeklärt | Systemtabellen | Systemtabellen, versioniert |

**Empfehlung: Variante C (Hybrid)** [EMPFEHLUNG] → [ADR-0003](../adr/0003-hybrides-datenmodell.md)

- App-Definitionen als **versionierte JSON-Revisionen** in Metadatentabellen (`_forge_*`).
- Fachdaten in **physischen `STRICT`-Tabellen**, deren Namen aus den stabilen IDs abgeleitet werden (`t_<tableId>`, Spalten `c_<fieldId>`).
- Für Menschen und fremde Werkzeuge werden **lesbare Views** erzeugt (`v_fahrzeugverwaltung__fahrzeuge` mit Spalten `hersteller`, `kaufpreis`).
- JSON wird gezielt für **strukturierte Feldwerte** verwendet (Mehrfachauswahl, Adresse, Anhänge), nicht als Ausweg für das gesamte Schema.
- Die Schwäche von A (aufwendige Schemaänderungen) wird durch den Migrationsplaner gekapselt. Die Schwäche bei der Synchronisation wird gelöst, indem nicht Tabellen synchronisiert werden, sondern das **Änderungsjournal** (siehe §2).

Referenz: Grist speichert jedes Dokument als SQLite-Datei mit Metadatentabellen (`_grist_*`) und echten Benutzertabellen. Das ist im Kern Variante C und belegt ihre Tragfähigkeit **[ANNAHME, durch Analyse des Grist-Formats zu bestätigen]**.

## 2. Synchronisation (Handover §8, Frage 10)

| Kriterium | Gewicht | A: Zentrale DB + API | B: Eigener Sync | C: PowerSync + Postgres | D: PouchDB/CouchDB | E: SwiftData/CloudKit | F: Datei-Export |
|---|---|---|---|---|---|---|---|
| Offline-Nutzung | hoch | – | ++ | ++ | ++ | ++ | + |
| Unabhängigkeit, Selbstbetrieb | hoch | ++ | ++ | + (Lizenz prüfen) | ++ | –– | ++ |
| Passt zu SQLite relational | hoch | ++ | ++ | + | –– | – | ++ |
| Passt zu dynamischem, nutzerdefiniertem Schema | hoch | ++ | ++ | o (Sync-Regeln pro Tabelle) | + | – | ++ |
| Synchronisation von Definitionen und Schemaänderungen | hoch | ++ | + (selbst zu bauen) | – (nicht vorgesehen) | o | – | ++ |
| Entwicklungs- und Testaufwand | mittel | + | –– | o | + | + | ++ |
| Betriebsaufwand | mittel | o | o | – (Postgres, Dienst) | o | ++ | ++ |
| Komfort, automatische Synchronisation | mittel | ++ | ++ | ++ | ++ | ++ | –– |

**Empfehlung [EMPFEHLUNG] für die Reihenfolge, Endentscheidung [OFFEN] bis 0.7** → [ADR-0013](../adr/0013-synchronisationsstrategie.md)

1. **0.1–0.6: Variante F** (lokal, Export/Import, Backup). Keine Sync-Infrastruktur, aber ein **sync-fähiges Datenmodell** (Journal, Tombstones, HLC, Geräte-ID).
2. **0.7: Variante B in schlanker Form als Favorit**: Das Journal wird zu einem Operationslog. Ein einfacher, selbst betriebener Relay-Server (eine Datei, Docker, eigene SQLite) speichert Operationen und verteilt sie. Konflikte werden **feldweise** nach *Last-Writer-Wins* mit hybrider logischer Uhr gelöst; Definitionsänderungen laufen über einen eigenen, strengeren Pfad (siehe [06](06-persistenz-und-synchronisation.md)).
3. **Gegenprobe vor der Entscheidung (Spike S5):** PowerSync, ElectricSQL und cr-sqlite werden gegen die Anforderung „dynamisches Schema plus Definitions-Sync" geprüft. Ist eine Lösung tragfähig und lizenzrechtlich passend, ist sie dem Eigenbau vorzuziehen.

Begründung gegen D und E: D gibt das relationale Modell auf (§1), E widerspricht der Apple-Unabhängigkeit **[FEST]**.

## 3. Datenbankaufteilung (Frage 3, 4)

| Kriterium | Eine DB pro Workspace | Eine DB pro App |
|---|---|---|
| Beziehungen zwischen Apps mit referenzieller Integrität | ++ (normale Fremdschlüssel) | –– (über `ATTACH` ohne Fremdschlüssel über Dateigrenzen) |
| Transaktionen über Apps hinweg | ++ | – |
| Export einer einzelnen App | o (Extraktion nötig) | ++ |
| Isolation, Schadensbegrenzung | o | + |
| Backup als eine Einheit | ++ | – |

**Empfehlung: eine Datenbank pro Workspace** [EMPFEHLUNG] → [ADR-0005](../adr/0005-eine-datenbank-pro-workspace.md). Mehrere Workspaces (z. B. „Privat" und „Firma") sind möglich und vollständig getrennt. Der Export einzelner Apps erzeugt eine neue Datei mit Definition und Daten (ab 0.9).

## 4. SQLite im Browser (Frage 8)

| Kriterium | Offizielles `@sqlite.org/sqlite-wasm` | `wa-sqlite` | `sql.js` |
|---|---|---|---|
| Herkunft, Langlebigkeit | ++ (SQLite-Projekt selbst) | + (ein Hauptautor) | o |
| Persistenz | OPFS (`opfs`, `opfs-sahpool`) | OPFS- und IndexedDB-VFS | nur im Speicher; Export als Ganzes |
| Safari ohne COOP/COEP-Header | `opfs-sahpool`: ja **[ANNAHME]** | ja | ja |
| Mehrere Tabs | `opfs-sahpool`: nein | je nach VFS | – |
| Lizenz | SQLite: gemeinfrei; npm-Paket: Apache-2.0 (Spike S1, B6) | MIT | MIT |

**Empfehlung: offizielles SQLite-WASM mit `opfs-sahpool` im Dedicated Worker** [ANNAHME bis Spike S1; in Chromium bestätigt, Apple-Geräte offen – siehe [Spike-Bericht](../spikes/S1-S3-S6-sqlite-opfs-singlefile.md)] → [ADR-0011](../adr/0011-sqlite-wasm-und-opfs.md). Fallback: `wa-sqlite` mit IndexedDB-VFS. Da der Zugriff hinter dem `StoragePort` liegt, ist ein Wechsel mit geringem Aufwand möglich.

## 5. Auslieferung (Frage 7)

| Kriterium | Nur PWA | PWA + Capacitor-Hülle | Native Swift-App |
|---|---|---|---|
| Apple-Unabhängigkeit | ++ | + | –– |
| Kosten | keine | Apple-Entwicklerprogramm für Verteilung | Apple-Entwicklerprogramm |
| Persistenz-Zuverlässigkeit auf iOS | o **[ANNAHME]** | ++ (native SQLite, Dateisystem) | ++ |
| Systemfunktionen (Dateien, Share, Hintergrund) | o | + | ++ |
| Ein Codestand | ++ | + | –– |

**Vorgabe [FEST]:** Ausgeliefert wird eine **einzelne HTML-Datei** aus dem Vite-Build, optional mit `sw.js` und Manifest für die Offline-Installation ([ADR-0021](../adr/0021-single-file-build.md)).

**Empfehlung: PWA als primäre Auslieferung**; eine Capacitor-Hülle wird nur gebaut, wenn Spike S2 zeigt, dass die Persistenz auf iOS nicht zuverlässig genug ist, oder wenn Hintergrundausführung nötig wird [EMPFEHLUNG] → [ADR-0012](../adr/0012-pwa-als-primaere-auslieferung.md). Weil der Speicherzugriff hinter dem `StoragePort` liegt, kann die Hülle denselben Kern mit nativem SQLite betreiben.

## 6. UI-Technologie (Frage 6)

| Kriterium | Vanilla TS / Web Components | React | Svelte 5 | SolidJS |
|---|---|---|---|---|
| Wenig Abhängigkeiten | ++ | o | + | + |
| Eignung für komplexe Designer (Drag & Drop, Grids) | – (alles selbst) | ++ (größtes Ökosystem) | + | o |
| Weiterentwicklung durch LLMs (Handover §14) | o | ++ | + | o |
| Langfristige Stabilität | ++ | + | + | o |
| Leistung bei großen Tabellen | + | o (mit Virtualisierung +) | + | ++ |

**Empfehlung: React mit TypeScript für die UI-Schicht** [EMPFEHLUNG, vorläufig] → [ADR-0015](../adr/0015-ui-technologie.md). Der eigentliche Schutz vor Abhängigkeit ist nicht die Wahl des Frameworks, sondern die Regel, dass **der Kern frameworkfrei bleibt** (siehe [01](01-systemarchitektur.md) §2). Ein späterer Wechsel betrifft nur `ui-kit`, `studio-ui` und `runtime-ui`.

## 7. Open Source: nutzen statt neu bauen? (Frage 16)

### 7.1 Komplette Plattformen als Basis

| Projekt | Lizenz **[ANNAHME, vor Nutzung prüfen]** | Technik | Eignung als Basis | Wert als Referenz |
|---|---|---|---|---|
| Grist | Apache-2.0 | Node + Python-Formeln, SQLite pro Dokument | **–**: serverzentriert, Python-Sandbox, keine Offline-Synchronisation, schwache Mobil-UI, sehr große Codebasis | **++**: Dokumentformat, Metadatentabellen, Formelabhängigkeiten, Undo über Aktionen |
| Baserow | MIT (Kern), Premium separat | Django + PostgreSQL | –– (Server, Postgres) | + Feldtypen, Ansichten |
| Directus | BSL 1.1 (prüfen) | Node, beliebige SQL-DB | –– (Lizenz, Server) | + Metadaten über bestehende Schemata, Introspektion |
| Appsmith | Apache-2.0 | Java + React | –– | + Widget-/Interface-Designer |
| Budibase | GPL-3.0 / teils andere (prüfen) | Node, CouchDB | –– | + Automationen, Datenquellen |
| Actual Budget | MIT | SQLite-WASM, eigener CRDT-Sync | – (Fachanwendung) | **++**: Local-First mit SQLite, Sync über Nachrichten mit HLC, Merkle-Abgleich |
| Joplin | AGPL-3.0 (prüfen) | Electron/React Native | –– | + austauschbare Sync-Ziele, E2E-Verschlüsselung |
| TiddlyWiki | BSD-3 | Einzel-HTML | –– | + Standalone-Export |
| Excalidraw | MIT | React | – | + UI-Qualität, Canvas-Interaktion |

**Bewertung [EMPFEHLUNG]:** Keine dieser Plattformen eignet sich als Basis, weil keine gleichzeitig *local-first*, *relational auf SQLite*, *mobiltauglich* und *frei von Servern* ist. Ein Fork würde die größte Abhängigkeit überhaupt erzeugen: von einer fremden, großen Codebasis. **Grist** und **Actual Budget** werden vor 0.2 bzw. 0.7 gezielt analysiert. Ihr Code wird nicht übernommen, ihre Konzepte schon.

### 7.2 Bibliotheken (Bausteine)

Hier ist Wiederverwendung klar sinnvoll. Kriterien: freie Lizenz (MIT, Apache-2.0, BSD, ISC, Public Domain), aktive Wartung, keine oder wenige transitive Abhängigkeiten, austauschbar hinter eigenem Wrapper.

| Bedarf | Kandidat | Status |
|---|---|---|
| SQLite im Browser | `@sqlite.org/sqlite-wasm` | [EMPFEHLUNG] |
| Validierung der Definitionen | JSON Schema 2020-12 + `ajv`, **vorkompiliert** ([ADR-0022](../adr/0022-vorkompilierter-schema-validator.md)) | umgesetzt |
| IDs | eigene, ca. 30 Zeilen (UUIDv7, Präfix-IDs über `crypto.getRandomValues`) | umgesetzt |
| SHA-256 (synchron, Kern) | `@noble/hashes` (MIT, auditiert, keine Abhängigkeiten) | umgesetzt |
| Tabellen-/Grid-Logik | `@tanstack/table`, `@tanstack/virtual` (headless) | [EMPFEHLUNG] |
| Drag & Drop | `@dnd-kit` oder `@atlaskit/pragmatic-drag-and-drop` | [OFFEN] bis Form Designer |
| Diagramme (0.6) | Apache ECharts oder uPlot | [OFFEN] |
| Karten (0.4) | MapLibre GL JS | [OFFEN] |
| Formelparser | **eigener** Pratt-Parser (Begründung: [ADR-0014](../adr/0014-formel-engine.md)); HyperFormula scheidet wegen GPL-3.0/kommerzieller Lizenz aus | [EMPFEHLUNG] |
| PDF (Report Designer) | zunächst Druck-CSS; später `pdf-lib` oder Typst-WASM | [OFFEN] |
| ZIP für Backups | `fflate` | [EMPFEHLUNG] |
| Tests | Vitest, Playwright, `fast-check` | [EMPFEHLUNG] |
| Sync (0.7) | siehe §2 | [OFFEN] |
