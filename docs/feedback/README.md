# Feedback und Verbesserung des Ablaufs

Hier werden **wiederkehrende** Fehler und Reibungen gesammelt und in Regeln übersetzt (ICM, „Edit-Source-Prinzip“, ADR-0074).
Eine einmalige Korrektur bleibt im Code. Ein Fehler, der sich wiederholen kann, führt zu einer Änderung an der Quelle: an einem
Stage-Contract, an `docs/CONTEXT.md` oder – am besten – an einer automatischen Prüfung.

## Ablauf

1. Beobachtung im [Protokoll](protokoll.md) unter „Offen“ eintragen (Vorlage unten).
2. Ursache eingrenzen: fehlende Regel, unklare Regel, fehlende Prüfung, Werkzeugverhalten.
3. Änderung vorschlagen. Eine Prüfung per Skript ist besser als eine Regel in Prosa.
4. Ein Agent schlägt Änderungen an Regeln vor, setzt sie aber nur mit Freigabe des Anwenders um. Das gilt für `CLAUDE.md`, ADRs und
   Stage-Contracts.
5. Nach Umsetzung den Eintrag nach „Umgesetzt“ verschieben, mit Ort der Regel bzw. Prüfung.

## Vorlage

```markdown
### F-NNN Kurztitel
- Beobachtung: Was ist passiert, wie oft?
- Betroffene Stage: 0X_…
- Ursache: …
- Änderung: Regel/Prüfung, wo?
- Test: Woran erkennt man, dass es wirkt?
- Status: vorgeschlagen | freigegeben | umgesetzt (Ort)
```

Keine Zugangsdaten, persönlichen Daten oder Modellkennungen in Einträgen.
