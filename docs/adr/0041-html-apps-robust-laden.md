# ADR-0041: HTML-Apps robuster laden – Zeichensatz, Begleitdateien, Problemanzeige

- **Status:** Akzeptiert
- **Kategorie:** [EMPFEHLUNG]
- **Datum:** 2026-12-01
- **Umkehrkosten:** gering (gespeichert werden weiterhin HTML-Fassungen; Einbetten erzeugt nur eine neue Fassung)

## Kontext

Der Anwender meldet, dass sich manche HTML-Dateien nicht laden lassen. Ursachen im Bestand (K1, ADR-0035):
UTF-16-Dateien galten als „keine HTML-Datei“, Windows-1252/ISO-8859-1 zerstörte Umlaute; Apps aus mehreren Dateien (`index.html` + `app.js` + `style.css` + Bilder) fanden ihre
Begleitdateien nicht; Bibliotheken aus dem Netz (CDN) sind im Runner bewusst blockiert (Netzwerk „nie“); Cookies lösen in der Sandbox Ausnahmen aus; und in allen Fällen
sah man nur eine leere Fläche.

## Entscheidung

1. [EMPFEHLUNG] **Zeichensatz erkennen:** BOM (UTF-8/UTF-16), UTF-16 ohne BOM, `<meta charset>`, sonst UTF-8 und bei ungültigem UTF-8 Windows-1252.
2. [EMPFEHLUNG] **Begleitdateien einbetten statt nachladen:** Beim Einlesen lassen sich mehrere Dateien oder ein Ordner wählen; später fehlende Dateien über „Dateien ergänzen …“.
   Skripte werden Inline-Skripte (Typ bleibt, `integrity`/`crossorigin` entfallen), Stylesheets `<style>` (auch `@import`), Bilder/Schriften/Medien und `url()` (auch in `style`-Attributen)
   `data:`-Adressen. Zuordnung: relativer Pfad ab dem Ordner der HTML-Datei, sonst eindeutiger Dateiname – so passt eine heruntergeladene `chart.min.js` auch zur CDN-Adresse.
   Ergebnis ist eine **neue Fassung** (Historie bleibt). [FEST] Netzwerk bleibt „nie“: FORGE lädt nichts selbst herunter.
3. [EMPFEHLUNG] **Problemanzeige:** Der Runner meldet Skriptfehler, abgelehnte Promises und von der CSP blockierte Ladeversuche (höchstens 50, gekürzt) per Nachricht; FORGE zeigt sie mit
   Abhilfe („herunterladen und über ‚Dateien ergänzen …‘ einbetten“). Antwortet der Runner nicht binnen 8 s, erscheint ein Hinweis.
4. [EMPFEHLUNG] **Cookies** im Runner als Ersatz im Arbeitsspeicher (nicht dauerhaft); IndexedDB bleibt gesperrt und wird als Problem erklärt.
5. [FEST] **Build:** CSP-Hashes werden aus den Elementen gebildet, wie der HTML-Parser sie liest (Inhalt von `<script>` ist reiner Text). Anlass: die Zeichenkette `<style…>` im
   Einbett-Code wurde als Style-Element gezählt, der Hash des echten Stylesheets fehlte und FORGE erschien ohne Gestaltung. `tools/check-singlefile.mjs` prüft jetzt jeden Block gegen die CSP.

## Folgen

- [OFFEN] ES-Module mit `import` aus weiteren Dateien, Seiten, die auf andere HTML-Seiten verlinken, und Web-Worker laufen weiterhin nicht.
- [OFFEN] `file://`: Der Runner braucht weiterhin http(s) oder localhost (unverändert, ADR-0035).
