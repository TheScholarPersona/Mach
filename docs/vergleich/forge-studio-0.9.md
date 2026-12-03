# Vergleich: „FORGE Studio 0.9 (Dashboard Designer)“ und FORGE in diesem Repository

- **Stand:** 2026-11-28
- **Gegenstand:** hochgeladene Datei `FORGE_Studio_0.9_Dashboard_Designer.html` (852 KB) gegen `release/forge.html` (Build 38e55a3) und die Architektur in `docs/`
- **Methode:** statische Analyse des Quelltexts, Bedienung in Chromium ohne Netzwerkzugriff, gezielte Proben (zwei Tabs, Schadcode in Namen, Speichergrenze). Kein Test in Safari.

## 1. Kurzfassung

| | Studio 0.9 | FORGE (Repository) |
|---|---|---|
| **Stärke** | Produktumfang und Bedienung: eigene Apps, Tabellen und Felder im UI, Beziehungsgraph, sechs Ansichten, Dashboards, Formeln, Vorlagen, Fachmodul „Project Leadership OS“ | Fundament: Datenhaltung, Datenintegrität, Prüfbarkeit, Sicherheit, Langlebigkeit |
| **Schwäche** | Datenhaltung skaliert nicht und kann still Daten verlieren; Gleitkomma für Geld; keine Tests | Bisher kaum Studio-Funktionen, schlichte Oberfläche |
| **Rolle** | sehr guter **Prototyp für das „Was“** (Funktionen, Bedienkonzept) | tragfähige **Basis für das „Wie“** |

**Empfehlung [EMPFEHLUNG]:** Studio 0.9 nicht als Codebasis übernehmen, sondern als **Referenz für Funktionsumfang und Gestaltung** der Phase 4 verwenden und dessen Oberfläche auf dem FORGE-Kern neu umsetzen. Zusätzlich einen **Import für Studio-0.9-Daten** bauen, damit dort angelegte Apps und Daten übernommen werden können.

## 2. Funktionsumfang

| Bereich | Studio 0.9 | FORGE |
|---|---|---|
| Apps, Tabellen, Felder anlegen/ändern im UI | ✓ | – (Studio in Phase 4; Migrationsplaner 2.5 fehlt noch) |
| Feldtypen | 11: Text, Langtext, Zahl, Währung (nur EUR), Datum, Ja/Nein, Auswahl, E-Mail, URL, Verknüpfung, Formel | 17 im MVP (u. a. Dezimal mit Skala, Prozent, Uhrzeit, Zeitpunkt, Mehrfachauswahl, Telefon, beliebige Währung); Verknüpfung ab 0.3, Formel ab 0.5 |
| Beziehungen | ✓ inkl. visuellem Beziehungsdesigner (Graph, Inspector, Zoom) | Speicherformat und Fremdschlüssel fertig, UI ab 0.3 |
| Ansichten | Tabelle, Kanban, Kalender, Galerie, Timeline, Graph; gespeicherte Ansichten | Tabelle (Suche, Sortierung, Papierkorb) |
| Formeln | ✓ eigener Parser ohne `eval`, Schrittlimit, Zyklenerkennung, Syntax `[Feld]` | Speicherformat (AST) und Zyklenprüfung fertig, Auswertung ab 0.5 |
| Dashboards | ✓ Dashboard-Designer mit Kennzahlen und Diagrammen | ab 0.6 |
| Vorlagen | ✓ | eine Beispiel-App |
| Fachmodul | „Project Leadership OS“ (separate, eingebettete HTML-Anwendung, 485 KB) | – |
| Synchronisation | Abgleich mit lokalem Server (127.0.0.1) per Drei-Wege-Zusammenführung von Schnappschüssen, Konfliktanzeige | vorbereitet (Journal, HLC, Geräte-ID), Umsetzung ab 0.7 |
| Backup | JSON-Export/-Import, SQLite-Export | Backup-Paket mit Prüfsummen, Prüfung vor Wiederherstellung, automatische Sicherung des alten Stands, CSV |

## 3. Technische Tragfähigkeit (geprüft)

| Kriterium | Studio 0.9 | FORGE | Beleg |
|---|---|---|---|
| **Speicherort** | `localStorage` (JSON-Schnappschuss); optional SQLite über sql.js, dessen **gesamte** Datenbank Base64-kodiert in `localStorage` geschrieben wird | SQLite-WASM in OPFS, Änderung je Transaktion | Code: `LocalStorageAdapter.save`, `SQLiteAdapter.save` |
| **Speichergrenze** | `localStorage` endet bei ca. 5 MB (Probe: `QuotaExceededError` bei 6 Mio. Zeichen); jede Änderung schreibt den kompletten Bestand neu | OPFS-Quote (in der Regel Hunderte MB); 100 000 Datensätze gemessen | Probe, Spike S1 |
| **Mehrere Tabs/Fenster** | **Stiller Datenverlust:** Änderung in Tab A wird von Tab B überschrieben (Probe: Eintrag aus Tab A nach Neuladen weg) | Zweiter Tab wird gesperrt (Web Locks) | Probe, E2E |
| **Geldbeträge** | JavaScript-`Number` (Gleitkomma): Eingabe `Number(raw)`, Formeln rechnen mit `Number` | skalierte Ganzzahlen (`BigInt`), exakt | Code; ADR-0007 |
| **SQLite-Modell** | generisch (Werte als JSON in `forge_values`) – mit fremden Werkzeugen schwer auswertbar | echte Tabellen + lesbare Views mit exakten Beträgen | ADR-0003 |
| **Änderungsprotokoll, Papierkorb** | nein (Schnappschuss mit Revisionsnummer) | Journal, HLC, Papierkorb, endgültiges Löschen inkl. Journal | ADR-0010 |
| **Feld löschen** | sofort endgültig inkl. aller Werte (mit Bestätigung) | geplant: erst archivieren, später löschen; Schattenspalten bei Typänderung | ADR-0009 |
| **Typänderung** | nur bei leerem Feld | Konvertierungsmatrix mit Vorschau je Wert (in `field-types` fertig) | docs/architecture/08 |
| **Externer Code** | sql.js wird von jsDelivr geladen, ohne Integritätsprüfung zwischengespeichert und per `new Function` ausgeführt | alles eingebettet, keine Netzwerkanfrage, strikte CSP | Code: `fetch(SQL_BASE…)`, `new Function(src.js…)` |
| **Einzeldatei** | ja, aber registriert `/sw.js`, das in der Einzeldatei nicht existiert (Offline-Start damit nicht gegeben) | ja; Service Worker optional (offen) | Code |
| **Schutz vor Schadcode in Daten (XSS)** | konsequentes Escaping (`esc()`); **Probe negativ** (in keinem Bereich ausgeführt) – gut | nur `textContent`, CSP mit Hashes | Probe |
| **Tests** | keine erkennbar | 135 Unit-/Property-Tests, E2E, Single-File-Prüfung, reproduzierbarer Build | |
| **Wartbarkeit** | ein Skript mit 163 KB in 366 Zeilen, HTML per Template-Strings | Monorepo, TypeScript strict, Paketgrenzen, ADRs | |

## 4. Was FORGE von Studio 0.9 übernehmen sollte

| Idee | Wohin | Status |
|---|---|---|
| Gesamtaufbau der Oberfläche: Seitenleiste (Workspace, eigene Seiten, Anwendungen), Brotkrumen, Import/Backup oben rechts | Phase 4 `ui-kit`, `studio-ui` | [EMPFEHLUNG] |
| Beziehungsdesigner als Graph mit Inspector | 0.3 | [EMPFEHLUNG] |
| Ansichtendesigner „Eine Datenquelle, sechs Perspektiven“ | 0.4 | [EMPFEHLUNG] |
| Dashboard-Designer, Beispiel-Dashboard aus vorhandenen Daten | 0.6 | [EMPFEHLUNG] |
| Vorlagengalerie | 0.1/0.2 | [EMPFEHLUNG] |
| Formelsyntax `[Feld]` statt `{Feld}` (Kontinuität für bestehende Formeln) | Formelspezifikation 0.5 | [OFFEN] – vor 0.5 entscheiden; Speicherung als AST ist von der Syntax unabhängig |
| Drei-Wege-Zusammenführung mit gemeinsamem Basisstand (Konzept passt zum lokalen Mac-Server) | Spike S5 / ADR-0013 | [EMPFEHLUNG] als zu prüfende Variante |
| Fachmodul „Project Leadership OS“ als App-Definition (statt eingebetteter Fremdanwendung) | nach 0.6 | [OFFEN] |

## 5. Was nicht übernommen wird

- Speicherung in `localStorage` und das Schreiben des Gesamtbestands bei jeder Änderung.
- Gleitkommazahlen für Beträge.
- Nachladen und Ausführen von Code aus dem Netz per `new Function`.
- Sofortiges endgültiges Löschen von Feldern.
- Das generische Wertemodell in SQLite.

## 6. Übernahme bestehender Studio-0.9-Daten (Vorschlag)

Studio 0.9 exportiert einen JSON-Schnappschuss (`format: "forge-studio"`, `version: 1`) mit stabilen IDs. Ein Importer in `@forge/vault` kann ihn verlustarm übernehmen:

| Studio 0.9 | FORGE |
|---|---|
| `text`, `long`, `email`, `url`, `date`, `boolean` | gleichnamige Typen (`long` → `long_text`) |
| `number` | `decimal` (Skala aus den vorhandenen Werten ermittelt) |
| `currency` | `currency` EUR, Wert über die kürzeste Dezimaldarstellung exakt in Cent |
| `select` (Optionen als Text) | `single_select` mit erzeugten Options-IDs |
| `relation` | `reference` + Beziehung (Bearbeitung ab 0.3) |
| `formula` | `formula`; Ausdruck bis 0.5 in `x-studio09-expression` erhalten |
| Ansichten, Dashboards | als `x-`-Erweiterungen erhalten, bis die jeweiligen Designer existieren |

Voraussetzung ist eine Export-Datei aus Studio 0.9 mit echten Daten als Testfall.
