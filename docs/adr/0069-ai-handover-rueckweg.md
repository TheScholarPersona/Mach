# ADR-0069: AI Handover – Rückweg: Antwort als Änderungen prüfen und übernehmen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-08
- **Umkehrkosten:** gering (optionaler Abschnitt `sections.changes` im Format v1; Vorschläge nutzen die vorhandene Agenten-API)
- **Erweitert:** ADR-0062 (löst dort den [OFFEN]-Punkt „Rückweg“; Punkt 5 „Kein Rückweg in dieser Stufe“ gilt damit nicht mehr)

## Kontext

Das AI Handover (ADR-0062) bringt Daten zum Sprachmodell, aber nicht zurück: Schlägt das Modell Änderungen vor, muss der Anwender sie von
Hand abtippen. Gewünscht ist ein Rückweg, bei dem nichts ungeprüft in die Daten gelangt. Für Agenten gibt es bereits Vorschläge mit Freigabe
(ADR-0060): geprüft beim Anlegen, ausgeführt als normaler Command mit Journal und Rückgängig.

## Entscheidung

1. [FEST] **Abschnitt „Änderungen zurückgeben“** (`sections.changes`, nur mit `true`; fehlend = aus, damit bestehende Handovers gleich
   bleiben): Die Daten enthalten dann die ID jedes Eintrags (Tabelle: erste Spalte „ID“, Abschnitte: Zeile „ID“), und das Dokument beschreibt
   das Antwortformat – ein JSON-Codeblock `{"cuong": "aenderungen", "aenderungen": [{ "aktion", "tabelle", "id", "werte", "begruendung" }]}`
   mit den Aktionen `anlegen`, `aendern`, `loeschen`, den änderbaren Feldern je Tabelle und höchstens 100 Änderungen.
2. [FEST] **Lesen ist rein** (`parseHandoverReply`): Gesucht wird zuerst in Codeblöcken (```json vor anderen), dann im ganzen Text, dann
   zwischen erster „{“ und letzter „}“. Englische Schlüssel (`action`, `table`, `values`, `reason`) werden ebenfalls verstanden.
   Kein `eval`; Länge (1 Mio. Zeichen), Anzahl (100) und Felder je Änderung (200) sind begrenzt. Fehlerhafte Positionen werden einzeln gemeldet.
3. [FEST] **Prüfen gegen die App** wie bei einem Vorschlag eines Agenten: Tabelle (ID, Schlüssel oder Name), Eintrag (nur lebende),
   Felder (Schlüssel, ID oder Bezeichnung), Werte (Auswahl per Bezeichnung, deutsche Zahlen- und Datumsformate), Pflichtfelder und Regeln.
   Verknüpfungen dürfen den Namen des Ziel-Eintrags nennen; aufgelöst wird nur ein eindeutiger Name (wie beim Import).
4. [FEST] **Übernehmen nur auf Auswahl:** `check` ändert nichts; `propose` legt die gewählten als Vorschläge mit der Kennung `ai-handover` an
   (Freigabe unter „Integrationen“); `apply` legt sie an und gibt sie sofort frei. Jede Änderung ist ein eigener Command mit Akteur
   `api:ai-handover`, Journal und Rückgängig; die Oberfläche bietet ein gemeinsames „Rückgängig“ für alle übernommenen.
5. [EMPFEHLUNG] Jede Rolle, die die App lesen darf, kann übernehmen – wie das Freigeben von Vorschlägen; Strukturänderungen sind nicht möglich.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Antwort direkt als Import (JSON/CSV) | der Import kennt keine Begründung je Änderung, keine Einzelauswahl und kein Löschen einzelner Einträge |
| Eigenes Vorschlagsformat neben ADR-0060 | doppelte Prüf- und Ausführungslogik; die Agenten-Vorschläge haben Freigabe, Journal und Rückgängig schon |
| IDs immer in den Daten | verändert bestehende Handovers und kostet Token, auch wenn kein Rückweg gewünscht ist |
| Direkter Aufruf des Sprachmodells | widerspricht „lokal zuerst“ (siehe ADR-0062) |

## Folgen

- Vorschläge aus dem Handover erscheinen unter „Integrationen“ neben denen der Agenten und zählen zur Höchstzahl offener Vorschläge (500).
- Die Prüfung ist eine Momentaufnahme: Ändert sich ein Eintrag zwischen Prüfen und Übernehmen, gilt beim Ändern der aktuelle Stand.
- [OFFEN] Funktionsvorlagen (z. B. „Life OS – Wochenreview“) bleiben offen.
- [OFFEN] Dateien und Bilder können über den Rückweg nicht gesetzt werden.
