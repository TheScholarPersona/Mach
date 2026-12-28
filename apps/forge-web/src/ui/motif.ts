/**
 * Linienmotiv in Bewegung (ADR-0104, ADR-0105): viele Linien laufen in einen Punkt und öffnen sich wieder.
 * Die Kurven stammen unverändert aus der Motivdatei des Corporate Designs; bewegt werden nur ihre Stützpunkte.
 */
import { button, el } from './dom.ts';
import { __ } from './i18n.ts';

const NS = 'http://www.w3.org/2000/svg';
const PAUSE_KEY = 'forge.motif.paused';
/** Die ersten 29 Linien bilden das Hauptband, die übrigen das Nebenband. */
const MAIN = 29;
/** Je Linie: Startpunkt und zwei kubische Bögen (14 Zahlen). */
const LINES = [
  '145 540 320 322 555 370 629 235 703 100 864 44 890 -18',
  '154.6 540 326.5 326.8 559.1 369.6 629 235 698.9 100.4 852.2 46.1 876.4 -18',
  '164.2 540 333 331.6 563.2 369.2 629 235 694.8 100.8 840.5 48.2 862.9 -18',
  '173.8 540 339.5 336.4 567.3 368.8 629 235 690.7 101.2 828.8 50.3 849.3 -18',
  '183.4 540 346 341.1 571.4 368.4 629 235 686.6 101.6 817 52.4 835.7 -18',
  '193 540 352.5 345.9 575.5 368 629 235 682.5 102 805.2 54.5 822.1 -18',
  '202.6 540 359 350.7 579.6 367.6 629 235 678.4 102.4 793.5 56.6 808.6 -18',
  '212.2 540 365.5 355.5 583.8 367.2 629 235 674.2 102.8 781.8 58.8 795 -18',
  '221.9 540 372 360.3 587.9 366.9 629 235 670.1 103.1 770 60.9 781.4 -18',
  '231.5 540 378.5 365.1 592 366.5 629 235 666 103.5 758.2 63 767.9 -18',
  '241.1 540 385 369.9 596.1 366.1 629 235 661.9 103.9 746.5 65.1 754.3 -18',
  '250.7 540 391.5 374.6 600.2 365.7 629 235 657.8 104.3 734.8 67.2 740.7 -18',
  '260.3 540 398 379.4 604.3 365.3 629 235 653.7 104.7 723 69.3 727.1 -18',
  '269.9 540 404.5 384.2 608.4 364.9 629 235 649.6 105.1 711.2 71.4 713.6 -18',
  '279.5 540 411 389 612.5 364.5 629 235 645.5 105.5 699.5 73.5 700 -18',
  '289.1 540 417.5 393.8 616.6 364.1 629 235 641.4 105.9 687.8 75.6 686.4 -18',
  '298.7 540 424 398.6 620.7 363.7 629 235 637.3 106.3 676 77.7 672.9 -18',
  '308.3 540 430.5 403.4 624.8 363.3 629 235 633.2 106.7 664.2 79.8 659.3 -18',
  '317.9 540 437 408.1 628.9 362.9 629 235 629.1 107.1 652.5 81.9 645.7 -18',
  '327.5 540 443.5 412.9 633 362.5 629 235 625 107.5 640.8 84 632.1 -18',
  '337.1 540 450 417.7 637.1 362.1 629 235 620.9 107.9 629 86.1 618.6 -18',
  '346.8 540 456.5 422.5 641.2 361.8 629 235 616.8 108.2 617.2 88.2 605 -18',
  '356.4 540 463 427.3 645.4 361.4 629 235 612.6 108.6 605.5 90.4 591.4 -18',
  '366 540 469.5 432.1 649.5 361 629 235 608.5 109 593.8 92.5 577.9 -18',
  '375.6 540 476 436.9 653.6 360.6 629 235 604.4 109.4 582 94.6 564.3 -18',
  '385.2 540 482.5 441.6 657.7 360.2 629 235 600.3 109.8 570.2 96.7 550.7 -18',
  '394.8 540 489 446.4 661.8 359.8 629 235 596.2 110.2 558.5 98.8 537.1 -18',
  '404.4 540 495.5 451.2 665.9 359.4 629 235 592.1 110.6 546.8 100.9 523.6 -18',
  '414 540 502 456 670 359 629 235 588 111 535 103 510 -18',
  '315 540 440 388 565 493 707 393 778 343 840 342 900 298',
  '333.8 540 455.4 396.1 575.3 493.8 710.9 400.2 781.4 352.6 841.2 350.5 900 307.8',
  '352.5 540 470.8 404.2 585.7 494.5 714.8 407.5 784.8 362.2 842.5 359 900 317.5',
  '371.2 540 486.2 412.2 596 495.2 718.8 414.8 788.2 371.8 843.8 367.5 900 327.2',
  '390 540 501.7 420.3 606.3 496 722.7 422 791.7 381.3 845 376 900 337',
  '408.8 540 517.1 428.4 616.7 496.8 726.6 429.2 795.1 390.9 846.2 384.5 900 346.8',
  '427.5 540 532.5 436.5 627 497.5 730.5 436.5 798.5 400.5 847.5 393 900 356.5',
  '446.2 540 547.9 444.6 637.3 498.2 734.4 443.8 801.9 410.1 848.8 401.5 900 366.2',
  '465 540 563.3 452.7 647.7 499 738.3 451 805.3 419.7 850 410 900 376',
  '483.8 540 578.8 460.8 658 499.8 742.2 458.2 808.8 429.2 851.2 418.5 900 385.8',
  '502.5 540 594.2 468.8 668.3 500.5 746.2 465.5 812.2 438.8 852.5 427 900 395.5',
  '521.2 540 609.6 476.9 678.7 501.2 750.1 472.8 815.6 448.4 853.8 435.5 900 405.2',
  '540 540 625 485 689 502 754 480 819 458 855 444 900 415',
].map((l) => l.split(' ').map(Number));

function storedPause(): boolean {
  try {
    return localStorage.getItem(PAUSE_KEY) === '1';
  } catch {
    return false;
  }
}

function lineAt(a: readonly number[], i: number, t: number): string {
  const side = i >= MAIN;
  const u = side ? (i - MAIN) / (LINES.length - MAIN - 1) : i / (MAIN - 1);
  const q = t + u * 1.9 + (side ? 1.6 : 0);
  const { sin, cos } = Math;
  const dx = side ? 18 * sin(q) : 29 * sin(t);
  const dy = side ? 27 * cos(q) : 24 * sin(t * 1.4);
  const v = [...a];
  const add = (k: number, d: number) => void (v[k] = (v[k] ?? 0) + d);
  add(0, 23 * sin(q));
  add(2, 31 * cos(q));
  add(3, 34 * sin(q));
  for (const k of [4, 6, 8]) {
    add(k, dx);
    add(k + 1, dy);
  }
  add(10, 25 * sin(q));
  add(11, 24 * cos(q));
  if ((a[12] ?? 0) > 850) add(13, 21 * sin(q));
  const p = v.map((x) => x.toFixed(1));
  return `M${p.slice(0, 2).join(' ')}C${p.slice(2).join(' ')}`;
}

/** Motiv samt Schalter zum Anhalten. Ruht außerhalb des Sichtbereichs und bei „Bewegung reduzieren“. */
export function lineMotif(): { art: SVGSVGElement; toggle: HTMLButtonElement } {
  const art = document.createElementNS(NS, 'svg');
  art.setAttribute('viewBox', '0 0 850 500');
  art.setAttribute('preserveAspectRatio', 'none'); // füllt die Bühne, damit die Linien erst am Rand enden
  art.setAttribute('class', 'hero-motif');
  art.setAttribute('aria-hidden', 'true');
  const paths = LINES.map((_, i) => {
    const p = document.createElementNS(NS, 'path');
    if (i % 8 === 2) p.setAttribute('class', 'light');
    art.append(p);
    return p;
  });
  let t = 0;
  let last = 0;
  let visible = false;
  let frame = 0;
  let paused = storedPause() || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const draw = () => paths.forEach((p, i) => p.setAttribute('d', lineAt(LINES[i]!, i, t)));
  const step = (now: number) => {
    frame = 0;
    if (paused || !visible || !art.isConnected) return;
    // 30 Bilder je Sekunde genügen für die ruhige Bewegung und schonen den Akku
    if (now - last >= 32) {
      if (last) t += Math.min(now - last, 80) * 0.0003;
      last = now;
      draw();
    }
    frame = requestAnimationFrame(step);
  };
  const play = () => {
    last = 0;
    if (!frame) frame = requestAnimationFrame(step);
  };
  new IntersectionObserver((entries) => {
    visible = entries.at(-1)?.isIntersecting ?? false;
    if (visible) play();
  }).observe(art);
  const toggle = button('', 'ghost small hero-motion', () => {
    paused = !paused;
    try {
      localStorage.setItem(PAUSE_KEY, paused ? '1' : '0');
    } catch {
      /* ohne Browserspeicher gilt die Wahl nur bis zum Neuladen */
    }
    label();
    play();
  });
  const label = () => {
    toggle.textContent = paused ? __('Bewegung starten') : __('Bewegung anhalten');
  };
  toggle.dataset.role = 'motif-toggle';
  label();
  draw();
  return { art, toggle };
}

/**
 * Seitenkopf als Bühne (ADR-0107): Nachtblau, Text links, rechts das Motiv vom Rand angeschnitten. Es ruht;
 * nur beim Seitenwechsel zeichnen sich die Linien einmal (style.css, `.enter`).
 */
export function pageHead(cls: string): HTMLElement {
  const head = el('header', `${cls} stage`);
  const art = document.createElementNS(NS, 'svg');
  art.setAttribute('viewBox', '0 0 850 500');
  art.setAttribute('preserveAspectRatio', 'none');
  art.setAttribute('class', 'stage-motif');
  art.setAttribute('aria-hidden', 'true');
  LINES.forEach((a, i) => {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', lineAt(a, i, 0));
    p.setAttribute('pathLength', '1');
    if (i % 8 === 2) p.setAttribute('class', 'light');
    p.style.setProperty('--i', String(i));
    art.append(p);
  });
  head.append(art);
  return head;
}
