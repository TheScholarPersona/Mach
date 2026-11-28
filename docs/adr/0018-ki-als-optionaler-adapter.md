# ADR-0018: KI als optionaler, austauschbarer Adapter für Entwürfe

- **Status:** Akzeptiert (Umsetzung 1.0)
- **Kategorie:** [FEST] (Austauschbarkeit, keine Abhängigkeit des Kerns, Validierung; Handover §5.10) / [EMPFEHLUNG] (Umsetzung)
- **Datum:** 2026-11-28
- **Umkehrkosten:** gering

## Entscheidung

- KI greift nur über `AIPort` zu; Anbieter (Cloud oder lokal) sind Adapter.
- Die KI erzeugt ausschließlich **Definitionsentwürfe** im normalen Format. Sie erhält das JSON-Schema als Strukturvorgabe.
- Entwürfe durchlaufen dieselbe 3-stufige Validierung und denselben Migrationsplan wie Studio-Änderungen; Quelle wird als `source = 'ai'` gespeichert.
- Destruktive Schritte erfordern immer eine Bestätigung durch den Anwender.
- Standardmäßig werden **keine Fachdaten** an den Anbieter gesendet; was gesendet wird, ist vor dem Senden sichtbar.
- API-Schlüssel gibt der Anwender lokal ein; sie stehen nie im Code oder in Definitionen.

## Konsequenzen

Da das Definitionsformat schon ab 0.1 vollständig validierbar ist, lässt sich KI-Unterstützung früh experimentell nutzen (z. B. über die CLI), ohne den Kern zu ändern.
