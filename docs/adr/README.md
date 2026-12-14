# Architecture Decision Records

Ein ADR dokumentiert genau eine Architekturentscheidung mit Kontext, Alternativen und Konsequenzen. ADRs werden **nicht nachträglich umgeschrieben**; eine geänderte Entscheidung erhält ein neues ADR, das alte wird auf `Ersetzt durch ADR-xxxx` gesetzt. Vorlage: [0000-vorlage.md](0000-vorlage.md).

| ADR | Entscheidung | Status | Kategorie | Umkehrkosten |
|---|---|---|---|---|
| [0001](0001-metadatengetriebene-architektur.md) | Metadatengetriebene Architektur, kein Code in Definitionen | Akzeptiert | [FEST] | sehr hoch |
| [0002](0002-modularer-monolith-typescript-monorepo.md) | Modularer Monolith, TypeScript-Monorepo, Ports & Adapters | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0003](0003-hybrides-datenmodell.md) | Hybrides Datenmodell (Metadaten + physische STRICT-Tabellen + lesbare Views) | Akzeptiert (vorläufig) | [EMPFEHLUNG] | hoch |
| [0004](0004-sqlite-als-primaerer-speicher.md) | SQLite als primärer Speicher ab 0.1, JSON als zweites Format | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0005](0005-eine-datenbank-pro-workspace.md) | Eine Datenbank pro Workspace | Akzeptiert | [EMPFEHLUNG] | mittel–hoch |
| [0006](0006-stabile-ids.md) | Stabile Zufalls-IDs, UUIDv7, getrennt von Key und Label | Akzeptiert | [EMPFEHLUNG] | sehr hoch |
| [0007](0007-geld-und-dezimalzahlen.md) | Geld/Dezimal als skalierte Ganzzahlen | Akzeptiert | [EMPFEHLUNG] | sehr hoch |
| [0008](0008-app-definitionen-als-versioniertes-json.md) | Versioniertes JSON + JSON-Schema, unveränderliche Revisionen | Akzeptiert | [EMPFEHLUNG] | hoch |
| [0009](0009-schemamigrationen-ueber-migrationsplaner.md) | Schemamigration über Diff → Plan → Bestätigung → Transaktion | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0010](0010-aenderungsjournal-und-sync-vorbereitung.md) | Journal, Tombstones, HLC ab 0.1 | Akzeptiert | [EMPFEHLUNG] | hoch |
| [0011](0011-sqlite-wasm-und-opfs.md) | Offizielles SQLite-WASM, `opfs-sahpool`, Worker | Vorläufig | [ANNAHME] | gering |
| [0012](0012-pwa-als-primaere-auslieferung.md) | PWA primär, native Hülle bei Bedarf | Vorläufig | [EMPFEHLUNG] | gering |
| [0013](0013-synchronisationsstrategie.md) | Sync: zuerst lokal/Datei, Zielbild Op-Log; Technologie offen (Zeitpunkt jetzt 0.8, ADR-0056) | Vorgeschlagen | [OFFEN] | mittel |
| [0014](0014-formel-engine.md) | Eigene Formelsprache, AST mit Feld-IDs, kein eval | Akzeptiert | [EMPFEHLUNG] | hoch |
| [0015](0015-ui-technologie.md) | React + TS für UI, Kern frameworkfrei | Vorläufig | [EMPFEHLUNG] | mittel |
| [0016](0016-blob-store.md) | Inhaltsadressierter Blob-Store außerhalb SQLite | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0017](0017-backup-format.md) | Backup-Paket mit SQLite + JSON + Prüfsummen | Akzeptiert | [EMPFEHLUNG] | mittel–hoch |
| [0018](0018-ki-als-optionaler-adapter.md) | KI nur als austauschbarer Adapter für Entwürfe | Akzeptiert | [FEST]/[EMPFEHLUNG] | gering |
| [0019](0019-query-ast-statt-sql.md) | Abfragen als JSON-AST, SQL nur in der Data Engine | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0020](0020-node-red-integration.md) | Node-RED als externe Integrations-/Hintergrundplattform über öffentliche API | Vorgeschlagen (Server-Voraussetzung abgelöst durch 0056) | [FEST]/[EMPFEHLUNG]/[OFFEN] | gering |
| [0021](0021-single-file-build.md) | Vite-Build erzeugt eine einzelne HTML-Datei `forge.html` | Akzeptiert (Dateiname abgelöst durch 0053) | [FEST]/[ANNAHME] | gering |
| [0022](0022-vorkompilierter-schema-validator.md) | JSON-Schema-Validator wird beim Build vorkompiliert (kein eval zur Laufzeit) | Akzeptiert | [EMPFEHLUNG] | gering |
| [0023](0023-formelsyntax-eckige-klammern.md) | Formelsyntax `[Feld]` (wie Studio 3.0), `{Feld}` weiterhin lesbar; gespeichert wird der AST | Akzeptiert | [EMPFEHLUNG] | gering |
| [0024](0024-dashboards-deklarativ.md) | Dashboards als deklarative Widgets (Kennzahl, Gruppierung), ausgewertet exakt in der Data Engine, SVG ohne Bibliothek | Akzeptiert | [EMPFEHLUNG] | gering |
| [0025](0025-volltextsuche-fts5.md) | Volltextsuche mit FTS5, ein Index je Tabelle, Trigger mit Signatur, Wortanfang-Suche | Akzeptiert | [EMPFEHLUNG] | gering |
| [0026](0026-app-vorlagen.md) | App-Vorlagen als offenes JSON-Format, Neuvergabe aller IDs, geprüfte Beispieldaten | Akzeptiert | [EMPFEHLUNG] | gering |
| [0027](0027-datei-und-bildfelder.md) | Datei- und Bildfelder: kodierte Verweise im Feld, Bytes im Blob-Store, Aufräumen nach Karenzzeit, Dateien im Backup | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0028](0028-dokumententresor.md) | Dokumententresor: Versionen aus dem Journal, Vorschau nur Bild/Text (keine CSP-Lockerung für PDF), Dateinamen im Suchindex | Akzeptiert | [EMPFEHLUNG] | gering |
| [0029](0029-verschluesselte-backups-age.md) | Verschlüsselte Backups im Format age (Passwort oder Schlüssel), keine lokale Datenbankverschlüsselung | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0030](0030-wiki-markdown.md) | Wiki: Markdown-Teilmenge als Syntaxbaum (kein innerHTML), Verweise [[Titel]] auf das Hauptfeld, Mitändern beim Umbenennen | Akzeptiert | [EMPFEHLUNG] | gering |
| [0031](0031-zeitstrahl-aus-journal.md) | Zeitstrahl und Verlauf als Lesefunktionen über das Journal, Zusammenfassen kurz aufeinander folgender Änderungen | Akzeptiert | [EMPFEHLUNG] | gering |
| [0032](0032-wissensgraph-mind.md) | Wissensgraph „Mind“: berechnet aus Verknüpfungen und Wiki-Verweisen, deterministisches Layout im Worker, SVG mit Listenansicht | Akzeptiert | [EMPFEHLUNG] | gering |
| [0033](0033-project-leadership-os-als-vorlage.md) | Project Leadership OS als Vorlage auf Plattform-Bausteinen (11 Tabellen, Cockpit, RAID, Formeln) statt eingebetteter Anwendung | Akzeptiert | [EMPFEHLUNG] | gering |
| [0034](0034-formeln-ueber-tabellen-zaehlenwenn-relative-daten.md) | Formeln über Formelfelder verknüpfter Tabellen, COUNTIF/SUMIF mit Excel-Kriterien, relative Datumsfilter „heute ± Tage“ | Akzeptiert | [EMPFEHLUNG] | gering |
| [0035](0035-html-apps-isolierter-runner.md) | Interaktive HTML-Dateien als HTML-Apps: Runner in opaker Sandbox mit eigener CSP (per Boot-Skript), Zustand in FORGE, kein Netzwerk | Akzeptiert | [FEST] | mittel |
| [0036](0036-html-app-in-forge-app-umwandeln.md) | Studio-3.0-Module (HTML-Apps) per Literal-Parser in FORGE-Apps umwandeln, Daten geprüft übernehmen, HTML-App ablösen | Akzeptiert | [EMPFEHLUNG] | gering |
| [0037](0037-allgemeine-html-umwandlung.md) | Allgemeine HTML-Umwandlung: Runner beschreibt gerenderte Formulare/Tabellen, gespeicherte JSON-Listen als Datenquelle, Kandidaten zur Auswahl | Akzeptiert | [EMPFEHLUNG] | gering |
| [0038](0038-feature-katalog.md) | Geprüfter Feature-Katalog: YAML als Quelle, Bestandteile per TS-AST, Nachweise aus Vitest und E2E, Ansicht als Einzeldatei | Akzeptiert | [EMPFEHLUNG] | gering |
| [0039](0039-erscheinungsbild-studio-3.md) | Erscheinungsbild angelehnt an Studio 3.0: Seitenleiste mit Symbolen, Kopfzeile mit Pfad und Backup, Nexus mit Kopfbereich und Kacheln; Violett, hell und dunkel | Akzeptiert | [EMPFEHLUNG] | gering |
| [0040](0040-ziehen-und-graph-ansicht.md) | Ziehen in Kalender und Zeitleiste über Zeiger-Ereignisse und normalen Update-Command; Graph-Ansicht einer Tabelle (Typ graph) | Akzeptiert | [EMPFEHLUNG] | gering |
| [0041](0041-html-apps-robust-laden.md) | HTML-Apps robuster laden: Zeichensatz erkennen, Begleitdateien einbetten (auch Ersatz für CDN-Bibliotheken), Problemanzeige aus dem Runner; CSP-Hashes wie der HTML-Parser | Akzeptiert | [EMPFEHLUNG] | gering |
| [0042](0042-html-datenbruecke.md) | Datenbrücke für HTML-Apps: Freigabe je Tabelle (lesen/schreiben), Durchsetzung im Dienst über normale Commands, window.forge im Runner, Beträge als exakter Text | Akzeptiert | [EMPFEHLUNG] | gering |
| [0043](0043-erscheinungsbild-teil-2.md) | Erscheinungsbild Teil 2: Dialoge mit festem Kopf/Fuß, Symbole statt Sonderzeichen, Dashboard-Kacheln wie das Cockpit, Diagrammreihe 1 violett (Palette neu geprüft) | Akzeptiert | [EMPFEHLUNG] | gering |
| [0044](0044-json-austausch-und-markdown-export.md) | JSON-Export/-Import (forge.data) mit Vorschau, drei Modi inkl. Abgleich (Papierkorb nach Bestätigung), eine Transaktion; Markdown-Export als Tabelle oder Abschnitte | Akzeptiert | [EMPFEHLUNG] | gering |
| [0045](0045-csv-import.md) | CSV-Import über denselben Plan wie JSON (Zeichensatz, Trennzeichen, Werte wie angezeigt, Verknüpfungen über Namen); CSV-Export mit Umfang, Namen und ID-Spalte | Akzeptiert | [EMPFEHLUNG] | gering |
| [0046](0046-netz-freigaben-und-rest-verbindungen.md) | Netz-Freigaben (CSP connect-src aus geprüfter Liste, Standard localhost) und REST-Verbindungen über HttpPort und Importplan | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0047](0047-rest-api-ueber-lokales-relay.md) | Eigene REST-API über ein lokales Relay (Node, ohne Abhängigkeiten): FORGE holt Aufträge ab, Ausführung wie die Datenbrücke mit Freigaben, Schlüssel | Akzeptiert | [EMPFEHLUNG] | gering |
| [0048](0048-app-loeschen.md) | Apps endgültig löschen: Name als Bestätigung, Schnappschuss vorher, alles der App in einer Transaktion (inkl. Journal), Verweise bereinigt | Akzeptiert | [EMPFEHLUNG] | gering |
| [0049](0049-stabilitaetszusage-0-1.md) | Stabilitätszusage ab 0.1: Formate (Plattformschema 4, forge.app 1, forge.backup 1, forge.data 1, forge.template 1, CSV) bleiben lesbar; unveränderliche Kompatibilitäts-Fixtures | Akzeptiert | [FEST] | hoch |
| [0050](0050-mehrfachbearbeitung.md) | Mehrfachbearbeitung markierter Einträge: Feld setzen/leeren, Papierkorb, Wiederherstellen – Vorschau, eine Transaktion, als Ganzes rückgängig | Akzeptiert | [EMPFEHLUNG] | gering |
| [0051](0051-automationen.md) | Eingebaute Automationen in der App-Definition: angelegt/geändert/zeitgesteuert → Bedingung → Felder setzen, Eintrag anlegen, Webhook; keine Schleifen, Protokoll mit Rückgängig | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0052](0052-produktname-cuong-os.md) | Produktname „CUONG OS“ (Logo „C“); technische Bezeichner (forge.*-Formate, window.forge, @forge/*, forge.html) bleiben | Akzeptiert | [FEST] | gering |
| [0053](0053-dateiname-cuong-os-html.md) | Ausgelieferte Datei `cuong-os.html`, Relay `cuong-os-relay.mjs` (löst den Dateinamen aus ADR-0021 ab); Daten bleiben, da an die Herkunft gebunden | Akzeptiert | [FEST] | gering |
| [0054](0054-persoenliches-crm.md) | Persönliches CRM als Nexus-Vorlage, lokale Erinnerungen und Archiv | Akzeptiert | [FEST] | mittel |
| [0055](0055-studio-beziehungen-und-csv.md) | Bestehende Beziehungen bearbeiten und neue Tabellen aus CSV in einer Veröffentlichung anlegen | Akzeptiert | [FEST] | mittel |
| [0056](0056-versionszaehlung-und-roadmap.md) | Versionszählung nach Stand (heute 0.6.0, Plan bis 1.0), Node-RED ohne Server, kein Referenzfall als App; Fahrzeugverwaltung nur Testdatensatz | Akzeptiert | [FEST] | gering |
| [0057](0057-n-m-verknuepfungen.md) | n:m-Verknüpfungen: `options.multiple`, Wert = ID-Liste, Verknüpfungstabelle mit Löschmarken, Lesen per Unterabfrage, Filter wie Mehrfachauswahl, Chips im Formular | Akzeptiert | [FEST] | mittel |
| [0058](0058-life-os.md) | Life OS: Vorlage mit zwölf Tabellen, Lebensbereichen, Scorecard und Automationen; Fokusregeln als Warnung; Fachansicht als nächster Schritt | Akzeptiert | [EMPFEHLUNG] | gering |
| [0059](0059-life-os-cockpit.md) | Life-OS-Cockpit als erster Reiter: Scorecard aus letzter Bewertung (Säulen, gesamt, unvollständig), Fokus-Warnungen, Heute mit Abhaken, Review-Rhythmus, Hinweise | Akzeptiert | [EMPFEHLUNG] | gering |
| [0060](0060-agenten-api.md) | KI-Agenten über die lokale REST-API: OpenAPI 3.1, Freigabe je Tabelle lesen/Vorschlag/schreiben, Vorschläge mit Freigabe und Rückgängig, X-Agent im Journal, Suche | Akzeptiert | [EMPFEHLUNG] | gering |
| [0061](0061-mehrere-datenbanken.md) | Mehrere Datenbanken im Browser (Verzeichnis, Speicherorte aus der ID, Wechseln mit Neuladen); Öffnen und Speichern als Datei im Backup-Format | Akzeptiert | [EMPFEHLUNG] | gering |
| [0062](0062-ai-handover.md) | AI Handover: Markdown für Sprachmodelle (Auftrag, Kontext, Datenmodell, Regeln, Daten, Antwortformat); Vorlagen in der App-Definition, Speichern veröffentlicht nur die Vorlagen | Akzeptiert | [EMPFEHLUNG] | gering |
| [0063](0063-wiki-als-markdown.md) | Wiki komplett in Markdown: Seite als Dokument (YAML-Kopf, # Titel, Inhalt) statt Formular; Ordner mit .md-Dateien als .zip hin und zurück (Zuordnung über forge_id oder Titel) | Akzeptiert | [EMPFEHLUNG] | gering |
| [0064](0064-sqlite-datei-speichern.md) | Datenbank lokal als .sqlite3-Datei speichern (ohne Anhänge, nur ohne Backup-Schutz) und geprüft wieder öffnen; fremde SQLite-Dateien werden abgelehnt | Akzeptiert | [EMPFEHLUNG] | gering |
| [0065](0065-sqlite-datei-mit-dateien.md) | Die SQLite-Datei enthält die gesamte Datenbank: Anhänge und Bilder eingebettet in `_forge_blob_content`, beim Öffnen geprüft entnommen (ersetzt ADR-0064 Punkt 3) | Akzeptiert | [EMPFEHLUNG] | gering |
| [0066](0066-app-verweise.md) | Navigierbare Verweise zwischen Apps und Rückverweise ohne Löschfolgen | Akzeptiert | [FEST] | mittel |
| [0067](0067-obsidian-austausch.md) | Austausch mit Obsidian: Verknüpfungen als [[Name]], Anhänge unter attachments/, Unterordner nach Feld, Notizen auch ohne Inhaltsfeld, „In Obsidian öffnen“ (obsidian://) | Akzeptiert | [EMPFEHLUNG] | gering |
| [0068](0068-sprache-umschalten.md) | Sprache der Oberfläche umschalten (Deutsch/Englisch): deutscher Text als Schlüssel in `__()`, Wörterbuch en.json, Prüfung in lint, Wechsel mit Neuladen, Formate bleiben deutsch, Einführung in Etappen | Akzeptiert | [EMPFEHLUNG] | gering |
| [0069](0069-ai-handover-rueckweg.md) | AI Handover – Rückweg: Abschnitt „Änderungen zurückgeben“ (IDs, JSON-Format), Antwort prüfen und als Vorschläge oder sofort mit Rückgängig übernehmen | Akzeptiert | [EMPFEHLUNG] | gering |
| [0070](0070-eingebettete-bilder.md) | Eingebettete Bilder in Markdown (`![[bild.png]]`, `![Text](pfad.png)`) aus den Bild- und Dateifeldern des Eintrags anzeigen; keine fremden Adressen; keine Wiki-Verweise | Akzeptiert | [EMPFEHLUNG] | gering |
| [0071](0071-automationen-datum-rechnen-hinweis.md) | Automationen: Auslöser „Datum erreicht“ (Datumsfeld ± Tage, einmal je Datum, Verpasstes bis 31 Tage nachholen), Wertquelle Formel, Aktion „Hinweis“ unter „Hinweise“ in der Kopfzeile | Akzeptiert | [EMPFEHLUNG] | gering |
| [0072](0072-ordner-verbinden.md) | Ordner verbinden (Chrome/Edge): Notizen direkt mit einem Markdown-Ordner abgleichen, Stand je Datei mit Prüfsumme, Konflikte nur nach Entscheidung, Umbenennen über forge_id, automatisch alle 30 Sekunden | Akzeptiert | [EMPFEHLUNG] | gering |
| [0073](0073-literaturverwaltung.md) | Literaturverwaltung als Vorlage „Literatur“: Quellen, Leseliste, Zitate, Projekte; BibTeX/RIS einlesen mit Dublettenprüfung, Literaturverzeichnis APA (deutsch), BibTeX/RIS-Export, Zitate [@schlüssel] in jedem Markdown-Feld | Akzeptiert | [EMPFEHLUNG] | gering |
| [0074](0074-arbeitsablaeufe-nach-icm.md) | Arbeitsabläufe nach ICM: Einstieg und Routing in docs/CONTEXT.md, Workflow „Funktionsschritt“ mit fünf Stage-Contracts, Feedback-Protokoll für wiederkehrende Fehler | Akzeptiert | [EMPFEHLUNG] | gering |
| [0075](0075-vorlage-icm-workflow.md) | Vorlage „ICM-Workflow“: Workflows, Stages, Läufe, Freigaben, Verbesserungen; Stage-Contracts als CONTEXT.md-Dateien, in einen Ordner mit Schutz vor Überschreiben | Akzeptiert | [EMPFEHLUNG] | gering |
| [0076](0076-lokale-ki-openai-kompatibel.md) | Lokale KI über OpenAI-kompatible Schnittstelle (LM Studio, Ollama): Handover auf Knopfdruck senden, Antwort in den Rückweg; nur freigegebene Adressen | Akzeptiert | [EMPFEHLUNG] | gering |
| [0077](0077-statusseite-relay.md) | Statusseite des Relays ohne Zugangsschlüssel: läuft, CUONG OS verbunden, Schlüsseltest; /_status ohne Daten; strenge CSP | Akzeptiert | [EMPFEHLUNG] | gering |
| [0078](0078-ki-entwurf-app-definitionen.md) | KI-Entwurf für App-Definitionen: Rohformat mit Namen statt IDs, Normalisierer über Studio-Bausteine, Korrekturschleife, Vorschau; im Studio nur ergänzen | Akzeptiert | [FEST] | gering |
| [0079](0079-mcp-endpunkt-relay.md) | MCP-Endpunkt im Relay (POST /mcp, JSON-RPC, gleicher Schlüssel und Freigaben): Werkzeuge zum Lesen, Schreiben nur als Vorschlag, App-Entwürfe prüfen; stdio-Brücke | Akzeptiert | [EMPFEHLUNG] | gering |
| [0080](0080-mcp-ressourcen-prompts-app-vorschlag.md) | MCP-Ressourcen (cuong-os://…) und -Prompts; neue App aus geprüftem KI-Entwurf als Vorschlag (ab Werk aus), angelegt erst nach Freigabe durch den Designer | Akzeptiert | [EMPFEHLUNG] | gering |
| [0081](0081-mcp-app-ergaenzung-vorschlag.md) | Ergänzung bestehender Apps über MCP: nur Apps mit freigegebener Tabelle, nur sichere Schritte, veröffentlicht nach Freigabe durch den Designer, nicht bei geänderter App | Akzeptiert | [EMPFEHLUNG] | gering |
| [0082](0082-synchronisation-operationsprotokoll.md) | Synchronisation (setzt ADR-0013 um): Operationsprotokoll aus dem Journal, eigener Sync-Server ohne Abhängigkeiten, feldweises LWW nach HLC mit Konfliktliste, Zurückstellen, Definitionen linear | Akzeptiert | [EMPFEHLUNG] | mittel |
| [0083](0083-synchronisation-alltagsbetrieb.md) | Synchronisation im Alltag (ergänzt ADR-0082): Server als launchd-Dienst mit dauerhaftem Schlüssel, Punkt im Systemzustand, „Diesen Wert übernehmen“, Backups und Serververlust ohne Datenverlust | Akzeptiert | [EMPFEHLUNG] | gering |
| [0084](0084-befehlsmenue-und-schnellanlage.md) | Befehlsmenü (Cmd/Strg+K, Lupe) über Orte, Apps, Tabellen, Befehle und die Volltextsuche; Schnellanlage „+ Titel“ als gewöhnlicher Command | Akzeptiert | [EMPFEHLUNG] | gering |
| [0085](0085-nexus-persoenlich.md) | Nexus persönlich: Favoriten (Stern, Karte, zuerst im Befehlsmenü), Fällig über alle Apps mit Abhaken als Command, Karte „Neue Hinweise“, Karten anpassen; pro Gerät, nicht synchronisiert | Akzeptiert | [EMPFEHLUNG] | gering |
| [0086](0086-direktbearbeitung-in-der-tabelle.md) | Direktbearbeitung in der Tabelle: eigener Modus, einzeilige Feldarten in der Zelle, Speichern als record.update mit Version, Tastatur wie in einer Tabellenkalkulation, neue Zeile am Ende | Akzeptiert | [EMPFEHLUNG] | gering |
| [0087](0087-zusammenfassungen-rollups.md) | Zusammenfassungen (Rollups): Feldtyp „rollup“ mit Anzahl, Summe, Minimum, Maximum und Ja/Nein-Auswertungen über n:1 rückwärts und n:m, als korrelierte SQL-Unterabfrage, filter- und sortierbar, nicht im Journal und nicht im Sync | Akzeptiert | [FEST] | mittel |
| [0088](0088-aufgaben-zentral.md) | Aufgaben zentral: Seite mit allen offenen Einträgen der Fällig-Quellen aus allen Apps (überfällig, heute, 7 Tage, später, ohne Datum), Abhaken mit Rückgängig, „+ Aufgabe“ mit Datum, Filter nach App | Akzeptiert | [EMPFEHLUNG] | gering |
| [0089](0089-kalender-ueber-alle-apps.md) | Kalender über alle Apps: Monatsraster mit Tagesliste aus Kalenderquellen (Tabelle, Beginn, optional Ende), ohne eigene Wahl die Aufgabenquellen, nur lesen, höchstens 62 Tage je Abfrage | Akzeptiert | [EMPFEHLUNG] | gering |
