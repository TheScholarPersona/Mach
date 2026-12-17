# ADR-0085: Nexus persönlich – Favoriten, Fälliges, Hinweise

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Startseite), [FEST] (Speicherort der Einstellungen, Abhaken als gewöhnlicher Command)
- **Datum:** 2026-12-14
- **Umkehrkosten:** gering (eine Workspace-Einstellung `nexus`, Lesemethoden und ein Command-Aufruf; kein Schema, keine Migration)
- **Baut auf:** ADR-0071 (Hinweise aus Automationen), ADR-0082 (Workspace-Einstellungen werden nicht synchronisiert),
  ADR-0084 (Befehlsmenü), Roadmap 2027, Arbeitspaket 5 („Nexus persönlich“).

## Kontext

Nexus zeigte Apps, Systemzustand und zuletzt Bearbeitetes, aber nichts, was heute ansteht. Was man oft braucht, war nur
über die App erreichbar. Hinweise aus Automationen standen nur hinter der Glocke. Die Startseite ließ sich nicht anpassen.

Für den Speicherort der persönlichen Einstellungen standen zwei Varianten zur Wahl:

- **A:** pro Gerät in der Datenbank (Workspace-Einstellung), im Backup enthalten, nicht synchronisiert.
- **B:** synchronisiert über die Operationen von ADR-0082 (größer, braucht eine neue Op-Art).

Gewählt wurde Variante A.

## Entscheidung

1. [FEST] **Speicherort:** Workspace-Einstellung `nexus` mit `favorites`, `due` und `cards` (`packages/app-service/src/nexus-personal.ts`).
   - Sie liegt in der Datenbank. Damit ist sie in Backups und Datenbankkopien enthalten, wird aber nicht synchronisiert.
     Auf Mac und iPhone kann die Startseite also verschieden aussehen.
   - Die Einstellung wird tolerant gelesen: Unbekanntes fällt weg, neue Karten werden in Standardreihenfolge ergänzt.
   - Höchstens 50 Favoriten und 20 Fällig-Quellen.
2. [EMPFEHLUNG] **Favoriten:** Stern an Eintrag (im Formular), Tabelle und Dashboard (neben dem App-Namen, je nach Reiter).
   - Die Karte „Favoriten“ auf Nexus zeigt sie mit Art und Ort und erlaubt das Entfernen.
   - Im Befehlsmenü stehen Favoriten ohne Eingabe ganz vorn, mit Eingabe haben sie einen Vorsprung (Gruppe `favorite`).
   - Gelöschte oder unbekannte Ziele fallen aus der Anzeige, bleiben aber gespeichert. Ein wiederhergestellter Eintrag
     ist so wieder Favorit.
3. [FEST] **Fällig:** Unter „Startseite anpassen“ wählt man Tabellen mit Datums- oder Zeitpunktfeld.
   - Vorgeschlagen wird ein Datumsfeld, bevorzugt mit „fällig/termin/frist/datum“ im Namen. Als Erledigt-Feld wird eine
     Auswahl mit „erledigt/fertig/done …“ oder ein Ja/Nein-Feld vorgeschlagen.
   - Gezeigt werden überfällige Einträge, Einträge von heute und die nächsten 7 Tage, ohne erledigte Einträge.
   - Die Abfrage läuft über `runQuery` mit Filter in der Data-Engine; die Oberfläche schreibt kein SQL.
   - Zeitpunkte zählen nach dem lokalen Kalendertag des Geräts. Die Obergrenze ist die lokale Mitternacht nach dem
     Zeitfenster, Tage werden kalendarisch gerechnet (Sommerzeit verschiebt nichts).
   - Abhaken setzt das Erledigt-Feld (Ja bzw. die erste „erledigt“-Auswahl) als gewöhnliches `record.update` mit
     erwarteter Version: Journal, Rückgängig und Synchronisation wie jede Änderung. Der Toast bietet „Rückgängig“.
   - Regeln mit Code: `nexus.due_field` (kein Datumsfeld), `nexus.done_field` (Feld taugt nicht als Erledigt),
     `nexus.due_table` (Tabelle fehlt), `nexus.no_done_field` (Abhaken ohne Erledigt-Feld), `nexus.favorite` (ungültiger Favorit).
4. [EMPFEHLUNG] **Hinweise:** Die Karte „Neue Hinweise“ erscheint nur, wenn es ungelesene Hinweise gibt (höchstens 6, mit
   „Alle gelesen“). Öffnen markiert den Hinweis als gelesen und führt die Glocke nach.
5. [EMPFEHLUNG] **Karten:** Favoriten, Fällig, Neue Hinweise, Systemzustand, Zuletzt bearbeitet und Apps lassen sich ein-
   und ausblenden und ordnen. Breite Karten (Fällig, Apps) stehen links, die übrigen rechts, je Spalte in der gewählten
   Reihenfolge; auf dem iPhone ist es eine Spalte.

## Folgen

- Positiv: Die Startseite zeigt, was heute ansteht, und führt mit einem Tipp zu Häufigem. Kein neues Datenformat, keine
  Abhängigkeit, kein Schema.
- Negativ: Favoriten und Kartenwahl müssen auf jedem Gerät einzeln eingerichtet werden.
- [OFFEN] Variante B (synchronisierte persönliche Einstellungen) bleibt möglich. Die Einstellung ist dafür bereits als
  ein Objekt geschnitten.
- [OFFEN] Ein frei wählbares Zeitfenster (statt 7 Tage) und Wiederholungen („jeden Montag“) sind nicht Teil dieses Schritts.

## Prüfung

- `packages/app-service/test/nexus-personal.test.ts`: Tagesgrenzen, Zeitzone, Erledigt-Erkennung, Regelcodes,
  Favoriten im Befehlsmenü, Dienst mit Abhaken und Rückgängig. Die Zeitzonenfälle laufen auch mit `TZ=Pacific/Kiritimati`
  und `TZ=America/Los_Angeles` grün.
- `tests/e2e/forge-web.e2e.mjs`, Abschnitt „ADR-0085: Nexus persönlich“: Favorit setzen, Karte und Befehlsmenü,
  Fällig einrichten, abhaken, rückgängig, Karte aus- und einblenden.
