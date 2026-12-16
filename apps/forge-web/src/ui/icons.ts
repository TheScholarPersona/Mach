/**
 * Symbole der Oberfläche (Stufe U1, ADR-0039): kleine, eigene Strichzeichnungen im 24er-Raster.
 * Feste Pfaddaten im Code, per createElementNS gezeichnet – keine Schriftart, keine externe Ressource, kein innerHTML.
 */
const NS = 'http://www.w3.org/2000/svg';

type Shape = readonly ['p', string] | readonly ['c', number, number, number] | readonly ['r', number, number, number, number, number];

const ICONS = {
  nexus: [['r', 4, 4, 7, 7, 1.5], ['r', 13, 4, 7, 7, 1.5], ['r', 4, 13, 7, 7, 1.5], ['r', 13, 13, 7, 7, 1.5]],
  timeline: [['c', 12, 12, 8], ['p', 'M12 7.5V12l3 2']],
  mind: [['c', 12, 5.5, 2.2], ['c', 5.5, 18, 2.2], ['c', 18.5, 18, 2.2], ['p', 'M11 7.5 6.6 16 M13 7.5l4.4 8.5 M7.7 18h8.6']],
  app: [['r', 4, 5, 16, 14, 2], ['p', 'M4 10h16 M10 10v9']],
  html: [['p', 'M9 7.5 4.5 12 9 16.5 M15 7.5l4.5 4.5-4.5 4.5']],
  plus: [['p', 'M12 5v14 M5 12h14']],
  upload: [['p', 'M12 15V4 M7.5 8.5 12 4l4.5 4.5 M5 19.5h14']],
  download: [['p', 'M12 4v11 M7.5 10.5 12 15l4.5-4.5 M5 19.5h14']],
  health: [['p', 'M3 12h4l2.5-6 5 12 2.5-6H21']],
  data: [['p', 'M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3z M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6 M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3']],
  search: [['c', 11, 11, 6.5], ['p', 'M20 20l-4.2-4.2']],
  chevron: [['p', 'M9.5 6l6 6-6 6']],
  template: [['p', 'M12 3.5 20 8l-8 4.5L4 8z M4 12.5l8 4.5 8-4.5 M4 16.5 12 21l8-4.5']],
  dashboard: [['r', 4, 4, 16, 16, 2], ['p', 'M8 16v-3 M12 16V9 M16 16v-5']],
  plug: [['p', 'M9 3v5 M15 3v5 M6.5 8h11v3a5.5 5.5 0 0 1-11 0z M12 16.5V21']],
  table: [['r', 4, 5, 16, 14, 2], ['p', 'M4 10h16 M4 14.5h16 M10 10v9']],
  gallery: [['r', 4, 4, 7, 9, 1.5], ['r', 13, 4, 7, 9, 1.5], ['p', 'M4 17h7 M13 17h7 M4 20h5 M13 20h5']],
  kanban: [['r', 4, 4, 4.5, 16, 1.5], ['r', 9.75, 4, 4.5, 11, 1.5], ['r', 15.5, 4, 4.5, 7, 1.5]],
  calendar: [['r', 4, 5.5, 16, 14.5, 2], ['p', 'M4 10h16 M8.5 3.5v4 M15.5 3.5v4']],
  gantt: [['p', 'M4 4v16h16 M7 7.5h7 M9 11.5h9 M7 15.5h5']],
  edit: [['p', 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4']],
  bolt: [['p', 'M13 3 5 13.5h6L10 21l8-10.5h-6z']],
  globe: [['c', 12, 12, 8.5], ['p', 'M3.5 12h17 M12 3.5c2.4 2.3 3.6 5.1 3.6 8.5s-1.2 6.2-3.6 8.5c-2.4-2.3-3.6-5.1-3.6-8.5S9.6 5.8 12 3.5z']],
  bell: [['p', 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z M10 20.5h4']],
  help: [['c', 12, 12, 8.5], ['p', 'M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6 M12 17.2v.3']],
  star: [['p', 'M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.7l-5.1 2.9 1-5.6-4.1-4 5.7-.8z']],
  check: [['p', 'M5 12.5l4.5 4.5L19 7.5']],
  spark: [['p', 'M12 3.5v4 M12 16.5v4 M3.5 12h4 M16.5 12h4 M6.3 6.3l2.6 2.6 M15.1 15.1l2.6 2.6 M6.3 17.7l2.6-2.6 M15.1 8.9l2.6-2.6']],
  file: [['p', 'M7 3.5h7l4.5 4.5v12.5H7z M14 3.5V8h4.5 M9.5 12.5h6 M9.5 16h6']],
} as const satisfies Record<string, readonly Shape[]>;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, cls = 'icon'): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', cls);
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  for (const shape of ICONS[name] as readonly Shape[]) {
    let e: SVGElement;
    if (shape[0] === 'p') {
      e = document.createElementNS(NS, 'path');
      e.setAttribute('d', shape[1]);
    } else if (shape[0] === 'c') {
      e = document.createElementNS(NS, 'circle');
      e.setAttribute('cx', String(shape[1]));
      e.setAttribute('cy', String(shape[2]));
      e.setAttribute('r', String(shape[3]));
    } else {
      e = document.createElementNS(NS, 'rect');
      e.setAttribute('x', String(shape[1]));
      e.setAttribute('y', String(shape[2]));
      e.setAttribute('width', String(shape[3]));
      e.setAttribute('height', String(shape[4]));
      e.setAttribute('rx', String(shape[5]));
    }
    s.append(e);
  }
  return s;
}

/** Bildmarke: abgerundetes Quadrat in Akzentfarbe mit „F“. */
export function logoMark(): SVGSVGElement {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 40 40');
  s.setAttribute('class', 'logo-mark');
  s.setAttribute('aria-hidden', 'true');
  const bg = document.createElementNS(NS, 'rect');
  for (const [k, v] of [['x', '0'], ['y', '0'], ['width', '40'], ['height', '40'], ['rx', '11'], ['class', 'logo-bg']] as const) bg.setAttribute(k, v);
  // „C“ für CUONG OS: offener Bogen um die Mitte (20/20), Öffnung nach rechts
  const c = document.createElementNS(NS, 'path');
  c.setAttribute('d', 'M26.4 13.6A9 9 0 1 0 26.4 26.4');
  c.setAttribute('class', 'logo-c');
  s.append(bg, c);
  return s;
}

/** Schaltfläche mit Symbol und Beschriftung (Text bleibt per textContent – für Tests und Bildschirmleser). */
export function withIcon<T extends HTMLElement>(target: T, name: IconName): T {
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = target.textContent;
  target.replaceChildren(icon(name), label);
  return target;
}
