# ADR-0046: Netz-Freigaben und REST-Verbindungen

- **Status:** Akzeptiert (ändert die bisherige Regel „FORGE ohne Netz“ aus ADR-0021/Sicherheitskonzept)
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-02
- **Umkehrkosten:** mittel (Freigaben leeren stellt den alten Zustand her; Verbindungen bleiben als Einstellungen liegen)

## Kontext

Der Anwender wünscht REST-API-Integration in beide Richtungen (2026-12-02). Für die Richtung „FORGE ruft fremde Dienste ab“ muss FORGE ins Netz – bisher verbot die strikte CSP
jeden Netzzugriff (`connect-src 'none'`). Entscheidung des Anwenders: **nur freigegebene Adressen, vorbefüllt mit localhost**. HTML-Apps bleiben unabhängig davon ohne Netz (ADR-0035).

## Entscheidung

1. [FEST] **Netzwerkregel aus Freigaben, beim Laden gesetzt:** Das Boot-Skript liest die Freigaben aus dem localStorage der Herkunft, übernimmt nur Einträge nach einem festen Muster
   (Schema http/https, Host, optional Port oder `*` – keine Pfade, Platzhalter, Leer- oder Sonderzeichen) und ersetzt damit `connect-src 'none'`. Im Runner nie. Ohne gespeicherte Liste gilt
   der Standard `http://localhost:*`, `http://127.0.0.1:*`. Quelle der Wahrheit sind die Arbeitsbereich-Einstellungen (Backup); der localStorage ist nur ihr Spiegel – Änderungen wirken nach dem Neuladen.
   Muster und Standard sind in Boot-Skript und Dienst identisch (per Test abgeglichen); `tools/check-singlefile.mjs` prüft, dass der Standard `'none'` ist und das Boot-Skript nur geprüft übernimmt.
2. [EMPFEHLUNG] **Zweite Prüfung im Dienst:** Speichern und jeder Abruf einer Verbindung prüfen die Adresse gegen die Freigaben (unabhängig von der CSP).
3. [FEST] **Der Kern ruft das Netz nie selbst:** neuer Port `HttpPort` (`@forge/ports`); die Laufzeit (Worker) setzt ihn mit `fetch` um (`credentials: 'omit'`, ohne Referrer, ohne Cache).
4. [EMPFEHLUNG] **Verbindungen** (Einstellungen, ohne Journal wie andere Metadaten): Methode GET/POST, Adresse, Kopfzeilen, Inhalt, Pfad zur Liste, Zieltabelle, Feldzuordnung „Feld = Pfad“
   (leer = gleichnamige Schlüssel), Modus und Zuordnung. Abruf nur JSON (Größe begrenzt) → **derselbe Importplan** wie JSON/CSV (ADR-0044/0045): Vorschau, Fehler je Element, eine Transaktion, Rückgängig.
5. [ANNAHME] Kopfzeilen mit Zugangsschlüsseln liegen im Arbeitsbereich und damit in Backups; empfohlen ist ein verschlüsseltes Backup (ADR-0029). Dienste müssen Zugriffe von FORGE erlauben (CORS).

## Folgen

- „Läuft ohne Netz“ gilt weiter, solange keine Freigabe außer localhost besteht – ohne Verbindung geht auch zu localhost keine Anfrage hinaus (E2E prüft es).
- Richtung „FORGE bietet eine REST-API an“ folgt als R2 (lokales Relay) in einer eigenen ADR.
- [OFFEN] Zeitgesteuerte Abrufe und Schreiben zurück an fremde Dienste (POST aus Einträgen) folgen bei Bedarf.
