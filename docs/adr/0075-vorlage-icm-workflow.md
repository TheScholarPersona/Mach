# ADR-0075: Vorlage „ICM-Workflow“ mit Stage-Contracts als CONTEXT.md-Dateien

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-13
- **Umkehrkosten:** gering (Vorlage und Kennzeichen `x-cuong-icm`; die erzeugten Dateien sind gewöhnliches Markdown)
- **Erweitert:** ADR-0026 (App-Vorlagen), ADR-0054 (Kennzeichen für Fachvorlagen), ADR-0072 (Ordner verbinden), ADR-0074 (Arbeitsabläufe nach ICM)

## Kontext

ADR-0074 bildet die eigenen Arbeitsabläufe dieses Repositorys nach der Interpretable Context Methodology (ICM) ab: Ordner mit
`CONTEXT.md`, nummerierte Stages mit Inputs, Ablauf, Outputs, Verify und Review Gate. Gewünscht ist, solche Workflows auch in
CUONG OS zu planen und zu verfolgen – welche Stages es gibt, welcher Lauf wo steht, wer was freigegeben hat und was aus Fehlern
gelernt wurde – und daraus die Dateien zu erhalten, die ein Agent (z. B. Claude Code) liest.

## Entscheidung

1. [FEST] **Vorlage „ICM-Workflow“** (`schema/templates/icm.forgetemplate.json`, Kennzeichen `x-cuong-icm: 1`) mit den Tabellen
   Workflows (Name, Zweck, Status, Ordner, Regeln, Referenzen), Stages (Workflow, Nr. 1–99, Ausführung Skript/Agent/Mensch/
   Agent + Mensch, Inputs, Ablauf, Outputs, Prüfung, Freigabe nötig, Was wird freigegeben), Läufe (Kanban nach Status: Geplant,
   Läuft, Entwurf, Freigegeben, Blockiert, Fehlgeschlagen, Veraltet; Stage, Regelstand, Eingaben), Freigaben (Lauf, Stage,
   Entscheidung, von, Datum, Begründung) und Verbesserungen (Beobachtung, Ursache, Änderung, Test – entspricht dem
   Feedback-Protokoll aus ADR-0074). Beispiel-Workflow „Wissensintegration“ mit vier Stages, zwei Läufen und einer Freigabe.
2. [FEST] **Stage-Contracts** (`icmContracts` im App-Dienst, reine Funktionen in `packages/app-service/src/icm.ts`): aus einem
   Workflow entstehen `<ordner>/CONTEXT.md` (Zweck, Regeln, Stage-Tabelle mit Links, Referenzen) und je Stage
   `<ordner>/stages/NN_name/CONTEXT.md` mit den Abschnitten Inputs, Ablauf, Outputs, Verify, Review Gate in dieser Reihenfolge.
   Ordnernamen werden aus Namen abgeleitet (Umlaute umschrieben, nur `a-z0-9_`), wenn das Feld „Ordner“ leer ist.
3. [FEST] **Review Gate**: Bei „Freigabe nötig“ endet die Stage mit „nach dem Schreiben stoppen und auf eine menschliche Freigabe
   warten“ und nennt die nächste Stage; sonst verweist sie direkt auf die nächste Stage oder endet als letzte.
4. [FEST] **Hinweise statt Sperren**: fehlende Inputs oder Outputs, doppelte Nummern und Freigaben ohne Angabe werden im Dialog
   gemeldet; die Dateien entstehen trotzdem (mit „(nicht festgelegt)“).
5. [FEST] **Ausgabe**: ansehen, je Datei oder alles als Markdown kopieren, als eine .md-Datei speichern oder (Chrome/Edge, File
   System Access) in einen gewählten Ordner schreiben. Gleiche Dateien bleiben unberührt; Dateien mit anderem Inhalt werden erst
   nach „Ersetzen“ überschrieben, damit von Hand verfeinerte Verträge nicht verloren gehen.
6. [EMPFEHLUNG] Läufe, Freigaben und Verbesserungen bleiben gewöhnliche Einträge; eine Automatik, die Läufe startet oder Agenten
   aufruft, gehört nicht in diese Vorlage (keine Zugangsdaten, kein Netzwerk).

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Nur Dokumentation (ADR-0074) ohne Vorlage | kein Überblick über Läufe und Freigaben; Verträge müssten von Hand gepflegt werden |
| Eigene Ansicht „Workflow-Editor“ | mehr Code; Tabellen, Formulare und Kanban der Plattform reichen |
| Dateien ohne Rückfrage überschreiben | zerstört von Hand ergänzte Verträge |

## Folgen

- Positiv: ICM-Workflows lassen sich in CUONG OS pflegen und als Ordnerstruktur für Agenten ausgeben.
- Negativ: Die Verträge im Ordner und die Einträge können auseinanderlaufen; maßgeblich ist, was zuletzt geschrieben wurde.
- [OFFEN] Rückweg Ordner → Einträge (Einlesen geänderter CONTEXT.md-Dateien) ist nicht vorgesehen.
