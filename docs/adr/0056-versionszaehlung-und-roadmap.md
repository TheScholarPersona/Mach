# ADR-0056: Versionszählung nach Stand, Node-RED ohne Server, kein Referenzfall als App

- **Status:** Akzeptiert; der Versionsplan in Punkt 1 ist ersetzt durch [ADR-0099](0099-versionsplan-2027.md)
- **Kategorie:** [FEST]
- **Datum:** 2026-12-07
- **Löst ab:** in ADR-0020 die Voraussetzung „Server aus 0.7“ für die Node-RED-Anbindung; in ADR-0013 den Zeitpunkt „Beginn von 0.7“ (jetzt: Beginn von 0.8)
- **Umkehrkosten:** gering (Planung und Bezeichnungen; keine Format- oder Datenänderung)

## Kontext

Die Prüfung der Roadmap am 2026-12-07 ergab: Der Code steht bei der alten Planung von 0.6 (Dashboards) und hat Automationen aus 0.8 vorgezogen,
die Versionsnummer lautete aber 0.1.0. Doku 11 beschrieb 0.2–0.8 noch als Zukunft. Zwei Aussagen der Dokumentation widersprachen dem gebauten Stand:

1. ADR-0020 und Doku 11 setzen für die Node-RED-Anbindung den Sync-Server aus 0.7 voraus. Gebaut ist sie ohne Server (ADR-0047 lokales Relay, ADR-0051 Webhooks).
2. Doku 11 verlangt den „Referenzfall Immobilienverwaltung“ ab 0.3 als Abnahmetest jeder Version. Es gibt ihn nicht. Der Anwender will weder eine
   Immobilien- noch eine Fahrzeugverwaltung im Produkt.

## Entscheidung

1. [FEST] **Versionszählung nach erreichtem Umfang:** Der Stand vom 2026-12-07 ist **0.6.0**. Neuer Plan (Doku 11 §4.4): 0.6.x Gerätetest ·
   0.7 Datenmodell vervollständigen (n:m-Oberfläche, Rollup, Autonummer, Adresse/Geo mit Karte) · 0.8 Synchronisation · 0.9 Integrationen
   (`forge-cli`, Node-RED-Baustein, Integrations-API auf dem Server) · 1.0 KI. Meldungen im Code nennen diese Versionen („ab CUONG OS 0.7“);
   Meldungen zu Beziehungen verweisen statt auf eine Version auf den vorhandenen Weg „Beziehungen → Beziehung lösen / Zieltabelle ändern“ (ADR-0055).
2. [FEST] **Node-RED braucht keinen Server.** Solange CUONG OS geöffnet ist, gelten das lokale Relay (REST-API, ADR-0047) und Webhooks aus
   Automationen (ADR-0051). Der Sync-Server aus 0.8 **ergänzt** das um Zugriffe bei geschlossenem CUONG OS (0.9); die Abwägung gegen
   Ende-zu-Ende-Verschlüsselung (Doku 06 §3.1) bleibt Teil der Sync-Entscheidung (ADR-0013).
3. [FEST] **Kein Referenzfall als App.** Die „Immobilienverwaltung“ entfällt ersatzlos. Abnahme jeder Version sind der Feature-Katalog mit Nachweisen
   (ADR-0038), die Kompatibilitäts-Fixtures (ADR-0049) und der Gerätetest. Die **Fahrzeugverwaltung ist kein Produktbestandteil**: nicht beim Start,
   nicht in der Galerie (ADR-0054), und die Diagnose-Aktion „Beispieldaten einfügen“ (Fahrzeugdaten) ist entfernt. Sie bleibt nur als
   **Testdatensatz** (`schema/examples/fahrzeugverwaltung.forge.json`, Tests) und in den unveränderlichen 0.1-Fixtures (Projektregel 8).
4. [EMPFEHLUNG] Die geplante Analyse des Grist-Formats entfällt: Das hybride Datenmodell (ADR-0003) ist umgesetzt und hat sich bewährt.

## Folgen

- Doku 11 §4 enthält Stand, Lücken und Plan; §1–§3 bleiben als Nachweis des ursprünglichen 0.1-Plans.
- Die Stabilitätszusage (ADR-0049) bezieht sich weiter auf alle Formate ab 0.1.0; die Fixtures heißen weiter `compat-0.1`.
- [OFFEN] Ob die Tests den Fahrzeug-Datensatz später durch einen neutralen Testdatensatz ersetzen, ist eine Aufräumfrage ohne Wirkung auf das Produkt.
