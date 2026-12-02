# Kompatibilitäts-Fixtures FORGE 0.1 (ADR-0049)

Diese Dateien hat FORGE 0.1.0 geschrieben (`../../compat/generate-0.1.gen.test.ts`, 2026-12-02).
Jede spätere Version muss sie lesen können; geprüft in `../../compat/compat-0.1.test.ts`.

**Nie ändern, nie löschen, nie neu erzeugen** (Projektregel 8). Neue Fälle kommen in einen neuen Ordner.

| Datei | Inhalt |
|---|---|
| `workspace.forgebackup` | Backup `forge.backup` v1, Plattformschema 4: App „Fahrzeugverwaltung“ mit 2 Fahrzeugen, 1 Halter (Verknüpfung), 1 Foto, 1 Eintrag im Papierkorb |
| `workspace-passwort.forgebackup.age` | Dasselbe Backup, mit Passwort verschlüsselt (age, scrypt 2¹⁸); Passwort in `compat-0.1.ids.ts` |
| `fahrzeugverwaltung.forge-data.json` | Datenexport `forge.data` v1 der ganzen App |
| `fahrzeuge.csv` | CSV-Export der Fahrzeuge mit ID-Spalte (de-DE, Semikolon, BOM) |
| `fahrzeugverwaltung.forge-template.json` | Vorlage `forge.template` v1 mit Daten |
