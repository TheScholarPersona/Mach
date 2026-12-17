# ADR-0071: Automationen – Auslöser „Datum erreicht“, Werte rechnen, Hinweis in CUONG OS

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-08
- **Umkehrkosten:** gering (drei optionale Varianten im Format v1; Hinweise liegen in den Arbeitsbereichs-Einstellungen)
- **Erweitert:** ADR-0051 (löst dort aus dem [OFFEN]-Punkt „Weitere Aktionen und Auslöser“ die Teile „Datum erreicht“, „Werte rechnen“ und „Benachrichtigung in FORGE“)

## Kontext

Automationen (ADR-0051) reagieren auf Anlegen, Ändern und feste Zeiten. Häufig gewünscht sind Fristen („3 Tage vor Fällig erinnern“),
berechnete Werte („Wiedervorlage = Fällig + 7 Tage“, „Titel mit Zusatz“) und eine Meldung in CUONG OS selbst, ohne Webhook oder E-Mail.
Eine Formelsprache gibt es bereits für Formelfelder (ADR-0014): mit Prüfung, Dezimalrechnung ohne Gleitkomma und ohne `eval`.

## Entscheidung

1. [FEST] **Auslöser `date_reached`** `{ fieldId, offsetDays?, at? }`: nur auf einem Datumsfeld der Tabelle; `offsetDays` zwischen -365 und 365
   (-3 = drei Tage vorher), `at` wie bei „täglich“ (Standard 07:00). Einmal am Tag ab `at` werden die Einträge bearbeitet, deren Datum plus
   Versatz in (letzter Lauf, heute] liegt – zusammen mit der optionalen Bedingung, höchstens 500 je Lauf. Der erste Lauf nimmt nur heute;
   verpasste Tage (CUONG OS geschlossen) werden bis 31 Tage nachgeholt. So kommt jeder Eintrag je Datum einmal, ohne Zustand je Eintrag.
   „Jetzt ausführen“ (Designer) nimmt die Einträge, deren Datum heute erreicht ist.
2. [FEST] **Wertquelle `formula`** (`formulaExpression` wie bei Formelfeldern): Formel über die Felder des auslösenden Eintrags; Verknüpfungen
   (`via`) sind ausgeschlossen. Zielfelder: Text-, Zahl-, Datums- und Ja/Nein-Felder. Die Typprüfung von `@forge/formula` läuft beim
   Übernehmen im Studio und beim Veröffentlichen (`checkDefinitionFormulas`). Passt ein Ergebnis zur Laufzeit nicht (z. B. halbe Tage), steht
   der Fehler im Protokoll und die Aktion ändert nichts.
3. [FEST] **Aktion `notify`** `{ message }` (1–500 Zeichen): legt je Eintrag einen Hinweis mit App, Automation, Eintrag und Zeit ab. Hinweise
   sind keine Datenänderung (kein Command, kein Journal), liegen in den Arbeitsbereichs-Einstellungen (die letzten 200) und gelten für den
   ganzen Arbeitsbereich. Die Kopfzeile zeigt „Hinweise“ mit der Zahl der ungelesenen; „Öffnen“ markiert als gelesen und springt zum Eintrag.
   Neue Hinweise meldet ein kurzer Toast (Prüfung alle 20 Sekunden).
4. [EMPFEHLUNG] Der Hinweistext ist fester Text; der Eintrag wird mit seinem Anzeigenamen daneben gezeigt.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| „Datum erreicht“ als Bedingung einer täglichen Zeitsteuerung | löst jeden Tag erneut für alle passenden Einträge aus; „einmal je Datum“ ließe sich nur mit Zustand je Eintrag erreichen |
| Bereits ausgelöste Einträge je Automation merken | wächst unbegrenzt und muss bei Datumsänderung bereinigt werden; das Zeitfenster seit dem letzten Lauf genügt |
| Eigene kleine Rechensprache (Feld ± Zahl) | doppelte Logik; die Formelsprache kann mehr und ist geprüft |
| Hinweise als Einträge einer Tabelle | bräuchte eine Systemtabelle in jeder App und erschiene in Export und Journal |
| Browser-Benachrichtigungen (Notification API) | brauchen eine Erlaubnis und erscheinen auch, wenn CUONG OS im Hintergrund ist; als Ergänzung möglich |

## Folgen

- Hinweise gehen beim Wechsel der Datenbank nicht verloren, sind aber nicht Teil eines App-Exports.
- [OFFEN] Platzhalter im Hinweistext (z. B. `{Titel}`), E-Mail als Aktion und der Auslöser „gelöscht“ bleiben offen.
- [OFFEN] Formeln mit Verknüpfungen (Lookups) in Automationen bleiben offen.
