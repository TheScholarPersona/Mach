# ADR-0116: Skyline – der Tag als Stadt auf der Startseite

- **Status:** Akzeptiert (ersetzt für die Startseite 0104 Punkt 6, 0105 Punkte 1 und 2 sowie 0107 Punkt 2 letzter Satz; ergänzt 0096 und 0109; Ausnahme von 0114 Punkt 3)
- **Kategorie:** [EMPFEHLUNG] (Gestaltung) / [FEST] (Zeitblöcke, Rückgängig, Zugänglichkeit)
- **Datum:** 2027-01-02
- **Umkehrkosten:** gering (Zeitblöcke sind eine Einstellung; kein Datenbankformat und keine App betroffen)

## Kontext

Die Startseite zeigte zuerst ein Linienmotiv, Kennzahlen und Karten. Wie der Tag aussieht, musste man sich aus „Kalender“, „Planung“ und
„Fällig“ zusammensuchen. Der Anwender hat vier Entwürfe für eine eigenständige Oberfläche bekommen und am 2027-01-02 **„Skyline“** gewählt:
Jeder Termin und jede Aufgabe mit Uhrzeit ist ein Haus, freie Zeit ist Himmel, das Licht folgt der Uhr.

ADR-0114 Punkt 3 lässt vor 1.0 nur Neues zu, das zu 0.8 gehört. Skyline ist eine Ausnahme auf ausdrücklichen Wunsch und nimmt „Zeitblöcke im
Tag“ aus 1.3 vorweg, weil eine Stadt ohne eingeplante Aufgaben leer bliebe.

## Entscheidung

1. [FEST] **Ort.** Die Skyline ist der oberste Teil der Startseite und füllt den ersten Bildschirm. Kennzahlen, Schnellzugriffe und Karten
   (ADR-0109) folgen unverändert darunter. Die Suche steht in der Bedienung unter der Stadt. Das Linienmotiv bleibt in den Köpfen der
   übrigen Seiten, dort unbewegt.

2. [FEST] **Zeitblöcke.** Ein Zeitblock sagt, wann an einem Tag an einem Eintrag gearbeitet wird: Beginn und 5 Minuten bis 12 Stunden,
   Ende spätestens um Mitternacht, je Eintrag und Tag einer. Er ändert den Eintrag und seine Fälligkeit nicht. Gespeichert wird er wie der
   Fokus (ADR-0096 Punkt 4) als Einstellung des Arbeitsbereichs: ohne Journal, in der Sicherung enthalten, auf dem Anwendungsserver für alle
   Geräte gleich, sonst je Gerät. Tage, die länger als 14 Tage zurückliegen, fallen weg. Die Planung nennt die Uhrzeit mit.

3. [EMPFEHLUNG] **Bedeutung der Formen.**

   | Merkmal | Bedeutung |
   | --- | --- |
   | Lage und Breite | Beginn und Dauer. Nennt ein Eintrag kein Ende, gelten 60 Minuten für Termine und 30 für Aufgaben; das angenommene Ende wird nicht als Uhrzeit genannt. |
   | Höhe | Fokus des Tages am höchsten, mit Mast und Leuchtfeuer; Termine in der Regel über Aufgaben. |
   | Bauform | Kalender, Lebensbereich oder Kategorie. Das Feld wird an seiner Bezeichnung erkannt, einzustellen ist nichts. |
   | Licht | An, solange etwas aussteht. Aus, sobald eine Aufgabe erledigt oder ein Termin vorbei ist. Offene Aufgaben bleiben hell, auch wenn ihre Zeit vorbei ist. |
   | Stern | Nachts einer je dunklem Haus und je erledigter Aufgabe ohne Uhrzeit, verbunden zum Sternbild des Tages. |
   | Silhouetten dahinter | Die nächsten drei Tage. |

   Ganztägiges und was länger als zwölf Stunden dauert, steht als Text am Himmel. Gleichzeitiges steht hintereinander, das hintere Haus höher.
   Was nach Mitternacht endet, gehört bis 6 Uhr zum Vortag. Ein anderer Tag erscheint um 8:30 Uhr oder mit seinem ersten Haus, wenn das früher
   beginnt: Er steht noch bevor, also brennt überall Licht, auch wenn man ihn am Abend vorher ansieht.

4. [FEST] **Von selbst bewegt sich nichts.** Häuser wachsen einmal beim Öffnen und beim Einplanen. Die Uhr rückt jede Minute weiter. Nur
   „Tag abspielen“ lässt die Zeit laufen, „Anhalten“ stoppt sie. Bei reduzierter Bewegung springt das Bild stattdessen zwischen Morgen und Abend.
   Übergänge in der Szene, also Wachsen, Tageswechsel und Licht, dürfen länger dauern als die 0,7 Sekunden aus ADR-0105 Punkt 6.

5. [FEST] **Ohne Maus und ohne Sehen bedienbar.** Jedes Haus ist eine Schaltfläche in einer Liste, in der Reihenfolge der Uhrzeit, mit
   Titel, Zeit und Gruppe als Namen. Pfeiltasten, Pos1 und Ende gehen von Haus zu Haus. Ziehen hat immer eine Alternative (Felder für Beginn
   und Dauer). Eine getippte Uhrzeit gilt nach einer kurzen Pause, mit der Eingabetaste oder beim Verlassen des Feldes, nicht schon nach jeder
   Ziffer. Ziele sind mindestens 24 Pixel groß. Häuser, Uhrzeit, freie Zeit und Ganztägiges stehen auch als Text da. Am Handy ist die Stadt
   breiter als das Bild und folgt dem Finger, auch wenn er auf einem Haus beginnt; nur selbst eingeplante Häuser bewegen sich dann selbst.

6. [EMPFEHLUNG] **Farben.** In der Szene gelten Himmelsfarben statt der neun Markenfarben (Ausnahme von ADR-0104 Punkt 1); Bedienung, Schrift und
   alle anderen Seiten bleiben in den Markenfarben. Schrift am Himmel hält zu jeder Uhrzeit 4,5 : 1, der große Wochentag 3 : 1. Wo der
   Himmel dafür zu unruhig ist, liegt für einige Minuten der Dämmerung ein leichter Schleier hinter der Kopfzeile.

7. [ANNAHME] **Sonne und Mond** werden berechnet, nicht abgefragt: 51° Nord, die Länge aus der Zeitzone (Mitteleuropa 10° Ost). Auf- und
   Untergang stimmen damit in Deutschland auf etwa eine halbe Stunde. Einen Standort fragt CUONG OS nicht ab.

8. [EMPFEHLUNG] **Einplanen mit einem Tippen.** Unter der Stadt warten Aufgaben ohne Uhrzeit: Fokus, heute Fälliges, Liegengebliebenes, Undatiertes.
   Antippen setzt sie mit 30 Minuten in die nächste Lücke zwischen 9 und 23 Uhr (davor nur, wenn danach nichts frei ist), mit „Rückgängig“.
   „Freier Himmel“ zählt die Zeit zwischen 7 und 23 Uhr, in der nichts steht, heute ab jetzt.

9. [FEST] **Rückgängig trotz Automation.** „Rückgängig“ nahm bisher nichts zurück, sobald eine Automation denselben Eintrag danach ergänzt
   hatte. In Life OS betraf das jedes „Erledigt“, weil dort eine Automation das Erledigt-Datum setzt. Jetzt merkt sich ein Automationslauf, auf welche
   Transaktion er reagiert hat. Rückgängig nimmt dann auch zurück, was die Automation an **demselben** Eintrag geschrieben hat; läuft sie noch, wird
   sie abgewartet. Spätere Änderungen von Hand und neuere Änderungen anderer Geräte sperren weiterhin. Was eine Automation an anderen
   Einträgen angelegt oder geändert hat, bleibt stehen.

10. [FEST] **Aufteilung.** Was ein Haus ist, sagt `packages/app-service/src/skyline.ts` (rein); Maße, Licht, Sonne und Mond rechnet
    `packages/view-model` (`skyline.ts`, `sky.ts`) ohne Browser; die Oberfläche zeichnet SVG und setzt Farben als CSS-Variablen.
    Neue Abhängigkeiten gibt es nicht.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| Eigene Seite „Skyline“ neben der Startseite | Dann sähe man sie nur, wenn man daran denkt; der Entwurf lebt davon, das Erste am Tag zu sein |
| Uhrzeit in die Aufgabe schreiben | Die mitgelieferten Vorlagen haben nur Datumsfelder; außerdem ist „wann ich daran arbeite“ etwas anderes als „wann es fällig ist“ |
| Zeitblöcke als eigene Tabelle | Journal, Synchronisation und Papierkorb für eine Notiz, die nach dem Tag wertlos ist |
| WebGL oder Canvas | größer, unscharf beim Vergrößern, und die Häuser wären keine bedienbaren Elemente |
| Standort für Sonnenauf- und -untergang | Nachfrage im Browser und eine weitere Angabe über die Person für wenige Minuten Genauigkeit |
| Musik, Wetter, ziehende Wolken | Wetter bräuchte einen Anbieter im Netz; Dauerbewegung lenkt ab |

## Konsequenzen

- Der erste Blick beantwortet, was heute ansteht, was noch keinen Platz hat und wie viel Zeit frei ist.
- Kennzahlen und Karten beginnen eine Bildschirmhöhe tiefer.
- Der Schalter „Bewegung anhalten“ entfällt, weil sich nichts mehr von selbst bewegt.
- Ohne Kalender- und Aufgabenquellen bleibt es beim Himmel; zwei Schaltflächen führen zur Auswahl.
- Die Abfrage dauert bei 20 000 Terminen und 20 000 Aufgaben 60 bis 75 ms.
- Die Datei `cuong-os.html` wächst um rund 60 KB.
- Ohne Anwendungsserver gelten Zeitblöcke nur auf dem Gerät, auf dem sie gesetzt wurden.

## Überprüfung

- [OFFEN] Mitteilung zu Beginn eines Zeitblocks (ADR-0115 meldet nur Einträge mit eigener Uhrzeit): sobald Zeitblöcke im Alltag genutzt werden.
- [OFFEN] Auf dem echten iPhone geprüft ist die Skyline noch nicht: im [Gerätetest](../geraetetest-0.7.md) mitprüfen, ob Ziehen und Schieben dort
  flüssig laufen.
- Fehlt nach einigen Wochen der schnelle Blick auf die Kennzahlen, wird die Höhe der Stadt verkleinert.
