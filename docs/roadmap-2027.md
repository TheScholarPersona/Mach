# CUONG OS – Entwicklungsroadmap 2027

**Stand: 20. Dezember 2026 · verbindlich nach [ADR-0099](adr/0099-versionsplan-2027.md).** Monate sind Richtwerte, keine Veröffentlichungstermine.
Gewählt aus vier Varianten ([Roadmap-Varianten](roadmap-varianten/README.md)): **erst verlässlich, dann iPhone und Alltag.**

CUONG OS soll ein persönliches, lokal betriebenes Betriebssystem sein: Wissen, Projekte, Beziehungen und Entscheidungen an einem Ort,
mit eigenen Apps und optionaler KI. Die nächste Stufe verbindet die vorhandenen Apps enger und macht den täglichen Einsatz auf mehreren
Geräten verlässlich.

## Ausgangslage

- [FEST] **Seit 0.6.0 in `main`:**
  - Nexus und Studio, persönliches Wiki, Projekte, CRM und Life OS.
  - App-Verweise und Rückverweise innerhalb derselben Datenbank.
  - Mehrere lokale SQLite-Datenbanken.
  - CSV-Import mit automatischen IDs.
  - SQLite-Export mit Anhängen.
  - Manueller Markdown-Austausch mit Obsidian.
- [FEST] **Mit PR #11 in `main` (`724b98e`):**
  - KI-Antworten prüfen und übernehmen (ADR-0069), lokale KI über LM Studio oder Ollama (ADR-0076).
  - KI-Entwürfe für Apps (ADR-0078).
  - Markdown-Bilder, lokaler Ordnerabgleich (ADR-0072), Literaturverwaltung (ADR-0073), neue Automationen, ICM-Workflows (ADR-0075).
  - Relay-Statusseite (ADR-0077).
  - MCP-Endpunkt für lokale KI mit Ressourcen und Prompts; KI schlägt neue Apps und Ergänzungen bestehender Apps vor, die der Designer
    freigibt (ADR-0079 bis ADR-0081).
  - **Synchronisation zwischen Geräten** über einen eigenen Sync-Server (`cuong-os-sync.mjs`, ADR-0082): Apps, Einträge und Dateien,
    feldweises Zusammenführen mit Konfliktliste. Damit ist der Inhalt von 0.8 nach ADR-0056 gebaut, **noch ohne Ende-zu-Ende-Verschlüsselung**.
- [FEST] **Ebenfalls mit PR #11 in `main`:**
  - Sync im Alltag (ADR-0083): Server als Dienst, Backup und Wiederherstellung synchronisierter Datenbanken und des Server-Datenordners.
  - Befehlsmenü mit Schnellanlage (ADR-0084), Nexus persönlich mit Favoriten und „Fällig“ (ADR-0085).
  - Direktbearbeitung in der Tabelle (ADR-0086), Zusammenfassungen (Rollups, ADR-0087).
  - Aufgaben zentral (ADR-0088), Kalender über alle Apps (ADR-0089), Dokumente zentral (ADR-0090).
  - KI-Assistent mit Quellen über die lokale KI (ADR-0091).
  - Automationen: Probelauf (ADR-0092) und Freigaben (ADR-0093), ohne Ausführung bei geschlossener App.
  - Verweise im Markdown über Tabellen und Apps mit Rückverweisen, Umbenennen und Prüfliste (ADR-0094).
- [FEST] **Im Entwicklungsbranch, noch nicht in `main`:**
  - SharePoint-Paket: Apps als Listen in SharePoint Online (ADR-0095).
  - Planung für Tag und Woche mit Fokus und Verschieben (ADR-0096).
  - Jahresplanung: Ziele nach Quartal mit Fortschritt, Aufgaben je Monat, Zielquellen mit Vorschlag (ADR-0097).
  - Offline-Start: Begleitdatei `cuong-os-sw.js` hält die Seite im Browser vor (ADR-0098); in Chromium nachgewiesen.
- [OFFEN] **Noch nicht nachgewiesen:**
  - Manueller Gesamttest auf iPhone, iPad und Mac.
  - Durchgängiger Wiederherstellungstest auf den Zielgeräten.
  - Kalter Offline-Start auf dem iPhone (umgesetzt mit ADR-0098; Gerätetest Punkt 19 steht aus).
  - Sync im Alltag: iPhone und Mac über einen Mac mini im Tailscale-Netz, auch nach Offline-Arbeit.
- Hinweis: Der Ordnerabgleich (ADR-0072) ist kein Gerätesync; dafür gibt es jetzt ADR-0082.

## Teil A: Verlässlich zuerst – bis 1.0 [FEST]

Bis 1.0 kommen neue Funktionen nur dazu, wenn sie ein Freigabekriterium erfüllen oder einen Befund beheben (ADR-0099).

| Version | Richtwert | Schwerpunkt und Ergebnis |
| --- | --- | --- |
| **0.7** | Januar | **Konsolidierung.** Entwicklungsbranch nach `main`. Gerätetest nach [Checkliste 0.7](geraetetest-0.7.md) (mit kaltem Offline-Start) und Sync-Test auf iPhone, iPad, Mac und Mac mini, auch nach Offline-Arbeit. Befunde als Issues oder in `docs/feedback/`, dann beheben. |
| **0.8** | Februar | **Verschlüsselter Sync (wählbar).** Entwurf [ADR-0100](adr/0100-sync-ende-zu-ende-verschluesselung.md): Raumschlüssel, Gerätebeitritt, Schlüsselverlust und Wiederherstellung. Ende-zu-Ende-Verschlüsselung der Operationen und Dateien je Raum wählbar; in verschlüsselten Räumen sieht der Server nur Chiffrat, Klartext-Räume bleiben möglich. Wiederherstellungstests mit verschlüsseltem Server-Datenordner. |
| **0.9** | März | **Härtung.** Updates mit alten Datenbanken (Kompatibilitäts-Fixtures, ADR-0049), Integritätsprüfung beim Start, Benutzerhandbuch und Aktualisierungsanleitung, Feature-Katalog nur mit nachgewiesenen Funktionen. |
| **1.0** | Ende März | **Freigabe**, wenn die Kriterien unten erfüllt sind. Verschiebt sich 1.0, verschiebt sich Teil B mit. |

**Ausnahme [FEST]:** Auf ausdrücklichen Wunsch entstand im Januar die erste Stufe des Anwendungsservers mit zentraler SQLite-Datenbank
([ADR-0113](adr/0113-anwendungsserver-mit-zentraler-sqlite.md)). Die Kriterien für 1.0 ändern sich dadurch nicht. Stufe 2 (mehrere Personen)
und Stufe 3 (offline) sind [OFFEN].

## Teil B: iPhone und Alltag – nach 1.0 [EMPFEHLUNG]

| Version | Richtwert | Schwerpunkt und Ergebnis |
| --- | --- | --- |
| **1.1** | April–Mai | **Bedienung mit dem Daumen.** Leiste unten mit Start, Heute, Erfassen, Suchen und Mehr; Einstieg „Heute“; Schnellerfassen mit Datumserkennung („morgen“, „fr“, „24.12.“); Diktat; Foto als Dokument. Grundlage: Vergleich von vier Bedienkonzepten im Dezember 2026 (Empfehlung „Daumen“, auf dem Desktop zusätzlich die Befehlszeile). Übernahme mit eigenem ADR und E2E bei 390 px. |
| **1.2** | Juni–Juli | **Erinnern und übernehmen.** Erinnerungen auf dem iPhone über Web Push vom Sync-Server oder ein Kalender-Abo (ADR vorher). Inhalte aus anderen Apps übernehmen, per Kurzbefehl oder über die Dateien-App. |
| **1.3** | August–Oktober | **Planung im Alltag.** Wochenrückblick, Gewohnheiten als Haken, Zeitblöcke in der Tagesplanung (baut auf ADR-0096 und ADR-0097 auf). |
| **2.0** | Ende 2027 | **Rund ums Jahr.** Jahresrückblick; HTML-Apps, Vorlagen und Einstellungen zwischen Geräten synchronisieren (ADR-0082, offene Punkte). |

## Zurückgestellt, ohne Termin [FEST]

Was gebaut ist, bleibt erhalten und gepflegt: Relay, REST-API, Webhooks, MCP, lokale KI, KI-Assistent, SharePoint-Paket.
Ein zurückgestellter Punkt kommt nur über ein neues ADR in den Plan.

- **Integrationen** (Variante D): `forge-cli`, Node-RED-Baustein, Integrations-API auf dem Sync-Server, SharePoint in beide Richtungen.
- **KI-Ausbau** (Variante C): Suche nach Bedeutung, Zusammenfassungen, KI-Schritte in Automationen.
- **Datenmodell:** Feldtypen Autonummer, Adresse und Geo mit Kartenansicht (melden „geplant nach 1.0“).
- **Automationen bei geschlossener App:** Der Sync-Server bräuchte dafür Klartext-Daten; das widerspricht der Verschlüsselung aus 0.8.
- **Auswertungen** über alle Apps (bisher 1.3).

## Nächste Arbeitspakete

1. Gerätetest und Sync-Test nach [Checkliste 0.7](geraetetest-0.7.md); Befunde als Issues oder in `docs/feedback/`.
2. Entwicklungsbranch (ADR-0095 bis ADR-0099) nach `main` bringen.
3. Ende-zu-Ende-Verschlüsselung des Syncs: Entwurf [ADR-0100](adr/0100-sync-ende-zu-ende-verschluesselung.md) entscheiden, dann umsetzen.
4. Liste der Härtungspunkte für 0.9 aus den Befunden ableiten.

## Freigabekriterien für 1.0

- Bestehende Datenbanken lassen sich nach einem Update öffnen; Datensätze, Anhänge und Verweise bleiben erhalten (Kompatibilitäts-Fixtures, ADR-0049).
- Ein externes, verschlüsseltes Backup lässt sich in einer getrennten Datenbank wiederherstellen. Nach erneutem Öffnen werden Inhalte, Anhänge und Rückverweise geprüft.
- Die Kernabläufe funktionieren offline auf den vorgesehenen Geräten; der kalte Offline-Start auf dem iPhone ist nachgewiesen (ADR-0098, Gerätetest Punkt 19). Chromium-Tests ersetzen keinen Safari- oder iPhone-Test.
- **Synchronisation:**
  - Zwei Geräte gleichen sich nach Offline-Arbeit ab, ohne stillen Datenverlust; überschriebene Werte erscheinen in der Konfliktliste.
  - Ein Plattform-Update mit Sync-Daten läuft durch.
  - Der Datenordner des Sync-Servers ist Teil des Backup-Konzepts.
  - Ende-zu-Ende-Verschlüsselung ist verfügbar und nachgewiesen: In einem verschlüsselten Raum sieht der Server keine Inhalte. Sie ist wählbar, nicht Pflicht (ADR-0100).
- Keine bekannten kritischen Datenverlustfehler. Single-File-HTML, Aktualisierungsanleitung und Benutzerhandbuch sind geprüft.
- Die wichtigen Anwendungsfälle sind mit überprüfbaren Abnahmekriterien im Feature-Katalog belegt (ADR-0038). Der Umfang der deutschen und englischen Oberfläche ist dokumentiert.

## Architekturprinzipien

- [FEST] Local-first und SQLite bleiben gesetzt. Der Anwendungsserver (ADR-0113) ist eine zusätzliche Betriebsart mit demselben Kern.
- [FEST] Die eigenständige HTML-Datei bleibt verfügbar (ADR-0021). Neue Apps nutzen die vorhandene Runtime und Studio-Struktur.
- [FEST] SQLite, Markdown, CSV und JSON halten Daten portabel.
- [FEST] Kritische Änderungen sind nachvollziehbar (Journal) und rückgängig zu machen.
- [FEST] Der Sync-Server bleibt austauschbar und ohne Fachlogik (ADR-0082); jede Erweiterung braucht ein ADR.
- [FEST] Die Kernfunktionen bleiben ohne KI nutzbar. Datenzugriff und Schreibaktionen der KI bleiben unter persönlicher Kontrolle (Freigaben, Vorschläge).
- [FEST] Fahrzeug- und Immobilienverwaltung sind keine Produktfunktionen (ADR-0056).
