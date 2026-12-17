# ADR-0082: Synchronisation über ein Operationsprotokoll und einen eigenen Sync-Server

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG] (Vorgehen), [FEST] (Regeln für das Zusammenführen)
- **Datum:** 2026-12-13
- **Umkehrkosten:** mittel (Austauschformat und Server sind klein; die Regeln stecken in `data-engine/src/sync.ts`)
- **Setzt um:** ADR-0013 (Synchronisationsstrategie, Punkt 3) auf Grundlage von ADR-0010 (sync-fähiges Datenmodell).
  ADR-0013 bleibt unverändert; diese Entscheidung beantwortet dessen offene Technologiefrage.

## Kontext

ADR-0013 sieht für 0.7/0.8 einen eigenen operationsbasierten Sync über einen schlanken, selbst betriebenen Server vor,
mit feldweisem „letzter Schreiber gewinnt“ (LWW) nach HLC und Definitionen mit linearer Historie. Das Datenmodell ist dafür
seit 0.1 vorbereitet: Journal mit op_id, HLC und Gerät, `_field_hlc` je Zeile, Tombstones. Der Wunsch kam konkret auf,
CUONG OS auf Mac und iPhone gemeinsam zu nutzen, mit einem Mac mini im Tailscale-Netz als Server.

Fertige Lösungen (PowerSync, ElectricSQL, cr-sqlite) passen nicht. [ANNAHME] Das wurde nicht im Spike S5 gemessen,
sondern an den Anforderungen bewertet:
- PowerSync und ElectricSQL setzen ein festes Server-Schema in Postgres voraus. CUONG OS erzeugt Tabellen je App zur Laufzeit.
- cr-sqlite verlangt den Umbau jeder Tabelle zu CRRs und eine eigene WASM-Erweiterung (Größe, Wartung).
- Keine der drei überträgt App-Definitionen samt Migration.

## Entscheidung

1. [FEST] **Austauschformat:** Synchronisiert werden die Journal-Einträge der Arten
   `record.insert/update/delete/restore/purge`, `definition.publish` (mit vollständiger Definition) und `app.delete`
   (`SYNC_KINDS`). HTML-Apps, Vorlagen, Einstellungen, App-Verweise und Undo-Markierungen bleiben auf dem Gerät [OFFEN].
   Undo erzeugt ohnehin normale Gegenoperationen, die übertragen werden.
2. [FEST] **Server:** `tools/forge-sync/sync-server.mjs`, ausgeliefert als `release/cuong-os-sync.mjs`.
   - Node ohne Abhängigkeiten. Der Server versteht keine Apps.
   - Je Raum ein Protokoll, an das nur angehängt wird (`ops.jsonl`). Idempotent über die op_id, lückenlose Server-Folge `seq`.
   - Dateien liegen nach SHA-256 und werden beim Hochladen geprüft.
   - Ein Zugangsschlüssel (Bearer) für alle Räume; CORS offen, weil der Schlüssel die Grenze ist.
   - Schnittstelle: `POST …/push`, `GET …/pull?since`, `POST …/blobs/missing`, `POST/GET …/blobs/<sha>`.
3. [FEST] **Ein Durchgang** (`syncNow`):
   - Zuerst fehlende Dateien und dann die eigenen Operationen hochladen.
   - Dann neue Operationen ab der gespeicherten Position abholen, vorher deren Dateien laden, anwenden und danach die Position sichern.
   - Netz nur über den HTTP-Port. Die Adresse muss unter „Netz-Freigaben“ stehen.
   - Die Oberfläche gleicht alle 30 s ab, beim Öffnen, beim Wiederkehren ins Netz und auf Knopfdruck.
4. [FEST] **Anwenden** (`applyRemoteOps`):
   - Jede Operation läuft in einer eigenen Schreibtransaktion.
   - Sie landet mit ihrer ursprünglichen op_id, ihrem HLC und ihrem Gerät im Journal (gilt als synchronisiert).
   - Doppeltes wird an der op_id erkannt, und der HLC übernimmt die fremde Uhr (Drift über 24 h → zurückgestellt).
   - Die Konfliktregeln stehen unter 5.
5. [FEST] **Konfliktregeln:**
   - **Feldweise LWW nach HLC.**
     - Gewinnt der fremde Wert, obwohl der lokale weder der neue noch der vom anderen Gerät gesehene Ausgangswert (`before`) ist, wird der lokale Wert als Konflikt protokolliert.
     - Verliert der fremde Wert und weicht ab, wird er protokolliert.
     - Beide Geräte kommen zum selben Ergebnis und zeigen denselben verlorenen Wert.
   - **Löschen und Wiederherstellen** tragen einen eigenen HLC (`_field_hlc._del`); der spätere gewinnt. Änderungen an
     gelöschten Einträgen heben das Löschen nicht auf („Löschen gewinnt gegen Ändern“, wiederherstellbar).
     Endgültiges Löschen entfernt die Werte auch im Journal des anderen Geräts.
   - **n:m-Felder** werden als ganzes Feld nach LWW behandelt, nicht als Menge [OFFEN: Mengen-Merge aus 06 §3].
   - **Zurückstellen** (`_forge_sync_pending`) statt Fehler: unbekannte App, Tabelle oder Feld (Revision fehlt noch),
     fehlender Eintrag, fehlende Verknüpfung (Fremdschlüssel), Verletzung der Eindeutigkeit. Nach jedem Abruf wird es erneut versucht.
     Eindeutigkeitskonflikte bleiben zurückgestellt, bis ein Gerät den Wert ändert [OFFEN: „beide behalten, Warnung“].
   - **Definitionen:**
     - Linear: Ist die Elternrevision die aktive, wird die neue Revision über die normale Migration übernommen.
       Alle Schritte gelten als bestätigt, weil der Mensch am anderen Gerät sie bestätigt hat. Vorher wird ein Schnappschuss angelegt.
     - Neue App: `createApp` (Quelle `import`).
     - Fehlt die Elternrevision noch, wird die Operation zurückgestellt.
     - Gabelung (gleiche Revision, anderer Inhalt), Schlüsselkonflikt oder ungültige Definition: Konflikt, keine automatische Zusammenführung.
     - CSV-Startdaten kommen als normale Einträge des Ursprungsgeräts an. Umbauten von Beziehungen (1:n → n:m) werden nicht übertragen [OFFEN].
   - **App-Löschung** wird mit Schnappschuss übernommen; spätere Operationen für die App werden verworfen.
6. [FEST] **Automationen:**
   - Übernommene Änderungen laufen mit Herkunft `sync` und lösen keine Automationen aus.
   - Zeitgesteuerte Automationen laufen nur auf dem Gerät mit „Zeitgesteuerte Automationen auf diesem Gerät ausführen“.
     Beim ersten Einrichten ist das an, wenn das Gerät schon Apps hat, und aus, wenn es leer beitritt.
7. [FEST] **Plattformmigration 6** (neu, bestehende unverändert):
   - Teilindex auf nicht synchronisierte Journal-Einträge.
   - Tabellen `_forge_sync_pending` und `_forge_sync_conflict`.
8. [FEST] **Einstellungen** liegen in den Arbeitsbereich-Einstellungen (`sync`), nur für Designer änderbar: Adresse, Raum,
   Schlüssel (wird nicht an die Oberfläche zurückgegeben), Schalter, Position.
   - Neue Adresse oder neuer Raum: von vorn abrufen und alle eigenen Operationen erneut hochladen (der Server erkennt Doppeltes).
9. [EMPFEHLUNG] Weitere Geräte treten mit einer neuen, leeren Datenbank bei. Der Server läuft nur im eigenen Netz bzw.
   hinter `tailscale serve`.
10. [OFFEN] Ende-zu-Ende-Verschlüsselung der Operationen; Konfliktdialog mit „verlorenen Wert übernehmen“; Synchronisation
    von HTML-Apps und Vorlagen; Rechte je Gerät.

## Alternativen

| Alternative | Warum nicht |
|---|---|
| PowerSync / ElectricSQL | festes Postgres-Schema; dynamische Tabellen je App und Definitions-Sync nicht vorgesehen |
| cr-sqlite | Umbau aller Tabellen, eigene WASM-Erweiterung, unsichere Wartung |
| SQLite-Datei über Cloud-Ordner | in ADR-0013 ausgeschlossen (Beschädigung, keine Zusammenführung) |
| Zeilenweises statt feldweises LWW | verwirft gleichzeitige Änderungen an verschiedenen Feldern |
| Server führt zusammen | Server müsste Definitionen und Feldtypen verstehen; der dumme Server ist austauschbar |

## Folgen

- Positiv: Mehrere Geräte arbeiten offline und gleichen sich ab; der Server ist eine einzelne Datei ohne Abhängigkeiten.
- Positiv: Verlorene Werte sind nachvollziehbar (Konfliktliste), nichts geht stillschweigend verloren.
- Negativ: Die Daten liegen unverschlüsselt auf dem Server (eigene Hardware, eigenes Netz).
- Negativ: Gleichzeitige Änderungen an der Struktur derselben App brauchen Handarbeit.
