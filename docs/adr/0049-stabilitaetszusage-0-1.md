# ADR-0049: Stabilitätszusage ab FORGE 0.1 und Kompatibilitäts-Fixtures

- **Status:** Akzeptiert
- **Kategorie:** [FEST]
- **Datum:** 2026-12-02
- **Umkehrkosten:** hoch (die Zusage gilt gegenüber Daten, die Anwender bereits gespeichert haben)

## Kontext

FORGE wird ab jetzt mit echten Daten genutzt. Ohne feste Zusage könnte eine spätere Version Backups, Exporte oder den Browserspeicher
früherer Versionen nicht mehr lesen – unbemerkt, weil die Tests nur mit Daten der aktuellen Version laufen.

## Entscheidung

1. [FEST] **Version 0.1.0** ist die erste Version mit Stabilitätszusage (`package.json`, in der Oberfläche als „Studio · 0.1.0“).
2. [FEST] **Diese Formate von 0.1 bleiben für alle späteren Versionen lesbar:**

   | Format | Version in 0.1 | Wo festgelegt |
   |---|---|---|
   | Arbeitsbereich im Browser (SQLite, Plattformschema) | 4 | `PLATFORM_SCHEMA_VERSION`, `packages/data-engine/src/platform/migrations.ts` |
   | App-Definition `forge.app` | `formatVersion` 1 | `schema/`, `CURRENT_FORMAT_VERSION` |
   | Backup `forge.backup` (ZIP mit SQLite, JSON, Dateien) | 1 | ADR-0017, `packages/vault/src/format.ts` |
   | Verschlüsseltes Backup (age mit Passwort oder Schlüssel) | age v1 | ADR-0029 |
   | Datenaustausch `forge.data` | 1 | ADR-0044 |
   | Vorlage `forge.template` | 1 | `TEMPLATE_FORMAT_VERSION` |
   | CSV-Export (Semikolon, BOM, Werte wie angezeigt in de-DE) | – | ADR-0045 |

   „Lesbar“ heißt: Eine spätere Version öffnet den Arbeitsbereich (über Plattform-Migrationen), stellt das Backup wieder her
   bzw. importiert die Datei **ohne Verlust**. Exakte Beträge, Datumswerte, Verknüpfungen, Dateien, Papierkorb und IDs bleiben erhalten.
   Neue Versionen dürfen **neue** Formatversionen schreiben; das Lesen der alten bleibt (Projektregel 8, Upgrader statt Umschreiben).
3. [FEST] **Kompatibilitäts-Fixtures:** `packages/app-service/test/fixtures/compat-0.1/` enthält Dateien, die Version 0.1 geschrieben hat
   (Backup offen und mit Passwort, `forge.data`, CSV, Vorlage). Sie werden **nie geändert oder gelöscht**. Der Test
   `packages/app-service/test/compat/compat-0.1.test.ts` liest sie in jeder Version und läuft in `pnpm run verify`. Er darf strenger,
   aber nie lockerer werden. Das Erzeugungsskript (`generate-0.1.gen.test.ts`) bleibt als Nachweis und überschreibt nichts.
4. [EMPFEHLUNG] Jede künftige Version mit geänderter Formatversion legt einen eigenen Ordner `compat-<version>/` mit eigenen Fixtures an.
5. [FEST] Das Passwort der Fixture-Datei steht offen im Repository (`compat-0.1.ids.ts`). Es schützt nur Testdaten und ist kein Geheimnis im Sinne von Projektregel 4.

## Folgen

- Der Fixture-Test hat beim Erstellen einen Fehler gefunden: CSV-Exporte enthalten bei Datei- und Bildfeldern nur den Dateinamen,
  der Import lehnte die Zeile deshalb ab. Jetzt meldet der CSV-Import solche Spalten als „ignoriert“ und lässt vorhandene Dateien unverändert.
  Dateien gehen per JSON oder Backup mit.
- [ANNAHME] Die Zusage betrifft Formate, nicht die Oberfläche oder die interne API des Workers; beide dürfen sich ändern.
- [OFFEN] Gerätetest der Version 0.1 auf iPhone und iPad (`docs/geraetetest-0.1.md`) steht beim Anwender aus.
