# ADR-0055 · Beziehungsänderungen und neue Tabellen aus CSV

- **Status** Akzeptiert
- **Kategorie** [FEST]
- **Datum** 2026-12-06
- **Umkehrkosten** mittel

## Kontext

Ein aktiver Fremdschlüssel verhindert zu Recht die Archivierung einer beteiligten Tabelle. Cuong benötigt einen sichtbaren Weg, einzelne Beziehungen zu lösen oder auf eine andere Tabelle auszurichten. Außerdem soll aus lokalen CSV-Daten eine neue Tabelle entstehen können. Beide Abläufe betreffen Definition und Datensätze gemeinsam.

## Entscheidung

Beide Vorgänge beginnen im Studio mit einer Vorschau. Bis zur Veröffentlichung liegen die Arbeitsdaten im gespeicherten Entwurf. SQLite führt Strukturänderung, Zuordnung beziehungsweise Datensatzerzeugung, Journal, Veröffentlichung und Entfernen des geprüften Entwurfs in einer Transaktion aus. Die veröffentlichte Definition enthält die temporären CSV-Zeilen und Zuordnungsschlüssel nicht. Das bestehende Definitionsformat erlaubt die verwendeten Erweiterungsfelder.

„Beziehungen“ und der Archivierungsblocker zeigen Quelltabelle, Feld und Ziel. Beim Lösen entfallen die beiden Feldenden. Beim Wechsel behält das Quellfeld seine ID und seinen Platz in Listen und Formularen. Ein vorhandenes Rückwärtsfeld bekommt am neuen Ziel eine neue ID. Alte Filter und bedingte Sichtbarkeit mit den betreffenden Feldwerten werden bereinigt. Betroffene Definitionen werden angezeigt. Abhängige Formeln, Dashboards und Automationen können eine Änderung bis zur Anpassung blockieren.

Die Vorschau zählt die gespeicherten Zuordnungen einschließlich Papierkorb. Ein Fingerabdruck der sortierten Quell-/Zielpaare bindet die Entscheidung an diesen Stand. Beim Wechsel muss für jedes verwendete alte Ziel ein aktives neues Ziel ausdrücklich gewählt werden. Der Planer prüft die Belegung und die Ziele innerhalb der Schreibtransaktion erneut. Bei einer 1:1- oder n:m-Beziehung dürfen verschiedene Zuordnungen nicht versehentlich zusammenfallen. Eine Beziehungsänderung setzt einen erfolgreich gespeicherten Schnappschuss voraus. Der Wiederherstellungsweg ersetzt den gesamten Arbeitsbereich und sichert dessen bisherigen Stand. Die Aufbewahrung folgt den bestehenden Regeln für Schnappschüsse.

CSV verwendet den vorhandenen Leser mit strikter Prüfung für neue Tabellen. UTF-8 mit oder ohne BOM, Semikolon oder Komma, doppelte Anführungszeichen und Zeilenumbrüche in zitierten Feldern werden unterstützt. Spalten sind Text, eine vorhandene Spalte „ID“ erfordert eine eigene Bestätigung. Jede Zeile erhält über den regulären Schreibpfad eine neue interne ID. Der bestehende Abgleich-Import in vorhandene Tabellen bleibt separat.

## Alternativen

Eine automatische Zuordnung nach Namen hätte bei doppelten Namen keine eindeutige Bedeutung. Ein Direktimport in zwei Schritten könnte nach einem Fehler eine leere oder teilweise befüllte Tabelle hinterlassen. Eine dauerhafte zusätzliche Kopie aller CSV-Werte in jeder App-Revision würde private Daten unnötig vervielfachen.

## Folgen und Überprüfung

Der Entwurf lässt sich verwerfen oder neu öffnen. Für CSV gilt die vorhandene Grenze von 5 MB für den gesamten serialisierten Entwurf. Schnappschüsse und Backups können Entwürfe enthalten und sind wie die Originaldaten zu schützen. Die Browserprüfung verwendet einen eigenen Arbeitsbereich und 390 Pixel Fensterbreite, die Integrationstests prüfen darüber hinaus ungültige Zuordnungen, eine zwischenzeitlich geänderte Belegung und das Zurückrollen nach einem Fehler in der zweiten CSV-Zeile.
