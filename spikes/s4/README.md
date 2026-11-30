# Spike S4 – Code

Kein Produktcode. Nur zur Nachvollziehbarkeit der Messungen in `docs/spikes/S4-verschluesselung.md`.

- `bench-core.mjs` – Messschritte (PBKDF2, Argon2id, AES-GCM, age mit Passwort/Schlüssel); läuft in Node und gebündelt im Browser.
- `device-test.mjs` – Oberfläche der Gerätetest-Seite `release/spikes/s4-geraetetest.html`.
- `interop.py` – Gegenprobe mit pyrage (rage, Rust): entschlüsselt die von `bench-core.mjs` (`makeInteropFiles`) erzeugten Dateien.

Ausführen (Abhängigkeiten außerhalb des Repositorys installieren):

```sh
mkdir /tmp/s4deps && cd /tmp/s4deps && npm init -y && npm install age-encryption@0.3.1 hash-wasm@4.13.0 esbuild@0.25.0
NODE_PATH=/tmp/s4deps/node_modules npx --prefix /tmp/s4deps esbuild spikes/s4/device-test.mjs --bundle --minify --format=iife
```
