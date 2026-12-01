import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { bundleHtml, decodeHtml, detectCharset, missingResources } from '../src/html-bundle.ts';
import { analyzeHtml } from '../src/html-apps.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const file = (name: string, content: string | Uint8Array, mime?: string) => ({ name, bytes: typeof content === 'string' ? enc(content) : content, ...(mime ? { mime } : {}) });

describe('Zeichensatz erkennen (Stufe K2a)', () => {
  it('UTF-8 mit und ohne BOM, UTF-16 mit BOM und ohne, Windows-1252 per meta oder bei ungültigem UTF-8', () => {
    expect(decodeHtml(enc('﻿<p>Grüße</p>'))).toBe('<p>Grüße</p>');
    const u16 = (s: string, bom: boolean) => {
      const out = new Uint8Array((bom ? 2 : 0) + s.length * 2);
      if (bom) out.set([0xff, 0xfe]);
      for (let i = 0; i < s.length; i++) {
        out[(bom ? 2 : 0) + i * 2] = s.charCodeAt(i) & 0xff;
        out[(bom ? 2 : 0) + i * 2 + 1] = s.charCodeAt(i) >> 8;
      }
      return out;
    };
    expect(detectCharset(u16('<html>Ä</html>', true))).toBe('utf-16le');
    expect(decodeHtml(u16('<html>Ä</html>', true))).toBe('<html>Ä</html>');
    expect(decodeHtml(u16('<html>Öl</html>', false))).toBe('<html>Öl</html>');
    // „Müller“ in Windows-1252: ü = 0xFC – ungültiges UTF-8
    const latin = new Uint8Array([...enc('<p>M'), 0xfc, ...enc('ller</p>')]);
    expect(detectCharset(latin)).toBe('windows-1252');
    expect(decodeHtml(latin)).toBe('<p>Müller</p>');
    const meta = new Uint8Array([...enc('<meta charset="ISO-8859-1"><p>'), 0xe4, ...enc('</p>')]);
    expect(decodeHtml(meta)).toBe('<meta charset="ISO-8859-1"><p>ä</p>');
    expect(detectCharset(enc('<p>€</p>'))).toBe('utf-8');
  });
});

describe('Begleitdateien einbetten (Stufe K2a)', () => {
  const HTML = `<!doctype html><html><head>
<link rel="stylesheet" href="css/app.css?v=3">
<link rel="preconnect" href="https://fonts.example.org">
<script src="https://cdn.example.org/lib/chart.min.js" integrity="sha384-x" crossorigin="anonymous"></script>
<script type="module" src="./js/main.js"></script>
<script src="fehlt.js"></script>
</head><body><img src="img/logo.png" alt="Logo"><div style="background:url(img/bg.svg)"></div>
<style>.x{background:url('img/logo.png')}</style><a href="#oben">oben</a></body></html>`;
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const files = [
    file('projekt/css/app.css', '@import "base.css"; body{background:url(../img/bg.svg)}'),
    file('projekt/css/base.css', 'p{margin:0}'),
    file('projekt/js/main.js', 'const s = "</script><b>"; console.log(s);'),
    file('chart.min.js', 'window.Chart = 1;'),
    file('projekt/img/logo.png', PNG),
    file('projekt/img/bg.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'),
  ];

  it('Skripte, Stylesheets (mit @import), Bilder und url() werden eingebettet; Fehlendes wird gemeldet', () => {
    const r = bundleHtml(HTML, files, 'projekt/index.html');
    expect(r.inlined).toEqual(['../img/bg.svg', './js/main.js', 'base.css', 'css/app.css?v=3', 'https://cdn.example.org/lib/chart.min.js', 'img/bg.svg', 'img/logo.png']);
    expect(r.missing).toEqual(['fehlt.js']);
    expect(r.html).toContain(`<div style="background:url('data:image/svg+xml;base64,`);
    expect(r.html).toContain('<script type="module">const s = "<\\/script><b>"; console.log(s);</script>');
    expect(r.html).toContain('<script>window.Chart = 1;</script>');
    expect(r.html).not.toMatch(/integrity|crossorigin/);
    expect(r.html).toContain('<style>p{margin:0} body{background:url("data:image/svg+xml;base64,');
    expect(r.html).toContain('<img src="data:image/png;base64,iVBORwECAw==" alt="Logo">');
    expect(r.html).toContain(`.x{background:url("data:image/png;base64,iVBORwECAw==")}`);
    expect(r.html).toContain('<a href="#oben">');
    expect(r.html).toContain('<script src="fehlt.js"></script>');
  });

  it('Nachreichen: ein zweiter Durchlauf mit weiteren Dateien schließt die Lücken; ohne Dateien bleibt alles gleich', () => {
    const first = bundleHtml(HTML, files.slice(0, 3), 'projekt/index.html');
    const second = bundleHtml(first.html, [file('fehlt.js', 'ok()'), files[4]!], 'projekt/index.html');
    expect(second.inlined).toEqual(['fehlt.js', 'img/logo.png']);
    expect(second.html).toContain('<script>ok()</script>');
    expect(bundleHtml(HTML, []).html).toBe(HTML);
    expect(missingResources(HTML)).toContain('https://cdn.example.org/lib/chart.min.js');
    expect(analyzeHtml(HTML).local).toEqual(['./js/main.js', 'css/app.css?v=3', 'fehlt.js', 'img/bg.svg', 'img/logo.png']);
  });

  it('Eigenschaft: eingebettete Skripte können den Block nie vorzeitig schließen', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), fc.constantFrom('</script>', '</SCRIPT >', '<!--', '</script'), (a, evil) => {
        const r = bundleHtml('<script src="a.js"></script>', [file('a.js', a + evil + a)]);
        const body = r.html.slice('<script>'.length, -'</script>'.length);
        return r.html.startsWith('<script>') && r.html.endsWith('</script>') && !/<\/script/i.test(body) && !body.includes('<!--');
      }),
    );
  });
});
