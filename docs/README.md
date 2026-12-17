# NEXUS / FORGE – Architekturdokumentation

> **Produktname seit 2026-12-02: CUONG OS** ([ADR-0052](adr/0052-produktname-cuong-os.md)). „FORGE“ in diesem Dokumentensatz meint dasselbe Produkt; technische Bezeichner (`forge.*`-Formate, `window.forge`) bleiben. Die ausgelieferte Datei heißt seit ADR-0053 `cuong-os.html` (in älteren Dokumenten `forge.html`).

Stand: 2026-11-28 · Status: **Entwurf zur Entscheidung** · Gilt für: FORGE 0.1 bis 1.0

Diese Dokumentation ist das Architekturkonzept für FORGE, den metadatengetriebenen App-Baukasten der Plattform NEXUS. Sie soll dauerhaft im Repository gepflegt werden und für Menschen wie für LLMs ohne Vorwissen verständlich sein.

## Kennzeichnung von Aussagen

Jede wesentliche Aussage ist einer von vier Kategorien zugeordnet. Diese Unterscheidung ist verbindlich und soll bei jeder Änderung beibehalten werden.

| Kennzeichen | Bedeutung | Wer darf es ändern? |
|---|---|---|
| **[FEST]** | Festgelegte Anforderung aus dem Projekt-Handover oder durch den Anwender bestätigt. | Nur der Anwender. |
| **[EMPFEHLUNG]** | Vorläufige Architekturempfehlung. Gilt, bis ein ADR sie ändert. | ADR mit Begründung. |
| **[ANNAHME]** | Technische Annahme, die noch durch einen Test oder Spike bestätigt werden muss. | Ergebnis eines Spikes. |
| **[OFFEN]** | Noch nicht entschiedene Frage. Hat einen Zeitpunkt, bis zu dem sie entschieden sein muss. | ADR. |

## Inhalt

| # | Dokument | Arbeitsauftrag (Handover §17) |
|---|---|---|
| 00 | [Überblick und Einordnung](architecture/00-ueberblick.md) | Zusammenfassung, Kernentscheidungen |
| 01 | [Systemarchitektur](architecture/01-systemarchitektur.md) | 1 |
| 02 | [Variantenvergleich](architecture/02-variantenvergleich.md) | 3, 16 (Open Source) |
| 03 | [Datenmodell und SQLite-Integration](architecture/03-datenmodell-und-sqlite.md) | 4, 5 |
| 04 | [App-Definitionsschema](architecture/04-app-definitionsschema.md) | 6 |
| 05 | [Module und Schnittstellen](architecture/05-module-und-schnittstellen.md) | 7, 8 |
| 06 | [Persistenz und Synchronisation](architecture/06-persistenz-und-synchronisation.md) | 9 |
| 07 | [Sicherheitskonzept](architecture/07-sicherheit.md) | 10 |
| 08 | [Migrationsstrategie](architecture/08-migrationen.md) | 11 |
| 09 | [Backup und Wiederherstellung](architecture/09-backup-und-wiederherstellung.md) | 12 |
| 10 | [Teststrategie](architecture/10-teststrategie.md) | 13 |
| 11 | [MVP und Implementierungsreihenfolge](architecture/11-mvp-und-implementierungsreihenfolge.md) | 14, 15 |
| 12 | [Risiken, technische Schulden, Irreversibilität](architecture/12-risiken-und-irreversibilitaet.md) | 16, Irreversibilität |
| 13 | [Roadmap Datenbank](architecture/13-roadmap-datenbank.md) | Weiterentwicklung von Datenmodell, Abfragen, Pflege, CLI und Sync |
| –  | [Entwicklungsroadmap 2027](roadmap-2027.md) | Planungsvorschlag 0.7–2.0; Versionsfolge [OFFEN] bis ein ADR ADR-0056 ersetzt |
| –  | [Einstieg und Routing (ICM)](CONTEXT.md) | Arbeitsabläufe für Menschen und Agenten (ADR-0074) |
| –  | [Workflow „Funktionsschritt“](workflows/funktionsschritt/CONTEXT.md), [Workflow „Feature-Katalog“](workflows/feature-katalog/CONTEXT.md) und [Feedback-Protokoll](feedback/README.md) | Stage-Contracts, wiederkehrende Fehler |
| –  | [Architecture Decision Records](adr/README.md) | 2 |
| –  | [Spike S1·S3·S6: SQLite-WASM, OPFS, Tabs, Einzeldatei](spikes/S1-S3-S6-sqlite-opfs-singlefile.md) | Ergebnisse |
| –  | [Spike S4: Verschlüsselte Backups und lokale Verschlüsselung](spikes/S4-verschluesselung.md) | Ergebnisse, Gerätetest offen |
| –  | [Vergleich mit „FORGE Studio 0.9“](vergleich/forge-studio-0.9.md) | Referenz für Phase 4 |
| –  | [Vergleich mit „FORGE Studio 3.0“](vergleich/forge-studio-3.0.md) | Referenz für 0.3–1.0 und Integrationen |
| –  | [Funktionsparität mit Studio 3.0](paritaet-studio-3.0.md) | Verlauf der Ausbaustufen A–K; abgelöst durch den Feature-Katalog |
| –  | [Gerätetest 0.1 (iPhone, iPad, Mac)](geraetetest-0.1.md) | Checkliste pro Release |
| –  | [Lasttest und Messwerte](benchmarks.md) | Stabilisierung 0.1 (50 000 Einträge) |
| –  | [Feature-Katalog](feature-katalog.md) | Geprüfte Funktionsübersicht (YAML unter `catalog/`, Nachweise aus Tests) |
| –  | [JSON-Schema der App-Definition](../schema/forge-app-definition.v1.schema.json) und [Beispiel](../schema/examples/fahrzeugverwaltung.forge.json) | 6 |

## Empfohlene Lesereihenfolge

1. [00 Überblick](architecture/00-ueberblick.md): die zehn wichtigsten Entscheidungen auf einer Seite.
2. [12 Risiken und Irreversibilität](architecture/12-risiken-und-irreversibilitaet.md): was später nur schwer zu ändern ist.
3. [11 MVP](architecture/11-mvp-und-implementierungsreihenfolge.md): was als Nächstes gebaut wird.
4. Die übrigen Dokumente nach Bedarf.

## Pflegeregeln

- Architekturentscheidungen werden **nur über ADRs** geändert. Ein ADR wird nie umgeschrieben, sondern durch ein neues ersetzt (`Status: Ersetzt durch ADR-00xx`).
- Ändert ein Spike eine **[ANNAHME]**, wird das Ergebnis in `docs/spikes/` dokumentiert und die betroffenen Dokumente werden angepasst.
- Das JSON-Schema in `schema/` ist **normativ**. Bei Widersprüchen zu Prosa gilt das Schema; der Widerspruch wird als Fehler behoben.

## Life OS

Der [Produktentwurf](produkt/life-os.md) bildet den Rahmen „Life OS — Unified Life Design Framework“ auf Tabellen, Abläufe und Regeln ab. [ADR-0058](adr/0058-life-os.md) beschreibt Vorlage und nächsten Schritt (Fachansicht), [ADR-0057](adr/0057-n-m-verknuepfungen.md) die dafür gebauten n:m-Verknüpfungen. Die Vorlage steht unter `schema/templates/lifeos.forgetemplate.json` und entsteht aus `packages/studio-core/test/templates/lifeos.ts`.

## Persönliches CRM

Der [Produktentwurf](produkt/persoenliches-crm.md) beschreibt Ansichten und Abnahme. [ADR-0054](adr/0054-persoenliches-crm.md) dokumentiert Definition, Datenhaltung und Datenschutz. Die Vorlage steht unter `schema/templates/crm.forgetemplate.json`, die Fachansicht unter `apps/forge-web/src/ui/crm.ts`. Der Browserlauf in `tests/e2e/forge-web.e2e.mjs` installiert sie über die Galerie. Für ein vorhandenes Chromium kann beim Prüflauf `CHROMIUM_PATH` gesetzt werden.

## Beziehungen und CSV im Studio

1. Unter **Beziehungen** die Zeile mit Quelle, Feld und Ziel suchen. Auch **Archivieren** an einer beteiligten Tabelle öffnet die blockierenden Beziehungen.
2. **Beziehung lösen** zeigt die Anzahl belegter Zuordnungen. Bei **Zieltabelle ändern** zusätzlich die neue Tabelle und für jedes verwendete alte Ziel einen gültigen Eintrag auswählen. Gleichnamige Einträge sind anhand ihrer internen IDs unterscheidbar.
3. Änderung in den Entwurf übernehmen, betroffene Definitionen prüfen und **Veröffentlichen** bestätigen. Eine Tabelle mit weiteren ein- oder ausgehenden Beziehungen bleibt geschützt. Eine beziehungsfreie Tabelle zuerst archivieren und veröffentlichen. **Endgültig löschen** ist anschließend ein eigener bestätigter Vorgang.
4. Zur Wiederherstellung unter **Daten & Sicherung → Schnappschüsse** den Stand vor der betreffenden Revision wählen. Dabei wird der gesamte Arbeitsbereich wiederhergestellt. Den mitgesicherten unveröffentlichten Entwurf bei Bedarf im Studio verwerfen.
5. Unter **Tabelle aus CSV importieren** eine lokale Datei wählen, neue Tabelle benennen, Kopf und Vorschau prüfen. Eine Spalte **ID** ausdrücklich als Text bestätigen. **Tabelle in Entwurf übernehmen** und **Veröffentlichen** legt alle Zeilen an. Vorher kann der Entwurf verworfen werden.

[ADR-0055](adr/0055-studio-beziehungen-und-csv.md) beschreibt die Transaktionsgrenze und den Umgang mit Schnappschüssen. Die Fachtests liegen unter `packages/app-service/test/studio-data.test.ts`, der Browserlauf unter `tests/e2e/forge-web.e2e.mjs`.
