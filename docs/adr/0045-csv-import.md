# ADR-0045: CSV-Import und erweiterter CSV-Export

- **Status:** Akzeptiert (ergänzt ADR-0044)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-02
- **Umkehrkosten:** gering

## Kontext

Der Anwender wünscht CSV-Import und -Export. Vorhanden war nur ein CSV-Export der ganzen Tabelle (Semikolon, Werte wie angezeigt, Schutz vor Formel-Injektion, Sicherheitskonzept T6),
Verknüpfungen erschienen als interne ID. ADR-0044 hat den Importplan (Vorschau, Modi, Zuordnung, eine Transaktion) für JSON eingeführt.

## Entscheidung

1. [EMPFEHLUNG] **CSV-Import über denselben Plan wie JSON:** Die Datei wird im Dienst gelesen (Zeichensatz wie bei HTML-Apps erkannt: BOM, UTF-8, sonst Windows-1252; Trennzeichen
   Semikolon, Komma oder Tab aus der Kopfzeile; RFC 4180 mit Anführungszeichen und Zeilenumbrüchen in Zellen) und als Liste von Zeilen an `importData` gegeben.
2. [EMPFEHLUNG] **Werte wie angezeigt** werden verstanden (Feldtyp-Parser mit deutschem Gebietsschema: „24.999,90 €“, „01.05.2026“, „Ja“); Zeitpunkte in der lokalen Anzeige
   („01.05.2026, 13:45“) werden mit dem Zeitzonenversatz des Geräts umgerechnet; Mehrfachauswahl durch Komma getrennt; der Formelschutz `'` aus dem Export wird entfernt.
3. [EMPFEHLUNG] **Verknüpfungen über den Namen** (gilt auch für JSON-Listen): Ein Wert, der keine ID ist, wird über den eindeutigen Anzeigenamen des Ziels aufgelöst; fehlende oder mehrdeutige
   Namen sind Fehler je Zeile. Werte im ID-Format bleiben IDs (auch für Einträge, die derselbe Import erst anlegt).
4. [EMPFEHLUNG] **Export:** Umfang wie bei JSON (Ansicht, markierte Einträge, Tabelle), Verknüpfungen mit Namen, optional erste Spalte „ID“ zum Wiedereinlesen (im Dialog vorausgewählt).
   Spalten ohne passendes Feld werden beim Import ignoriert und in der Vorschau genannt.
5. [FEST] Gefundener Fehler: Die RPC-Schicht überträgt `Uint8Array`-Argumente an den Worker (Transfer) – danach ist das Original leer. Wer dieselben Bytes mehrfach sendet (Vorschau, dann
   Ausführung), schickt jeweils eine Kopie.

## Folgen

- CSV und JSON verhalten sich beim Import gleich (Vorschau, Fehler je Zeile, alles oder nichts, ein Rückgängig).
- [OFFEN] Eine CSV mit mehreren Tabellen (z. B. ZIP) und Dateifelder bleiben außen vor; dafür Backup bzw. JSON der ganzen App.
