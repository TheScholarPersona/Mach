# ADR-0054 Persönliches CRM in Nexus

- **Status** Akzeptiert
- **Kategorie** [FEST]
- **Datum** 2026-12-06
- **Umkehrkosten** mittel

## Kontext

Eine Person kann mehrere Gespräche und konkrete Zusagen haben. Beim Nachtragen eines Gesprächs müssen Verlauf und zugehörige Zusage gemeinsam gespeichert werden. Jede Kopie der Vorlage braucht unabhängige Daten. Der bestehende Installationsweg vergibt bei jeder Installation neue IDs.

## Entscheidung

Die reguläre Vorlage kennzeichnet ihre Fachansicht durch die vorhandene Erweiterungsmöglichkeit `x-cuong-crm` im Definitionsformat. Nexus öffnet sie im Datenbereich mit dem üblichen App-Kopf, den App-Reitern, Formularbausteinen und dem bestehenden Worker. Die Felder einer installierten Definition werden über ihre Schlüssel aufgelöst. Strukturierte Kontaktangaben liegen in eigenen Feldern. Gesprächsliste und gespeicherte Erinnerungen liegen als JSON-Listen im jeweiligen Kontaktdatensatz. Gespräch und Folgeerinnerung werden mit einem versionierten Command gemeinsam geschrieben. Gruppen sind eigene Datensätze mit stabilen IDs. Lebende Gruppen bestimmen die sichtbare Zuordnung.

Heute und Profil berechnen Rhythmus und Geburtstag aus den gespeicherten Angaben und dem lokalen Kalendertag. Einzelne Zusagen haben eigene IDs. Die Archivierung verwendet den Papierkorb, endgültiges Löschen den vorhandenen Purge-Command. Die Fahrzeugvorlage entfällt beim Erststart und in der Galerie. Bestehende Definitionen und Backups brauchen keine Migration.

## Alternativen

| Möglichkeit | Abwägung |
|---|---|
| Eigenständige Anwendung | Zweite Navigation, eigener Speicher und zusätzlicher Sicherungsweg. |
| Einzelne Tabellen für Gespräch und Zusage | Bessere tabellenübergreifende Auswertung, erfordert einen gemeinsamen Schreibbefehl für mehrere verknüpfte Einträge. |
| Allgemeines Dashboard allein | Kann Kennzahlen darstellen. Der Weg vom Anlass zum Gespräch und die gemeinsamen Bearbeitungsabläufe benötigen zusätzliche Interaktionen. |

## Folgen und Datenschutz

Der komplette Kontakt kann mit einer Versionsprüfung bearbeitet, archiviert und wiederhergestellt werden. Lange Verläufe vergrößern einzelne Datensätze. Die Fachansicht liest die Datensätze seitenweise ein und sortiert lokal. Bei größeren Beständen sind Ladezeit und Speicherbedarf zu messen. Die internen Listen sind im allgemeinen Studio technisch sichtbar. Ein CRM-Export ist eine unverschlüsselte Datei mit privaten Notizen und umfasst auch das Archiv. Bestehende Backups behalten ihren damaligen Inhalt.

Browserhinweise werden nach Einwilligung beim Öffnen der Heute-Ansicht versucht. Sie enthalten nur die Anzahl fälliger Erinnerungen. Betriebssystemweite Terminplanung, Versanddienste und automatische Kontaktaufnahme gehören nicht zu dieser Entscheidung.

## Überprüfung

Der Browserlauf installiert die Vorlage auf Nexus in einem eigenen Wegwerf-Arbeitsbereich und stellt den 5. April 2026 ein. Neue Anforderungen an gemeinsame Auswertungen oder große Kontaktbestände sind Anlass, die Speicherung des Verlaufs neu zu bewerten.
