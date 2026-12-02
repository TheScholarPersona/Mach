// Eigenständige HTML-Ansicht des Katalogs (keine externen Ressourcen, strikte CSP mit Hashes, Aufbau nur über DOM-APIs).
import { createHash } from 'node:crypto';

const STYLE = `
:root{--bg:#f5f6f8;--panel:#fff;--panel2:#f9fafb;--text:#14171c;--muted:#5f6875;--line:#e3e6eb;--accent:#3451d1;--ok:#137a3f;--okbg:#e7f5ec;--warn:#8a5a00;--warnbg:#fff4dc;--bad:#b42318;--badbg:#fdecea}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--panel:#171a20;--panel2:#1d2129;--text:#e8eaee;--muted:#9aa3b0;--line:#2a2f38;--accent:#8ea2ff;--ok:#5cc98a;--okbg:#14301f;--warn:#e7b850;--warnbg:#33280f;--bad:#ff8a80;--badbg:#3a1714}}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--text)}
header{padding:16px 20px;border-bottom:1px solid var(--line);background:var(--panel)}h1{margin:0 0 4px;font-size:1.3rem}
.stats{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}.stat{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:6px 10px}.stat b{font-size:1.1rem;margin-right:4px}
.wrap{display:grid;grid-template-columns:260px minmax(0,1fr);gap:16px;padding:16px 20px;max-width:1400px}
nav{position:sticky;top:8px;align-self:start;max-height:calc(100vh - 16px);overflow:auto}nav a{display:block;color:var(--text);text-decoration:none;padding:3px 6px;border-radius:6px}nav a:hover{background:var(--panel2)}nav .g{padding-left:18px;color:var(--muted);font-size:.9rem}
.bar{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px}.bar input,.bar select{font:inherit;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--text);min-width:0}.bar input{flex:1 1 200px}
.tabs{display:flex;gap:4px;margin-bottom:12px;flex-wrap:wrap}.tabs button{font:inherit;padding:6px 12px;border:1px solid var(--line);background:var(--panel);color:var(--text);border-radius:8px;cursor:pointer}.tabs button[aria-selected=true]{background:var(--accent);color:#fff;border-color:var(--accent)}
section.area{margin-bottom:18px}h2{font-size:1.15rem;margin:16px 0 4px}h3{font-size:1rem;margin:12px 0 6px;color:var(--muted)}.sum{color:var(--muted);margin:0 0 8px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:8px 0}.card h4{margin:0 0 4px;font-size:1rem;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.pill{font-size:.75rem;font-weight:600;border-radius:999px;padding:1px 8px;border:1px solid var(--line);color:var(--muted)}.pill.nachgewiesen{background:var(--okbg);color:var(--ok);border-color:transparent}.pill.teilweise{background:var(--warnbg);color:var(--warn);border-color:transparent}.pill.offen,.pill.failed{background:var(--badbg);color:var(--bad);border-color:transparent}
details{margin-top:8px}summary{cursor:pointer;color:var(--accent)}table{border-collapse:collapse;width:100%;font-size:.9rem;margin:6px 0}td,th{border-top:1px solid var(--line);padding:4px 6px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{color:var(--muted);font-weight:500}
code{font-family:ui-monospace,Menlo,monospace;font-size:.85em;background:var(--panel2);padding:1px 4px;border-radius:4px}ul{margin:4px 0;padding-left:20px}.muted{color:var(--muted)}
.issues li.error{color:var(--bad)}.issues li.warning{color:var(--warn)}
@media (max-width:760px){.wrap{grid-template-columns:minmax(0,1fr);padding:12px 16px}nav{position:static;max-height:none;display:flex;flex-wrap:wrap;gap:6px}nav .g{display:none}nav a{border:1px solid var(--line);border-radius:999px;font-size:.85rem;padding:2px 10px}header{padding:12px 16px}}
`;

const SCRIPT = `
(()=>{const D=JSON.parse(document.getElementById('data').textContent);const $=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!==undefined)e.textContent=x;return e};
const CH={oberflaeche:'Oberfläche',studio:'Studio',api:'Dienst-API',dateien:'Dateien',entwicklung:'Entwicklung'};
const PR={nachgewiesen:'nachgewiesen',teilweise:'teilweise nachgewiesen',offen:'nicht nachgewiesen'};
const RES={passed:'bestanden',failed:'fehlgeschlagen',skipped:'übersprungen','not-run':'nicht gelaufen',static:'statisch geprüft'};
let tab='katalog',q='',ch='',st='',ar='';
const main=document.getElementById('main'),nav=document.getElementById('nav');
const stats=document.getElementById('stats');for(const [k,v] of D.stats){const s=$('span','stat');s.append($('b',undefined,String(v)),k);stats.append(s)}
function navi(){nav.replaceChildren();for(const a of D.areas){const l=$('a',undefined,a.title+' ('+a.count+')');l.href='#a-'+a.id;nav.append(l);for(const g of a.groups){const m=$('a','g',g.title);m.href='#g-'+g.id;nav.append(m)}}}
function match(f){const t=(f.title+' '+f.summary+' '+(f.description||'')+' '+f.id+' '+JSON.stringify(f.technical||{})).toLowerCase();return(!q||t.includes(q))&&(!ch||(f.usage||[]).some(u=>u.channel===ch))&&(!st||f.proven===st)&&(!ar||f.area===ar)}
function list(t,items){const ul=$('ul');for(const i of items)ul.append($('li',undefined,i));const d=$('div');d.append($('b',undefined,t),ul);return d}
function card(f){const c=$('article','card');c.id='f-'+f.id;const h=$('h4');h.append(f.title,$('span','pill '+f.proven,PR[f.proven]||f.proven));if(f.state)h.append($('span','pill',f.state));for(const [k,v] of Object.entries(f.comparisons||{}))h.append($('span','pill','Studio 3.0: '+v));c.append(h,$('p','sum',f.summary));
if(f.description)c.append($('p',undefined,f.description));if(f.reason)c.append($('p','muted','Grund: '+f.reason));
if(f.usage&&f.usage.length){const ul=$('ul');for(const u of f.usage){const li=$('li');li.append($('b',undefined,(CH[u.channel]||u.channel)+': '),u.text);ul.append(li)}c.append(ul)}
if(f.rules&&f.rules.length)c.append(list('Regeln',f.rules.map(r=>typeof r==='string'?r:r.text+(r.code?' ('+r.code+')':''))));
const d=$('details');d.append($('summary',undefined,'Technik und Nachweise'));const T=f.technical||{};
for(const [k,l] of [['api','Dienst-API'],['commands','Commands'],['events','Ereignisse'],['routes','Seiten'],['components','Komponenten'],['notes','Hinweise']])if(T[k]&&T[k].length){const p=$('p');p.append($('b',undefined,l+': '));T[k].forEach((x,i)=>{if(i)p.append(', ');p.append($('code',undefined,x))});d.append(p)}
const tb=$('table');const hr=$('tr');for(const x of ['Kriterium','Nachweis','Ergebnis'])hr.append($('th',undefined,x));tb.append(hr);
for(const a of f.criteria||[]){const ev=a.evidence.length?a.evidence:[null];ev.forEach((e,i)=>{const tr=$('tr');if(i===0){const td=$('td',undefined,(a.kind==='regel'?'Regel: ':'Effekt: ')+a.text+(a.code?' ('+a.code+')':''));td.rowSpan=ev.length;tr.append(td)}tr.append($('td',undefined,e?e.kind+' · '+e.file+' · '+e.test:'—'),$('td',e&&e.result!=='passed'&&e.result!=='static'?'pill failed':undefined,e?RES[e.result]||e.result:'fehlt'));tb.append(tr)})}
d.append(tb);c.append(d);return c}
function render(){main.replaceChildren();const bar=document.querySelector('.tabs');for(const b of bar.children)b.setAttribute('aria-selected',String(b.dataset.tab===tab));
if(tab==='pruefung'){const ul=$('ul','issues');for(const i of D.issues){const li=$('li',i.level,'['+i.code+'] '+i.where+' – '+i.message);ul.append(li)}main.append($('h2',undefined,'Prüfergebnis ('+D.issues.length+')'),D.issues.length?ul:$('p',undefined,'Keine Meldungen.'));return}
if(tab==='vergleich'){for(const c of D.comparisons){main.append($('h2',undefined,'Vergleich mit '+c.title),$('p','sum','Funktionen von '+c.title+', die CUONG OS (noch) nicht hat oder bewusst anders löst:'));for(const g of c.gaps){const k=$('article','card');const h=$('h4');h.append(g.title,g.status==='bewusst-anders'?$('span','pill','bewusst anders'):$('span','pill offen','fehlt'));if(g.planned)h.append($('span','pill','geplant: '+g.planned));k.append(h,$('p','sum',g.summary));main.append(k)}
const counts={};for(const f of D.features)for(const [k,v] of Object.entries(f.comparisons||{}))if(k===c.id)counts[v]=(counts[v]||0)+1;main.append($('p','muted','Einstufung der CUONG-OS-Features: '+(Object.entries(counts).map(([k,v])=>k+' '+v).join(', ')||'noch keine')))}return}
const src=tab==='review'?D.review:D.features;let shown=0;
for(const a of D.areas){const fs=src.filter(f=>(tab==='review'||f.area===a.id)&&match(f));if(tab==='review'&&a!==D.areas[0])break;if(!fs.length&&tab!=='review')continue;const s=$('section','area');s.id='a-'+a.id;
if(tab!=='review'){s.append($('h2',undefined,a.title+(a.status==='offen'?' (noch nicht katalogisiert)':'')),$('p','sum',a.summary));for(const g of a.groups){const gs=fs.filter(f=>f.group===g.id);if(!gs.length)continue;const h=$('h3',undefined,g.title);h.id='g-'+g.id;s.append(h);for(const f of gs){s.append(card(f));shown++}}}
else{s.append($('h2',undefined,'Prüfbestand'));for(const f of fs){s.append(card(f));shown++}}main.append(s)}
if(!shown)main.append($('p','muted','Keine Features für diese Auswahl.'))}
document.querySelector('.tabs').addEventListener('click',e=>{const b=e.target.closest('button');if(b){tab=b.dataset.tab;render()}});
document.getElementById('q').addEventListener('input',e=>{q=e.target.value.toLowerCase();render()});
for(const [id,set] of [['ch',v=>ch=v],['st',v=>st=v],['ar',v=>ar=v]])document.getElementById(id).addEventListener('change',e=>{set(e.target.value);render()});
const arSel=document.getElementById('ar');for(const a of D.areas){const o=$('option',undefined,a.title);o.value=a.id;arSel.append(o)}
navi();render()})();
`;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const hash = (s) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

export function renderView(data) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const csp = `default-src 'none'; script-src ${hash(SCRIPT)}; style-src ${hash(STYLE)}; img-src data:; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="color-scheme" content="light dark">
<title>${esc(data.title)}</title><style>${STYLE}</style></head>
<body><header><h1>${esc(data.title)}</h1><div class="muted">${esc(data.subtitle)}</div><div class="stats" id="stats"></div></header>
<div class="wrap"><nav id="nav" aria-label="Bereiche"></nav><div>
<div class="tabs" role="tablist"><button data-tab="katalog" role="tab">Katalog</button><button data-tab="review" role="tab">Prüfbestand</button><button data-tab="vergleich" role="tab">Vergleich</button><button data-tab="pruefung" role="tab">Prüfergebnis</button></div>
<div class="bar"><input id="q" type="search" placeholder="Suchen …" aria-label="Suchen">
<select id="ch" aria-label="Bedienweg"><option value="">Alle Bedienwege</option><option value="oberflaeche">Oberfläche</option><option value="studio">Studio</option><option value="api">Dienst-API</option><option value="dateien">Dateien</option><option value="entwicklung">Entwicklung</option></select>
<select id="st" aria-label="Nachweisstatus"><option value="">Alle Nachweise</option><option value="nachgewiesen">nachgewiesen</option><option value="teilweise">teilweise</option><option value="offen">nicht nachgewiesen</option></select>
<select id="ar" aria-label="Bereich"><option value="">Alle Bereiche</option></select></div>
<main id="main"></main></div></div>
<script id="data" type="application/json">${json}</script><script>${SCRIPT}</script></body></html>
`;
}
