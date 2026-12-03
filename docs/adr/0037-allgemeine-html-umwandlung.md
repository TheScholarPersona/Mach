# ADR-0037: Allgemeine HTML-Dateien umwandeln – Formulare, Tabellen und gespeicherte Listen der laufenden Seite

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-01
- **Ergänzt:** [ADR-0036](0036-html-app-in-forge-app-umwandeln.md) (Studio-3.0-Module), [ADR-0035](0035-html-apps-isolierter-runner.md) (Runner)
- **Umkehrkosten:** gering

## Kontext

Nach K1b sind nur Studio-3.0-Module mit deklarierten Registern umwandelbar. Typische eigene HTML-Tools bauen ihre Oberfläche per Skript auf
und speichern ihre Daten als JSON im localStorage – der seit K1 in FORGE liegt. Der Anwender hat „Ablösen“ gewählt und den nächsten Schritt freigegeben.

## Entscheidung

1. [EMPFEHLUNG] **Beobachten statt raten:** Auf Anfrage beschreibt der Runner die **gerenderte** Seite (also auch per Skript erzeugte und in Dialogen verborgene Teile):
   Formulare bzw. lose Eingaben je Abschnitt (Beschriftung aus `<label>`, `aria-label`, Platzhalter, Name; Eingabeart; Optionen von Auswahlen und Optionsgruppen; Pflicht; Schrittweite)
   und Tabellen mit Kopfzeile samt Zeilen. Passwort-, Such-, Datei- und Schaltflächen-Felder werden ignoriert.
2. [FEST] Die Beschreibung kommt aus der Sandbox und ist **unvertraut**: Der Dienst prüft Form und Grenzen (≤ 50 Formulare, 100 Felder, 20 Tabellen, 2 000 Zeilen, Textlängen)
   und verwendet Texte nur als Bezeichnungen/Werte (Anzeige über `textContent`). Das Ergebnis ist ein Entwurf, den der Designer vor dem Anlegen prüft.
3. [EMPFEHLUNG] **Drei Quellen für Tabellen-Kandidaten:** Formulare, HTML-Tabellen und **JSON-Listen von Objekten im gespeicherten Zustand** (auch eine Ebene tief).
   Feldtypen aus Eingabeart bzw. Werten: Zahl/Dezimal/€ (deutsch und englisch, Bezeichnungen wie „Betrag“, „Kosten“), Datum (auch TT.MM.JJJJ), Ja/Nein, Auswahl (≤ 8 wiederkehrende Werte),
   E-Mail, URL, Langtext, sonst Text. Gespeicherte Listen übernehmen Bezeichnung und Typ gleichbedeutender Formularfelder („prioritaet“ ↔ „Priorität“ mit Optionen).
   Ein Formular, das weitgehend einer gespeicherten Liste entspricht, wird **nicht** vorgeschlagen (sonst zwei Tabellen für dasselbe).
4. [EMPFEHLUNG] Der Dialog zeigt die Kandidaten mit Herkunft, Feldern und Typen zum An- und Abwählen. Übernahme wie in ADR-0036: Vorlagen-Mechanismus, Werte je Feldtyp geprüft,
   eine Transaktion, danach „abgelöst“. Studio-3.0-Module behalten ihren eigenen, genaueren Weg.

## Folgen

- Verknüpfungen zwischen den neuen Tabellen werden nicht erraten – [OFFEN] (im Studio anlegen; später Vorschläge über gleichnamige Felder/IDs).
- Tools, die nur IndexedDB nutzen, liefern keine Daten (Hinweis schon beim Einlesen).
- Nebenbefund behoben: `document.open()` entfernt alle Listener am Fenster – der Runner registriert `pagehide` (Speichern ausstehender Änderungen) jetzt erst nach dem Schreiben des Dokuments.
