# ADR-0112: AI Handover in „Mein Tag“

- **Status:** Akzeptiert (ergänzt 0062, 0069 und 0111)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-28
- **Umkehrkosten:** gering (ein Knopf und zwei fertige Aufträge; keine gespeicherten Daten)

## Kontext

Der Anwender möchte das AI Handover auch in „Mein Tag“ (ADR-0111). Das Handover einer Tabelle kennt Affirmation, Fokus und Termine nicht,
und der allgemeine Auftrag passt weder zum Planen noch zum Auswerten eines Tages.

## Entscheidung

1. [FEST] **Kein zweiter Weg:** „AI Handover …“ in „Mein Tag“ öffnet den vorhandenen Dialog. Vorschau, Kopieren, Speichern, lokale KI (ADR-0076) und Rückweg mit Freigabe (ADR-0069) gelten unverändert. Ohne Klick verlässt nichts das Gerät.
2. [EMPFEHLUNG] **Zwei fertige Aufträge:** „Mein Tag planen“ und „Mein Tag auswerten“. Ab 17 Uhr oder nach dem Abschluss ist „auswerten“ vorgewählt, sonst „planen“. Beide lassen sich ändern und als Vorlage speichern.
3. [FEST] **Wenig Daten:** Übergeben werden höchstens je 30 Einträge aus „Tage“, offenen „Aufgaben“ (ohne Notizen) und „Ziele“. Journal, Bewertungen, Visionen und Reviews gehören nicht dazu.
4. [FEST] **Stand des Tages im Auftrag:** Affirmation, Ziel, Vorsatz, Fokus und Termine von heute stehen im Auftragstext, auch noch nicht gespeicherte Eingaben. Dort sieht und kürzt sie der Anwender vor dem Kopieren.
5. [FEST] **Rückweg ist an:** Der Auftrag verlangt höchstens einen Eintrag je Datum. Empfohlene Aufgaben werden „Heute wichtig“ und erscheinen in „Mein Tag“ als Vorschlag; den Fokus wählt der Anwender.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Eigener KI-Dialog für den Tag | doppelte Prüf- und Freigabelogik |
| Vorlagen in die App-Definition schreiben | ändert bestehende Apps, und der Stand des Tages wäre nicht enthalten |
| Ganze App übergeben | gibt private Einträge wie das Journal weiter, ohne dass sie für den Tag nötig sind |

## Folgen

- Der Dialog nimmt fertige Aufträge des Aufrufers an (`presets`). Die Dienst-API bleibt gleich.
- [ANNAHME] Die Ansichten „Offen“ und „Alle Ziele“ der Vorlage gibt es noch. Fehlt „Offen“, stehen alle Aufgaben zur Übergabe; der Dialog zeigt das an.
