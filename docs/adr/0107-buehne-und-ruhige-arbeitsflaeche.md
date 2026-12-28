# ADR-0107: Bühne aus Nachtblau, ruhige Arbeitsfläche aus Papier

- **Status:** Akzeptiert (ergänzt ADR-0104 Punkte 1 und 6 sowie ADR-0105)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-28
- **Umkehrkosten:** gering (Stylesheet, `pageHead` in `ui/motif.ts`, Reihenfolge der Werkzeugleiste)

## Kontext

Der Anwender wünscht eine Oberfläche wie aus einem Vorhaben mit großem Budget: hochwertig und futuristisch.
Eine Durchsicht aller Seiten bei 1240 und 390 px zeigte, woran es fehlte:

- Nur die Startseite trug die Marke. Alle anderen Seiten begannen mit einer Überschrift auf leerer Fläche.
- Listeneinträge und Spaltenköpfe standen mittig, obwohl die Marke linksbündig verlangt. Ursache war eine allgemeine Regel für Schaltflächen.
- Jede Liste bestand aus einzelnen Kästen, jedes Formularfeld nahm eine ganze Zeile ein.
- In der Werkzeugleiste einer Tabelle waren zehn Schaltflächen gleich laut.
- Die Startseite wartete bei jedem Öffnen rund 450 ms auf die vollständige Prüfung der Datenbank.

## Entscheidung

1. [FEST] **Bühne:** Seitenleiste, Kopfzeile und Seitenkopf sind in beiden Farbschemata eine zusammenhängende Fläche in Nachtblau. Die Arbeit liegt darunter auf Papierweiß, im dunklen Schema auf Tinte.
2. [FEST] **Linienmotiv im Seitenkopf** der allgemeinen Seiten, ab 1000 px Breite; schmaler bleibt die Bühne leer. Es kommt von rechts, wird vom Rand angeschnitten und endet vor dem Text. Es steht still und zeichnet sich nur beim Seitenwechsel einmal in höchstens einer Sekunde. Bewegt bleibt es allein auf der Startseite (ADR-0105).
3. [FEST] **Köpfe von Apps** tragen kein Motiv. Name und Reiter stehen auf der Bühne, damit die Daten im Vordergrund bleiben. Das gilt auch für den Kopf des Studios.
4. [EMPFEHLUNG] **Werkzeugleiste:** zuerst Suche, Anzahl und „+ Neu“, darunter alle weiteren Aktionen in ruhiger Schrift. Auf dem iPhone liegen diese in einer Zeile, die sich seitlich schieben lässt. Keine Funktion entfällt.
5. [EMPFEHLUNG] **Listen** sind ein Blatt mit Haarlinien statt einzelner Kästen, alles linksbündig. Eingaben stehen nebeneinander, solange Platz ist.
6. [EMPFEHLUNG] **Kennzahlen** richten ihre Größe nach Kachel und Länge der Zahl und brechen nie um.
7. [FEST] **Prüfung der Datenbank nach der Anzeige:** Die Startseite zeigt zuerst den letzten bekannten Zustand und prüft danach. Die Prüfung selbst bleibt vollständig.
8. [EMPFEHLUNG] **iPhone:** Marke und Kopfzeile teilen sich eine Zeile. Der Pfad ist dort nur für Vorleseprogramme vorhanden.
9. [EMPFEHLUNG] **Graph:** Beschriftet sind alle Knoten nur bis 24 Stück, darüber die am stärksten verbundenen; beim Zeigen erscheint jede Beschriftung.
10. [EMPFEHLUNG] **Kontrollkästchen** sind quadratisch und in Markenfarben, mindestens 20 px groß. Ist im Betriebssystem ein Kontrastschema erzwungen, gilt dessen Darstellung.

## Folgen

- Seitenköpfe entstehen nur noch über `pageHead`. Eine neue Seite bekommt damit Bühne und Motiv ohne eigenes Stylesheet.
- Bedienelemente behalten ihre Kennungen; die bestehenden Oberflächentests gelten weiter.
- [OFFEN] `style.css` besteht weiter aus aufeinander folgenden Schichten. Sie zu einem geordneten System zusammenzufassen, bleibt eine eigene Aufgabe.
- [OFFEN] Adressen für einzelne Seiten (Zurück-Taste, Neuladen an derselben Stelle) fehlen weiterhin.
