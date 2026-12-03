# ADR-0026: App-Vorlagen als offenes JSON-Format mit Neuvergabe aller IDs

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-11-30
- **Ergänzt:** [ADR-0006](0006-stabile-ids.md) (stabile IDs), [ADR-0008](0008-app-definitionen-als-versioniertes-json.md) (Definition als JSON)
- **Umkehrkosten:** gering (eigenes Dateiformat neben dem Backup; keine Änderung an Fachdaten)

## Kontext

Studio 3.0 bietet Vorlagen und einen lokalen „Marktplatz“ (Paritätsliste Zeile 12). Eine App soll sich als Vorlage speichern, als Datei weitergeben und
beliebig oft neu anlegen lassen. Physische Namen (Tabellen, Spalten, Suchindex) leiten sich aus IDs ab (Regel 5) – eine zweimal installierte Vorlage darf
also nie dieselben IDs tragen.

## Entscheidung

1. [FEST] Dateiformat `forge.template`, Version 1: `{ format, formatVersion, template { name, description?, createdAt, forgeVersion? }, definition, sampleData? }`.
   `sampleData` = Datensätze je Tabellen-ID im offenen JSON-Feldformat (Dezimalzahlen als Text, Auswahl als Options-ID, Verknüpfung als vorlageninterne Kennung). Endung `.forgetemplate.json`.
2. [FEST] Beim Installieren erhalten **alle** IDs der Definition neue Werte (App, Tabellen, Felder, Optionen, Beziehungen, Indizes, Ansichten, Formulare, Abschnitte, Navigation, Dashboards, Widgets, Filter).
   Ersetzt werden genau die String-**Werte**, die einer alten ID entsprechen – Formel-AST, Filter, Navigation und Dashboards bleiben dadurch konsistent; Freitext bleibt unverändert.
   Revision beginnt bei 1; Name und Key werden bei Bedarf eindeutig gemacht („… (2)“).
3. [FEST] Vorlagen von außen sind nicht vertrauenswürdig: Größe ≤ 8 MB, höchstens 5 000 Beispieldatensätze, nur skalare Zellen; danach volle Prüfung der Definition (`loadDefinition`)
   und der Beispielwerte mit denselben Regeln wie beim Anlegen (Pflicht, Regeln, Typen) – in **einer** Transaktion. Scheitert ein Datensatz, bleibt die App leer und die Meldung nennt Tabelle und Feld.
4. [EMPFEHLUNG] Gespeicherte Vorlagen liegen in der Arbeitsbereichs-Datenbank (`_forge_template`, Plattform-Migration 3) und sind damit Teil jedes Backups.
5. [EMPFEHLUNG] Beispieldaten sind beim Speichern einer eigenen Vorlage **standardmäßig aus** (Datenschutz beim Weitergeben); die Oberfläche warnt, wenn sie eingeschaltet werden.
6. [EMPFEHLUNG] Eingebaute Vorlagen liegen als offene Dateien unter `schema/templates/` und werden von Tests auf Fehler- und Warnungsfreiheit geprüft.

## Folgen

- Vorlagen sind unabhängig vom Backup-Format weitergebbar und mit jedem Texteditor lesbar.
- Ein Online-Marktplatz ist nicht vorgesehen (lokal-first); Vorlagen werden als Dateien geteilt. [OFFEN] Signierte Vorlagen, falls später ein Austausch zwischen Personen gewünscht ist.
