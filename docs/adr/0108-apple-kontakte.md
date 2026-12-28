# ADR-0108: Kontakte im Abgleich mit Apple

- **Status:** Akzeptiert (ergänzt ADR-0106)
- **Kategorie:** [EMPFEHLUNG] (Umfang), [FEST] (Regel bei Änderungen auf beiden Seiten)
- **Datum:** 2026-12-28
- **Umkehrkosten:** gering (eine weitere Datenart in Hilfsprogramm, Planung und Oberfläche)
- **Einordnung:** Der Anwender hat diese Erweiterung ausdrücklich beauftragt; ADR-0099 bleibt sonst unverändert.

## Kontext

Nach Kalender und Erinnerungen sollen auch Kontakte in beide Richtungen abgeglichen werden.
macOS gibt Kontakte über die Schnittstelle „Contacts“ frei. Sie unterscheidet sich in zwei Punkten von EventKit: Es gibt keinen Zeitpunkt der letzten Änderung, und Notizen sind gesperrt.

## Entscheidung

1. [EMPFEHLUNG] **Gleicher Weg wie ADR-0106:** Hilfsprogramm, Zugangsschlüssel, Planung in CUONG OS, Zusammenführen je Feld gegen den zuletzt abgeglichenen Stand, abgesichertes Löschen, Schreiben hier mit Journal. Listen sind die Adressbücher der eingerichteten Konten.
2. [EMPFEHLUNG] **Umfang:** Name, Firma, Geburtstag sowie die erste Telefonnummer und die erste E-Mail-Adresse.
   - Weitere Nummern und Adressen, Anschriften und Bilder bleiben bei Apple unberührt.
   - Was ein Feld hier nicht annimmt, etwa eine Kurzwahl, bleibt bei Apple und erscheint hier leer. Ebenso Geburtstage ohne Jahr.
3. [FEST] **Dasselbe Feld auf beiden Seiten geändert: Apple gilt.** Ohne Zeitpunkt lässt sich nicht entscheiden, was später war. Der Wert von hier steht im Bericht und im Verlauf des Eintrags.
4. [FEST] **Name:** Hier steht „Vorname Nachname“ in einem Feld. Beim Zurückschreiben gilt der unveränderte Teil als Anker; sonst trennt das letzte Leerzeichen samt Zusätzen wie „von“ oder „van“. Hat ein Kontakt nur eine Firma, ist die Firma der Name.
5. [FEST] **Zugriff nur auf einen Teil der Kontakte** gilt als fehlende Erlaubnis. Sonst sähen nicht freigegebene Kontakte wie gelöscht aus.
6. [EMPFEHLUNG] **Ziel** ist ohne eigene Wahl die App „Kontakte“ mit einer Tabelle. Eine vorhandene Tabelle mit einem Feld für Telefon oder E-Mail ist möglich. Das Notizfeld dieser App bleibt nur hier.

## Folgen

- Kontakte einer vorhandenen Tabelle werden beim ersten Verbinden über den gleichen Namen gepaart. Zwei Personen mit gleichem Namen in einem Adressbuch bleiben getrennte Einträge.
- [ANNAHME] Auch dieser Teil des macOS-Skripts ist nur gegen eine nachgebaute Schnittstelle geprüft, **nicht auf einem echten Mac**. Zuerst `--check` ausführen und vor dem ersten Abgleich die „Vorschau“ ansehen.
