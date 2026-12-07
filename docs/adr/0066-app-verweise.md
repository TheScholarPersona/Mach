# ADR-0066 · Verweise zwischen Apps im Arbeitsbereich

**Status:** angenommen

## Entscheidung

Ein gespeicherter Datensatz kann ausdrücklich auf mehrere Datensätze anderer Apps verweisen. Hin- und Rückverweis lesen denselben Eintrag. Kontakte, Gespräche und gespeicherte Erinnerungen im persönlichen CRM lassen sich über ihre stabilen IDs adressieren. Das Kontaktprofil zeigt auch die Verweise auf seine Gespräche und Zusagen.

## Alternativen und Folgen

Tabellenbeziehungen haben eigene Löschregeln. Für die Navigation zwischen Apps führen wir in Plattformschema 5 eine eigene SQLite-Tabelle ein. Sie speichert die Identitäten beider Enden und optionale Untereinträge. Anlegen und Lösen betreffen ausschließlich den Verweis und sein Journal. Änderungen an verknüpften Datensätzen lösen keine Folgeaktion aus. Bei einem fehlenden oder archivierten Ziel bleibt der Verweis als nicht verfügbar sichtbar und kann gelöst werden. Wiederherstellen derselben Identität macht ihn erneut nutzbar.

Die Beschriftung wird lokal beim Anzeigen aus den aktuellen Daten gelesen. Ein vollständiges Workspace-Backup enthält die Verweise. Ein Export einer einzelnen App überträgt keine Verbindungen zu anderen Arbeitsbereichen.

Ein Verweis gilt innerhalb der aktuell geöffneten Datenbank (ADR-0061). Jede Datenbank enthält ihren eigenen Verweisbestand.

Wiki-Ziele öffnen den Artikel im vorhandenen Markdown-Editor (ADR-0063). Der App-Verweis liegt außerhalb des Markdown-Inhalts und seiner YAML-Eigenschaften.

Beim SQLite-Dateiexport bleiben die Verweise mit ihren Datensätzen erhalten. Für Anhänge und Backup-Schutz gelten ADR-0064 und ADR-0065. In der wieder geöffneten Kopie beziehen sich alle Verweise auf die dortigen Datensätze.
