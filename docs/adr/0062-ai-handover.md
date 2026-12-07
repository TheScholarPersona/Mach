# ADR-0062: AI Handover – Markdown für Sprachmodelle mit Vorlagen in der App-Definition

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-07
- **Umkehrkosten:** gering (optionale Eigenschaft `handovers` im Format v1; ohne sie verhält sich jede App wie bisher)

## Kontext

Der Anwender möchte je Tabelle, je App und später je Funktion ein „AI Handover“ erzeugen: ein Markdown-Dokument, das er kopiert und in ein
Sprachmodell (z. B. Claude, ChatGPT) einfügt. Das Handover soll anpassbar sein. Gewählt wurde: **Vorlagen stehen in der App-Definition.**
Der Markdown-Export (ADR-0044) liefert nur Daten; einem Sprachmodell fehlen Auftrag, Bedeutung der Felder und Regeln.

## Entscheidung

1. [FEST] **Aufbau des Dokuments:** `# AI Handover: <Name>`, danach die Abschnitte **Auftrag**, **Kontext** (App, Tabellen, Anzahl, Ansicht),
   **Datenmodell** (Feld, Typ, Pflicht, Auswahlwerte, Verknüpfungsziel, Formelquelle, Prüfregeln), **Regeln** (Automationen), **Daten**
   (wie der Markdown-Export, als Tabelle oder Abschnitt je Eintrag) und **Antwortformat**. Kontext, Datenmodell, Regeln und Daten sind
   abschaltbar; Auftrag und Antwortformat sind freier Text mit den Platzhaltern `{{app}}`, `{{tabelle}}`, `{{datum}}`, `{{anzahl}}`.
2. [FEST] **Vorlagen in der Definition** (`handovers`, höchstens 50, IDs `hnd_…`): Name, Beschreibung, Tabellen mit optionaler Ansicht,
   Auftrag, Antwortformat, Abschnitte, Höchstzahl der Einträge (Standard 200, höchstens 2000), Darstellung, ausgeschlossene Felder.
   Ohne Tabellen gilt eine Vorlage für die ganze App. Sie reisen mit Vorlagen-Export, Backup und Revisionsverlauf.
3. [FEST] **Speichern veröffentlicht sofort**, ändert aber nur `handovers`: Der Dienst ersetzt die Liste in der aktiven Definition, erhöht
   die Revision und veröffentlicht über Plan und Migration; enthält der Plan etwas anderes als den sicheren Metadaten-Schritt, wird abgelehnt.
   Ein offener Entwurf übernimmt die Vorlagen (Revision = neue aktive + 1). Nur die Rolle Designer darf speichern; erzeugen darf jede Rolle (auch „user“),
   die die App lesen darf.
4. [FEST] **Daten wie in der Ansicht:** Filter (mit relativen Datumswerten) und Sortierung kommen aus der gewählten Ansicht; abgewählte Felder
   werden weder beschrieben noch übergeben; das Primärfeld bleibt immer. Verknüpfungen erscheinen mit Namen.
5. [FEST] **Kein Rückweg in dieser Stufe:** Die Antwort des Sprachmodells wird nicht automatisch übernommen. Das Dokument verlässt CUONG OS
   erst, wenn der Anwender kopiert oder speichert – kein Netzzugriff, kein Schlüssel.
6. [EMPFEHLUNG] Token-Schätzung als Zeichen ÷ 4; sie dient nur der Orientierung.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Vorlagen im Arbeitsbereich (Einstellungen) | gewählt wurde die App-Definition: Vorlagen gehören zur App und reisen mit ihr |
| Vorlagen nur im Browser (localStorage) | gehen beim Gerätewechsel und im Backup verloren |
| Direkter Aufruf eines Sprachmodells aus CUONG OS | braucht Schlüssel und Netzfreigabe; widerspricht „lokal zuerst“ – über Relay/Agenten-API (ADR-0060) später möglich |
| Speichern über den Studio-Entwurf | zwingt für eine Textvorlage durch Entwurf und Veröffentlichen |

## Folgen

- Entfernt das Studio eine Tabelle, ein Feld oder eine Ansicht, werden die Verweise in Vorlagen gestrichen; die Prüfung meldet verbliebene
  ungültige Verweise (`handover.table_missing`, `handover.view_missing`, `handover.view_table`, Warnung `handover.field_missing`).
- Jedes Speichern einer Vorlage erzeugt eine neue Revision der App (im Verlauf sichtbar).
- [OFFEN] **Funktionsvorlagen** (z. B. „Life OS – Wochenreview“) und ein **Rückweg** (Antwort als JSON prüfen und als Vorschlag übernehmen,
  vgl. ADR-0060) folgen per eigenem ADR.
