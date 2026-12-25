# ADR-0099: Versionsplan 2027 – erst verlässlich, dann iPhone und Alltag

- **Status:** Akzeptiert; Punkt 4 präzisiert durch [ADR-0100](0100-sync-ende-zu-ende-verschluesselung.md): Verschlüsselung des Syncs muss verfügbar und nachgewiesen sein, ist aber wählbar
- **Kategorie:** [FEST] (Reihenfolge und Zurückgestelltes) / [EMPFEHLUNG] (Monate als Richtwerte)
- **Datum:** 2026-12-20
- **Löst ab:** ADR-0056 Punkt 1, nur den Versionsplan (0.7 Datenmodell · 0.8 Synchronisation · 0.9 Integrationen · 1.0 KI). Die Zählung nach erreichtem Umfang und ADR-0056 Punkt 2 bis 4 gelten weiter.
- **Umkehrkosten:** gering (Planung, Dokumente und eine Meldung im Code; keine Format- oder Datenänderung)

## Kontext

Der Versionsplan aus ADR-0056 passt nicht mehr zum gebauten Stand:

- Die Synchronisation (dort 0.8) ist gebaut (ADR-0082, ADR-0083), noch ohne Ende-zu-Ende-Verschlüsselung.
- Viele KI-Grundlagen (dort 1.0) sind vorhanden: lokale KI, MCP, KI-Entwürfe, Assistent mit Quellen (ADR-0076 bis ADR-0081, ADR-0091).
- Auch der Alltag ist weiter als geplant: Rollups, Befehlsmenü, Aufgaben, Kalender und Planung (ADR-0084 bis ADR-0090, ADR-0096 bis ADR-0098).

Offen sind dagegen Nachweise: Gerätetest, Sync im Alltag, Wiederherstellung auf den Zielgeräten und Verschlüsselung des Syncs.

Im Dezember 2026 lagen vier Roadmap-Varianten zur Auswahl:

- A „Verlässlich zuerst“
- B „iPhone und Alltag“
- C „KI als Kopilot“
- D „Offen und verbunden“

Der Anwender hat am 2026-12-20 gewählt: **erst A, dann B.**

## Entscheidung

1. [FEST] **Bis 1.0 nur Verlässlichkeit.** Neue Funktionen kommen vor 1.0 nur dazu, wenn sie ein Freigabekriterium (Punkt 4) erfüllen oder einen Befund aus Tests beheben.

   | Version | Richtwert | Inhalt |
   | --- | --- | --- |
   | **0.7** | Januar 2027 | Konsolidierung: Branch nach `main`, Gerätetest (`docs/geraetetest-0.1.md`) und Sync-Test auf iPhone, iPad, Mac und Mac mini, Befunde beheben |
   | **0.8** | Februar | Ende-zu-Ende-Verschlüsselung des Syncs, Gerätebeitritt per Schlüssel oder QR-Code, Wiederherstellungstests. Vor dem Code ein eigenes ADR (Bedrohungsmodell, Schlüsselverlust, Wiederherstellung), das die offene Frage aus ADR-0082 Punkt 10 beantwortet |
   | **0.9** | März | Härtung: Updates mit alten Datenbanken, Integritätsprüfung beim Start, Benutzerhandbuch, Feature-Katalog nur mit nachgewiesenen Funktionen |
   | **1.0** | Ende März | Freigabe nach den Kriterien in Punkt 4 |

2. [FEST] **Nach 1.0 iPhone und Alltag.**

   | Version | Richtwert | Inhalt |
   | --- | --- | --- |
   | **1.1** | April–Mai | Bedienung mit dem Daumen: Leiste unten, Einstieg „Heute“, Schnellerfassen mit Datumserkennung, Diktat, Foto als Dokument. Grundlage ist der Vergleich von vier Bedienkonzepten (Experiment vom Dezember 2026, Empfehlung „Daumen“ mit „Heute“ und Datumserkennung). Das Konzept wird mit eigenem ADR und E2E übernommen |
   | **1.2** | Juni–Juli | Erinnerungen auf dem iPhone (Web Push über den Sync-Server oder Kalender-Abo, eigenes ADR). Inhalte aus anderen Apps übernehmen (Kurzbefehl, Dateien-App) |
   | **1.3** | August–Oktober | Wochenrückblick, Gewohnheiten als Haken, Zeitblöcke in der Planung |
   | **2.0** | Ende 2027 | Jahresrückblick; HTML-Apps, Vorlagen und Einstellungen synchronisieren |

3. [FEST] **Zurückgestellt, ohne Termin.** Was gebaut ist, bleibt erhalten und gepflegt: Relay, REST-API, Webhooks, MCP, lokale KI, SharePoint-Paket.
   - Integrationen aus dem alten 0.9: `forge-cli`, Node-RED-Baustein, Integrations-API auf dem Sync-Server, SharePoint in beide Richtungen (Variante D).
   - KI-Ausbau: Suche nach Bedeutung, Zusammenfassungen, KI-Schritte in Automationen (Variante C).
   - Feldtypen Autonummer, Adresse und Geo (alter Plan 0.7).
   - Automationen bei geschlossener App: Dafür bräuchte der Sync-Server Klartext-Daten, was der Verschlüsselung aus 0.8 widerspricht.

   Ein zurückgestellter Punkt kommt nur über ein neues ADR in den Plan.

4. [FEST] **Freigabekriterien für 1.0:**
   - Bestehende Datenbanken öffnen nach einem Update mit allen Datensätzen, Anhängen und Verweisen (ADR-0049).
   - Ein verschlüsseltes Backup lässt sich in einer getrennten Datenbank wiederherstellen.
   - Zwei Geräte gleichen sich nach Offline-Arbeit ab, ohne stillen Datenverlust. Der Sync ist Ende-zu-Ende-verschlüsselt, und der Datenordner des Sync-Servers ist Teil des Backup-Konzepts.
   - Der kalte Offline-Start auf dem iPhone ist nachgewiesen (Gerätetest Punkt 19, ADR-0098).
   - Es gibt keine bekannten kritischen Datenverlustfehler.
   - Benutzerhandbuch und Aktualisierungsanleitung sind geprüft.
   - Die Kernabläufe sind im Feature-Katalog mit Nachweisen belegt (ADR-0038).

5. [FEST] **Meldungen im Code nennen keine Version mehr für Zurückgestelltes.** Nicht unterstützte Feldtypen melden „noch nicht unterstützt (geplant nach 1.0)“.

## Alternativen

- **C „KI als Kopilot“ zuerst:** größter Hebel bei viel Wissen, aber abhängig von Hardware und mit offenen Fragen zur Kontrolle von Schreibaktionen. Ohne verlässliche Grundlage riskanter.
- **D „Offen und verbunden“ zuerst:** passt in die Arbeitsumgebung, vergrößert aber Angriffsfläche und Pflegeaufwand, bevor der Sync verschlüsselt ist.
- **B vor A:** schneller sichtbarer Nutzen auf dem iPhone, aber tägliche Nutzung ohne nachgewiesene Wiederherstellung und Verschlüsselung gefährdet die Daten.

## Folgen

- `docs/roadmap-2027.md` beschreibt diesen Plan. Dokument 11 §4.4 und `release/README.md` verweisen auf dieses ADR.
- Die vier Varianten liegen als Nachweis der Abwägung unter [`docs/roadmap-varianten/`](../roadmap-varianten/README.md).
- [EMPFEHLUNG] Jeder Monat endet mit einem Release und einem kurzen Abgleich gegen diesen Plan. Verschiebt sich 1.0, verschiebt sich B mit.
- [OFFEN] Kanal für Erinnerungen (Web Push oder Kalender-Abo) entscheidet ein eigenes ADR in 1.2.
- [ANNAHME] Die Monate setzen voraus, dass der Gerätetest im Januar keine grundlegenden Safari-Probleme zeigt.
