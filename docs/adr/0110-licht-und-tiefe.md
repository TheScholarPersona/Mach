# ADR-0110: Licht und Tiefe

- **Status:** Akzeptiert (ersetzt ADR-0104 Punkt 4, soweit er Schatten, Verläufe und Weichzeichner verbietet)
- **Kategorie:** [FEST] (Entscheidung des Anwenders), Werte [EMPFEHLUNG]
- **Datum:** 2026-12-28
- **Umkehrkosten:** gering (ein Abschnitt am Ende von `style.css`)

## Kontext

Das Corporate Design ist für Papier und ruhige Seiten geschrieben. Es verbietet Schatten und Verläufe.
Der Anwender wünscht eine Oberfläche, die nach großem Gestaltungsbudget aussieht, und hat die Markenregeln dafür freigegeben.
Auf dem Bildschirm entsteht dieser Eindruck durch Licht, Tiefe und große, eng gesetzte Titel.

## Entscheidung

1. [FEST] **Unverändert** bleiben Farben, Monogramm, Schriften, gerade Ecken, linksbündiger Satz und das Linienmotiv.
2. [EMPFEHLUNG] **Licht** gibt es nur auf der Bühne: Flieder und Stahlblau leuchten hinter dem Linienmotiv und laufen nach oben und zum Text hin aus. Schmaler als 1000 px bleibt der Seitenkopf ohne Licht.
   - Gemessen an vier Seiten von 390 bis 2200 px Breite: Text hat überall mindestens 5,9 : 1 Kontrast zum hellsten Punkt darunter.
   - Ausnahme ist das rechte Ende des Suchfelds der Startseite bei 800 und 1000 px mit 4,1 : 1 für Flieder. Dort steht nur weiße Eingabe, der Hinweistext reicht nicht so weit.
3. [EMPFEHLUNG] **Schatten** sind weich, weit und in Nachtblau, in genau zwei Stufen: Fläche und angehobene Fläche. Harte oder farbfremde Schatten gibt es nicht.
4. [EMPFEHLUNG] **Weichzeichner** nur hinter Dialogen und unter dem Schalter für die Bewegung.
5. [EMPFEHLUNG] **Titel** sind größer und leicht enger gesetzt, Kennzahlen stehen in einem leichten Schnitt der Helvetica Neue, wo sie vorhanden ist.
6. [EMPFEHLUNG] **Rückmeldung:** Karten heben sich beim Zeigen ab, ohne ihre Lage zu ändern. Bei „Bewegung reduzieren“ entfallen die Übergänge.

## Folgen

- Erzwungene Farben des Betriebssystems schalten Licht und Schatten ab; Rahmen und Haarlinien tragen dann die Gliederung.
- Für Druck und Dokumente gilt weiter das Corporate Design ohne diese Ausnahme.
- [OFFEN] Die Markendatei des Anwenders ist nicht geändert. Soll die Ausnahme allgemein gelten, gehört sie dort hinein.
