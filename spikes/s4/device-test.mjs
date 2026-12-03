// Gerätetest-Seite für Spike S4: misst auf iPhone/iPad/Mac dieselben Werte wie bench-core in Node/Chromium.
import { steps } from './bench-core.mjs';

const $ = (id) => document.getElementById(id);
const results = {};
const row = (k, v) => {
  const tr = document.createElement('tr');
  const a = document.createElement('td');
  const b = document.createElement('td');
  a.textContent = k;
  b.textContent = String(v);
  tr.append(a, b);
  $('out').append(tr);
};

$('start').addEventListener('click', async () => {
  $('start').disabled = true;
  const mb = Number($('mb').value) || 20;
  results.userAgent = navigator.userAgent;
  results.mb = mb;
  row('Gerät', navigator.userAgent);
  for (const [name, fn] of steps(mb)) {
    $('status').textContent = `Läuft: ${name} …`;
    await new Promise((r) => setTimeout(r, 50));
    try {
      const r = await fn();
      Object.assign(results, r);
      for (const [k, v] of Object.entries(r)) row(k, v);
    } catch (e) {
      results[`FEHLER ${name}`] = String(e?.message ?? e);
      row(`FEHLER ${name}`, String(e?.message ?? e));
    }
  }
  $('status').textContent = 'Fertig. Bitte „Ergebnis kopieren“ und an Claude schicken.';
  $('copy').hidden = false;
});

$('copy').addEventListener('click', async () => {
  const text = JSON.stringify(results, null, 1);
  try {
    await navigator.clipboard.writeText(text);
    $('status').textContent = 'Kopiert.';
  } catch {
    $('json').hidden = false;
    $('json').textContent = text;
    $('status').textContent = 'Kopieren nicht erlaubt – Text unten markieren und kopieren.';
  }
});
