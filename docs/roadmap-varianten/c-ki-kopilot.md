# Variante C – KI als Kopilot

**Leitidee:** Die vorhandenen Bausteine (lokale KI über LM Studio oder Ollama, MCP-Endpunkt, KI-Assistent mit Quellen, KI-Entwürfe) werden
zu einem Kopiloten, der über alle Apps hinweg findet, zusammenfasst und vorschlägt – und Schreibaktionen nur nach Freigabe ausführt.
Alles bleibt lokal; ohne KI läuft CUONG OS unverändert.

Zurück zur [Übersicht](README.md).

## Für wen und wann [EMPFEHLUNG]

- Wenn viel Wissen in CUONG OS liegt (Wiki, Literatur, Projekte, Gespräche) und das Wiederfinden und Verdichten die eigentliche Arbeit ist.
- Wenn ein Rechner mit lokaler KI (z. B. Mac mini oder MacBook mit LM Studio) verfügbar ist.

## Etappen

| Version | Richtwert | Inhalt |
| --- | --- | --- |
| **0.7** | Januar | Pflichtteil: `main`, Gerätetest, Sync-Test. Zusätzlich Messung: Antwortqualität und Dauer des Assistenten mit 2–3 lokalen Modellen auf den eigenen Daten. |
| **0.8** | Februar–März | **Bedeutungssuche:** lokaler Suchindex mit Embeddings über die lokale KI, neben der Volltextsuche; „ähnliche Einträge“ an jedem Datensatz; der Assistent holt Quellen über diesen Index. Index liegt in SQLite und lässt sich jederzeit neu aufbauen. |
| **0.9** | April | **Zusammenfassen und Verdichten:** Wochen- und Projektzusammenfassung, Gesprächsnotizen am CRM-Kontakt verdichten, offene Zusagen erkennen – immer mit Quellenverweisen, Ergebnis als Vorschlag. |
| **1.0** | Mai–Juni | Freigabe des Kerns wie in `roadmap-2027.md`; KI ausdrücklich optional. Abnahme: jede KI-Antwort hat prüfbare Quellen, jede Schreibaktion einen Journaleintrag und Rückgängig. |
| **1.1** | Juli–August | **Vorschläge ausführen:** Der Kopilot schlägt mehrere Änderungen als Paket vor (Aufgaben anlegen, Felder setzen, Verweise ergänzen); Vorschau wie beim Probelauf der Automationen (ADR-0092), Freigabe wie ADR-0093, danach Ausführung als Commands. |
| **1.2** | September–Oktober | **Automationen mit KI-Schritt:** z. B. neues Dokument → Zusammenfassung und Schlagwörter vorschlagen. Läuft nur, solange CUONG OS geöffnet ist und die lokale KI erreichbar ist. |
| **2.0** | Ende 2027 | Persönliche Wissensbasis: Fragen über Jahre hinweg, Jahresrückblick mit Quellen; KI-Zugriff über MCP für andere Werkzeuge mit feinen Freigaben je App. |

## Was dafür wegfällt oder später kommt

- Ende-zu-Ende-Verschlüsselung des Syncs rückt nach 2.0 (Risiko bewusst tragen oder Sync nur im eigenen Tailscale-Netz).
- Mobile Verbesserungen nur, wenn sie für den Kopiloten nötig sind; auf dem iPhone ist der Kopilot nur nutzbar, wenn der Mac mit KI erreichbar ist.
- Integrationen (`forge-cli`, Node-RED) entfallen in 2027.

## Risiken [ANNAHME]

- Qualität hängt am lokalen Modell und an der Hardware; auf schwachen Geräten ist es langsam.
- Schreibaktionen der KI sind die heikelste Stelle; jede Lockerung der Freigaben braucht ein ADR.
- Embeddings vergrößern die Datenbank spürbar; Index muss abschaltbar und neu aufbaubar sein.
- Keine Cloud-KI: Wer später eine nutzen will, braucht eine eigene Entscheidung zur Datenweitergabe.

## Nötige Entscheidungen [OFFEN]

- ADR „Versionsplan 2027“ (KI-Schwerpunkt passt zu ADR-0056 Version 1.0).
- ADR „Lokaler Bedeutungsindex“ (Speicherort, Größe, Neuaufbau, welche Felder).
- ADR „KI-Vorschläge ausführen“ (Paketgröße, Freigabe, Protokoll, Rückgängig).

## Woran man Erfolg misst

- Eine Frage zum eigenen Wissen liefert in unter 20 Sekunden eine Antwort mit mindestens einer richtigen Quelle.
- Wochenzusammenfassung wird in der Regel ohne große Korrektur übernommen.
- Keine Schreibaktion ohne Freigabe; jede ist rückgängig zu machen.
