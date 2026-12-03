# ADR-0036: HTML-Apps aus Studio 3.0 in FORGE-Apps umwandeln und ablösen

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-01
- **Ergänzt:** [ADR-0035](0035-html-apps-isolierter-runner.md) (HTML-Apps), [ADR-0026](0026-app-vorlagen.md) (Vorlagen, Neuvergabe der IDs)
- **Umkehrkosten:** gering (die HTML-App bleibt erhalten und lässt sich wieder aktivieren)

## Kontext

Der Anwender möchte eingelesene HTML-Dateien in echte FORGE-Apps umwandeln und die HTML-Fassung danach **ablösen** (Entscheidung 2026-12-01).
Allgemein lässt sich aus HTML nur das Datenmodell verlässlich gewinnen, nicht die Programmlogik. Module aus Studio 3.0 beschreiben ihre Register aber
deklarativ (`const F=(key,label,type,options)=>…`, `const schemas={…}`, `schemas.x={…}`), und ihre Daten liegen seit K1 im FORGE-Zustand der HTML-App.

## Entscheidung

1. [FEST] **Lesen ohne Ausführen:** Ein kleiner Parser für JavaScript-**Literale** liest nur die Deklarationsliste um `F`, das Objekt `schemas` und Zuweisungen `schemas.x=…`.
   Er kennt Texte, Zahlen, Wahrheitswerte, Listen, Objekte, Namen aus der Deklarationsliste und Aufrufe von `F(…)` – jeder andere Aufruf bricht ab
   („Aufruf von … wird nicht ausgewertet“). Kein `eval`, keine Ausführung im Hauptkontext (Regel 4).
2. [EMPFEHLUNG] **Abbildung:** Register → Tabelle (erstes Feld = Hauptfeld); `text` → Text (`url` → URL), `textarea` → Langtext, `date` → Datum, `checkbox` → Ja/Nein,
   `number` → Währung EUR (bei Bezeichnungen wie „EUR“, „Budget“, „Forecast“, „Kosten“), sonst Ganzzahl bzw. Dezimalzahl je nach Daten,
   `select` → Auswahl (Optionen aus Definition **und** Daten; Ampel-/Statusfarben für Grün/Gelb/Rot u. a.), `ref` → n:1-Verknüpfung mit Rückwärtsseite (`set_null`),
   auch innerhalb derselben Tabelle (z. B. „Vorgängeraufgabe“). Nicht übernommen: `archive` (Binärpakete) und unbekannte Typen – mit Hinweis.
3. [EMPFEHLUNG] **Daten:** aus dem Zustand der HTML-App (Kompatibilitätsschlüssel oder ein JSON mit passenden Registern). Jeder Wert wird mit dem Feldtyp geprüft;
   ungültige Werte und Verweise auf fehlende Einträge werden ausgelassen und gezählt. Übernahme über den Vorlagen-Mechanismus: alle IDs neu, Verknüpfungen aufgelöst,
   in **einer** Transaktion mit Journal. Grenze 50 000 Einträge (statt 5 000 bei Vorlagen-Beispieldaten).
4. [FEST] **Ablösen:** Nach erfolgreicher Übernahme wird die HTML-App als „abgelöst“ markiert (Verweis auf die neue App, Journal `html.archive`):
   Sie läuft weiter zum Nachsehen, speichert aber nichts mehr (Dienst lehnt ab). Schlägt die Datenübernahme fehl, bleibt die HTML-App aktiv.
   „Wieder aktivieren“ hebt die Markierung auf. Umwandeln nur mit Designer-Rolle; vorher zeigt eine **Vorschau** Tabellen, Felder, Einträge und Hinweise.

## Folgen

- Programmlogik (Berechnungen, Cockpits, Workflows) der HTML-Datei wird **nicht** übernommen; sie ist bei Bedarf mit Formeln, Ansichten und Dashboards nachzubauen
  (für „Project Leadership“ gibt es dafür die eingebaute Vorlage, ADR-0033) – später KI-gestützt (Stufe I).
- Allgemeine HTML-Dateien ohne Studio-Register sind noch nicht umwandelbar – [OFFEN]: Erkennung von Formularen und Tabellen aus der gerenderten Seite im Runner.
- Die umgewandelte App hat noch keine Ansichten, Formulare oder Dashboards; sie lassen sich im Studio ergänzen.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Modul im Runner ausführen und `schemas` auslesen | `schemas` liegt in einer geschlossenen Funktion; außerdem soll die Umwandlung nicht vom Ablauf fremden Codes abhängen |
| Allgemeiner JavaScript-Interpreter | Angriffsfläche und Aufwand ohne Nutzen – die Konvention ist rein deklarativ |
| HTML-App sofort löschen | Kein Rückweg bei einer unpassenden Umwandlung; Archivieren kostet nur Speicher |
