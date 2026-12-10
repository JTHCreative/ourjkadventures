/* j+k adventures: the Collector's Path map on "my collection" (collection.html). A little pen-drawn map in a window:
   a dotted path winds from a log cabin past pine woods and a mountain to a hill, with ten stops on it, one for each
   pin registered. A registered pin drops a red location marker on its stop and the walked part of the path turns red;
   the milestones (3, 6 and 10) get a gold marker with a crown. Hovering a stop (or tapping it, or tabbing to it) opens
   a little card with the pin and the day it was registered.

   The window works like a map on a phone: drag to look around, pinch or the + and - buttons to zoom, ctrl (or cmd)
   and scroll to zoom with a mouse. The drawing (the "world") is one picture that's moved and scaled; the stops sit on
   top of it in their own layer and stay the same size at every zoom, so they're always easy to tap.

   account.js hands this file the person's pins and their count; nothing here talks to the server. */

export const PATH_END = 10;
export const MARKS = [3, 6, 10];

// Which pin goes on which stop: the pins that counted, oldest first. A pin on us (free) never earns a step, and the
// path stops at ten, so a pin registered after that joins the collection but not the map. Like stamps in a passport:
// the first stamp goes in the first box, whatever order you look at them in.
export function pathPins(pins, charges) {
  const n = Math.max(0, Math.min(PATH_END, Number(charges) || 0));
  return (pins || [])
    .filter((p) => p && p.free !== true)
    .slice()
    .sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))
    .slice(0, n);
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
// "september 20, 2026", on the person's own calendar
export function dayWords(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + d.getFullYear();
}

// the drawing runs from -60,-80 to 1260,860 (a wide paper margin round the path); OX and OY move it into the window
const W = 1320, H = 940, OX = 60, OY = 80;
const START = { x: 140 + OX, y: 680 + OY };

const MARK_PIN = '<svg viewBox="0 0 34 46" aria-hidden="true" focusable="false"><path d="M17 45 C 12 36 2 28 2 17 A15 15 0 1 1 32 17 C 32 28 22 36 17 45 Z" fill="var(--accent)" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round"/><circle cx="17" cy="17" r="6" fill="var(--cream-50)" stroke="var(--ink)" stroke-width="1.6"/></svg>';
const MARK_CROWN = '<svg viewBox="0 0 40 66" aria-hidden="true" focusable="false"><path d="M7 14 L10 2 L16 9 L20 0 L24 9 L30 2 L33 14 Z" fill="var(--honey-400)" stroke="var(--honey-800)" stroke-width="1.8" stroke-linejoin="round"/><circle cx="10" cy="2.5" r="2" fill="var(--balloon-500)"/><circle cx="20" cy="1" r="2" fill="var(--cobalt-700)"/><circle cx="30" cy="2.5" r="2" fill="var(--balloon-500)"/><path d="M20 65 C 14 54 3 45 3 33 A17 17 0 1 1 37 33 C 37 45 26 54 20 65 Z" fill="var(--honey-400)" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round"/><circle cx="20" cy="33" r="7.5" fill="var(--cream-50)" stroke="var(--honey-800)" stroke-width="1.8"/><path d="M20 29.5 l1.2 2.4 2.6 .4 -1.9 1.8 .5 2.6 -2.4 -1.3 -2.4 1.3 .5 -2.6 -1.9 -1.8 2.6 -.4 z" fill="var(--honey-600)"/></svg>';
export const LEGEND_PIN = MARK_PIN;
export const LEGEND_CROWN = MARK_CROWN;

const TOOLS = '<div class="pm-tools">'
  + '<button class="pm-tool" type="button" data-zoom="in" aria-label="zoom in"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>'
  + '<button class="pm-tool" type="button" data-zoom="out" aria-label="zoom out"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg></button>'
  + '<button class="pm-tool" type="button" data-zoom="fit" aria-label="see the whole map"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>'
  + '</div>';

const WORLD = `<svg viewBox="-60 -80 1320 940" aria-hidden="true" focusable="false">
  <defs>
    <!-- simple shapes, one solid pen weight, no colour: the paper fill only hides what's behind -->
    <g id="pm-pine">
      <!-- a tall, narrow pine with jagged, saw-tooth sides and a little trunk, like a pen-drawn map -->
      <path d="M0 -4 v14"/>
      <path d="M0 -58 L-4 -48 L-1.5 -48 L-7 -37 L-3 -37 L-10 -25 L-5 -25 L-13 -12 L-7 -12 L-15 -2 L15 -2 L7 -12 L13 -12 L5 -25 L10 -25 L3 -37 L7 -37 L1.5 -48 L4 -48 Z" fill="var(--cream-50)"/>
    </g>
    <!-- the one big mountain: three peaks, open at the bottom, and a scalloped snow cap -->
    <g id="pm-mountain">
      <path d="M-90 0 L-55 -70 L-40 -55 L-10 -105 L15 -70 L35 -88 L90 0 Z" fill="var(--cream-50)" stroke="none"/>
      <path d="M-90 0 L-55 -70 L-40 -55 L-10 -105 L15 -70 L35 -88 L90 0"/>
      <path d="M-22 -85 q4 6 8 0 q4.5 6 9 0 q4.5 6 9 0"/>
    </g>
    <g id="pm-cloud-art">
      <!-- a long flat base with three round puffs on it: a small one, a big one a little left of middle, a middle-sized one -->
      <path d="M-55 0 q-7 0 -7 -5 q0 -5 7 -6 L-26 -13 a14 14 0 0 1 17 -19 a26 26 0 1 1 48 -14 a17 17 0 0 1 8 33 L55 -13 q7 0 7 7 q0 6 -7 6 Z" fill="var(--cream-50)"/>
    </g>
    <g id="pm-cloud-shade"><path d="M-55 0 q-7 0 -7 -5 q0 -5 7 -6 L-26 -13 a14 14 0 0 1 17 -19 a26 26 0 1 1 48 -14 a17 17 0 0 1 8 33 L55 -13 q7 0 7 7 q0 6 -7 6 Z" fill="var(--ink)" stroke="none"/></g>
    <filter id="pm-cloud-blur" x="-40%" y="-150%" width="180%" height="400%"><feGaussianBlur stdDeviation="6"/></filter>
    <mask id="pm-walked-mask" maskUnits="userSpaceOnUse">
      <path id="pm-walked-reveal" class="pm-walked" fill="none" stroke="#fff" stroke-width="30" stroke-linecap="round"/>
    </mask>
  </defs>

  <g fill="none" stroke="var(--ink)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
    <rect x="-400" y="-400" width="2000" height="1600" fill="var(--parchment)" stroke="none"/>
    <path d="M-20 -30 Q290 -60 600 -36 T1220 -46 Q1248 400 1222 818 Q600 848 -26 824 Q-46 400 -20 -30 Z" fill="var(--cream-50)" stroke="var(--line-strong)" stroke-width="1.5" stroke-dasharray="3 8"/>

    <!-- the big mountain -->
    <use href="#pm-mountain" transform="translate(520 200)"/>

    <!-- woods: pines only, each with a little room around it -->
    <use href="#pm-pine" x="464" y="480"/><use href="#pm-pine" transform="translate(506 500) scale(1.15)"/><use href="#pm-pine" x="548" y="474"/>
    <use href="#pm-pine" x="780" y="404"/><use href="#pm-pine" transform="translate(824 424) scale(1.15)"/><use href="#pm-pine" x="868" y="402"/>
    <use href="#pm-pine" x="174" y="424"/><use href="#pm-pine" x="216" y="436"/>
    <use href="#pm-pine" x="604" y="652"/><use href="#pm-pine" transform="translate(648 676) scale(1.25)"/><use href="#pm-pine" x="694" y="654"/><use href="#pm-pine" x="600" y="752"/>
    <use href="#pm-pine" x="810" y="706"/><use href="#pm-pine" x="856" y="718"/>
    <use href="#pm-pine" x="1108" y="296"/><use href="#pm-pine" x="1148" y="312"/>
    <use href="#pm-pine" x="54" y="598"/><use href="#pm-pine" x="98" y="612"/>

    <!-- home, where the path starts: a little log cabin in 3D, logs on the walls, log ends at the corner, a stone chimney -->
    <g transform="translate(90 696)">
      <path d="M-24 0 V-22 L-10 -38 L4 -22 V0 Z" fill="var(--cream-50)"/>
      <path d="M4 0 L32 -10 V-32 L4 -22 Z" fill="var(--cream-50)"/>
      <path d="M-14 -41 L-10 -38 L4 -22 L7 -19 L36 -30 L33 -33 L18 -49 Z" fill="var(--cream-50)"/>
      <path d="M-10 -38 L18 -49"/>
      <path d="M-24 -6 H-17 M-3 -6 H4 M-24 -12 H-17 M-3 -12 H4 M-24 -18 H4 M4 -6 L32 -16 M4 -12 L32 -22 M4 -18 L32 -28" stroke-width="1.8"/>
      <path d="M-17 0 V-14 H-3 V0" fill="var(--cream-50)"/>
      <path d="M14 -13 L22 -16 V-22 L14 -19 Z" fill="var(--cream-50)" stroke-width="2"/>
      <path d="M23 -40 V-52 H30 V-37" fill="var(--cream-50)"/>
      <path d="M23 -46 H30" stroke-width="1.6"/>
    </g>
    <!-- a tent by the woods, also in 3D: the front, the long side going back, the open flap -->
    <g transform="translate(184 562)">
      <path d="M16 0 L0 -28 L24 -38 L42 -10 Z" fill="var(--cream-50)"/>
      <path d="M-16 0 L0 -28 L16 0 Z" fill="var(--cream-50)"/>
      <path d="M-6 0 L0 -14 L6 0 M0 -28 V-14 M-20 2 h6 M44 -8 l4 -2 M0 -28 l-3 -7 M24 -38 l2 -7" stroke-width="2"/>
    </g>
    <!-- the end: a little hill, open at the bottom -->
    <path d="M1000 158 q38 -28 76 0"/>

                  <!-- clouds float across the whole map, left to right, each with a soft shadow on the ground below it -->
    <g class="pm-cloud c1" style="--rest: 220px">
      <use class="pm-shade" href="#pm-cloud-shade" transform="translate(18 236) scale(.95 .32)"/>
      <use href="#pm-cloud-art" transform="translate(0 170) scale(.95)"/>
    </g>
    <g class="pm-cloud c2" style="--rest: 760px">
      <use class="pm-shade" href="#pm-cloud-shade" transform="translate(12 462) scale(.6 .22)"/>
      <use href="#pm-cloud-art" transform="translate(0 420) scale(.6)"/>
    </g>
    <g class="pm-cloud c3" style="--rest: 1040px">
      <use class="pm-shade" href="#pm-cloud-shade" transform="translate(15 760) scale(.75 .26)"/>
      <use href="#pm-cloud-art" transform="translate(0 706) scale(.75)"/>
    </g>
  </g>
  <path id="pm-path" d="M140 680 C 300 720, 430 650, 420 560 S 250 430, 360 350 S 640 360, 690 470 S 880 610, 960 520 S 1060 330, 940 290 S 660 250, 640 160 S 840 70, 1040 128"
        fill="none" stroke="var(--line-strong)" stroke-width="5" stroke-linecap="round" stroke-dasharray="0.1 16" opacity=".55"/>
  <path d="M140 680 C 300 720, 430 650, 420 560 S 250 430, 360 350 S 640 360, 690 470 S 880 610, 960 520 S 1060 330, 940 290 S 660 250, 640 160 S 840 70, 1040 128"
        fill="none" stroke="var(--accent)" stroke-width="6.5" stroke-linecap="round" stroke-dasharray="0.1 16" mask="url(#pm-walked-mask)"/>
</svg>`;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Builds the map inside win (an empty div), showing pins and charges. Returns { update(pins, charges, landing) }:
// landing true drops the newest marker in with a little bounce (right after registering one).
export function mountPathMap(win, data) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  win.classList.add('pm-window');
  win.tabIndex = 0;
  win.setAttribute('role', 'group');
  win.setAttribute('aria-label', 'map of your collector\'s path. drag to look around, and scroll, pinch or use the buttons to zoom. tab to visit each stop.');
  win.innerHTML = '<div class="pm-world">' + WORLD + '</div><div class="pm-pins"></div>'
    + '<div class="pm-pop" role="status" aria-live="polite"></div>' + TOOLS;
  const world = win.querySelector('.pm-world');
  const pinsLayer = win.querySelector('.pm-pins');
  const pop = win.querySelector('.pm-pop');
  const path = win.querySelector('#pm-path');
  const reveal = win.querySelector('#pm-walked-reveal');
  const LEN = path.getTotalLength();
  reveal.setAttribute('d', path.getAttribute('d'));
  reveal.style.strokeDasharray = LEN + ' ' + LEN;

  // ten stops spaced along the path (the cabin at the very start isn't a stop)
  const stops = [];
  for (let i = 1; i <= PATH_END; i++) {
    const at = LEN * (0.04 + 0.96 * (i - 1) / (PATH_END - 1));
    const p = path.getPointAtLength(at);
    const s = { n: i, x: p.x + OX, y: p.y + OY, len: at, mark: MARKS.indexOf(i) >= 0 };
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pm-stop' + (s.mark ? ' is-mark' : '');
    b.innerHTML = '<span class="dot dot-out"></span><span class="dot dot-in"></span>'
      + '<span class="mark">' + (s.mark ? MARK_CROWN : MARK_PIN) + '</span>'
      + (s.mark ? '<span class="crown-sparkle"><i></i><i></i><i></i></span>' : '');
    s.el = b;
    pinsLayer.appendChild(b);
    stops.push(s);
  }

  // ---------- which stops are reached ----------
  let onPath = [];
  let count = 0;
  function pinName(pin) { return pin.name + (pin.size === 'large' ? ' (large)' : ''); }
  function label(s) {
    const pin = onPath[s.n - 1];
    const mark = s.mark ? '. a milestone: something special.' : '.';
    if (pin) return 'stop ' + s.n + ' of ' + PATH_END + ': your ' + pinName(pin) + (pin.at ? ', registered ' + dayWords(pin.at) : '') + mark;
    return 'stop ' + s.n + ' of ' + PATH_END + ': still ahead' + mark;
  }
  function paint() {
    stops.forEach((s) => {
      s.el.classList.toggle('is-done', s.n <= count);
      s.el.setAttribute('aria-label', label(s));
      s.el.style.zIndex = s.n <= count ? 2 : 1;
    });
    reveal.style.strokeDashoffset = LEN - (count ? stops[count - 1].len : 0);
  }
  function land(s) {
    s.el.classList.remove('is-landing');
    void s.el.offsetWidth;
    s.el.classList.add('is-landing');
    if (reduce.matches) return;
    const puff = document.createElement('span');
    puff.className = 'pm-puff';
    [[-22, 4], [22, 4], [-14, -10], [14, -10], [0, 10]].forEach((d) => {
      const i = document.createElement('i');
      i.style.setProperty('--dx', d[0] + 'px');
      i.style.setProperty('--dy', d[1] + 'px');
      puff.appendChild(i);
    });
    setTimeout(() => { s.el.appendChild(puff); setTimeout(() => puff.remove(), 700); }, 300);
  }

  // ---------- moving and zooming ----------
  let view = { s: 1, x: 0, y: 0 };
  const vw = () => win.clientWidth;
  const vh = () => win.clientHeight;
  const fitScale = () => Math.min(vw() / W, vh() / H);
  const coverScale = () => Math.max(vw() / W, vh() / H);
  // on a narrow window the whole map would be tiny, so it never zooms out past filling most of the height
  const minScale = () => Math.max(fitScale() * 0.95, coverScale() * 0.8);
  const maxScale = () => Math.max(fitScale() * 4, 1.6);
  function clamp() {
    const s = view.s, pad = 40, ww = W * s, wh = H * s;
    view.x = ww + pad * 2 <= vw() ? (vw() - ww) / 2 : Math.min(pad, Math.max(vw() - ww - pad, view.x));
    // a little more give at the top, so the stops near the top edge have room for their cards
    view.y = wh + pad * 2 <= vh() ? (vh() - wh) / 2 : Math.min(pad * 4, Math.max(vh() - wh - pad, view.y));
  }
  function apply() {
    clamp();
    world.style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.s + ')';
    stops.forEach((s) => { s.el.style.transform = 'translate(' + (view.x + s.x * view.s) + 'px,' + (view.y + s.y * view.s) + 'px)'; });
    if (openStop) placePop(openStop);
  }
  function zoomAt(f, cx, cy) {
    const s = Math.min(maxScale(), Math.max(minScale(), view.s * f)), k = s / view.s;
    view.x = cx - (cx - view.x) * k;
    view.y = cy - (cy - view.y) * k;
    view.s = s;
    apply();
  }
  let tween = 0;
  function glideTo(target) {
    cancelAnimationFrame(tween);
    if (reduce.matches) { view = target; apply(); return; }
    const from = { s: view.s, x: view.x, y: view.y }, t0 = performance.now(), dur = 420;
    (function step(t) {
      let k = Math.min(1, (t - t0) / dur);
      k = 1 - Math.pow(1 - k, 3);
      view.s = from.s + (target.s - from.s) * k;
      view.x = from.x + (target.x - from.x) * k;
      view.y = from.y + (target.y - from.y) * k;
      apply();
      if (k < 1) tween = requestAnimationFrame(step);
    })(t0);
  }
  const centerOn = (x, y, s) => ({ s, x: vw() / 2 - x * s, y: vh() / 2 - y * s });
  function fit() { const s = Math.max(fitScale(), minScale()); return { s, x: (vw() - W * s) / 2, y: (vh() - H * s) / 2 }; }
  // open on the newest pin, a little zoomed in; with none yet, on the cabin at the start
  function startView() {
    const s = Math.max(fitScale() * 1.3, coverScale());
    const at = count ? stops[count - 1] : START;
    return centerOn(at.x, at.y + 30, s);
  }

  win.querySelectorAll('[data-zoom]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const how = b.getAttribute('data-zoom');
      if (how === 'fit') { glideTo(fit()); return; }
      const s = Math.min(maxScale(), Math.max(minScale(), view.s * (how === 'in' ? 1.4 : 1 / 1.4))), k = s / view.s;
      glideTo({ s, x: vw() / 2 - (vw() / 2 - view.x) * k, y: vh() / 2 - (vh() / 2 - view.y) * k });
    });
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
  });

  // the scroll wheel zooms in and out around the pointer. a trackpad pinch arrives as ctrl + wheel and
  // needs a stronger nudge; lines and pages are turned into pixels first, so every mouse feels the same
  win.addEventListener('wheel', (e) => {
    e.preventDefault();
    cancelAnimationFrame(tween);
    let d = e.deltaY;
    if (e.deltaMode === 1) d *= 16;
    else if (e.deltaMode === 2) d *= vh();
    d = Math.max(-120, Math.min(120, d));
    const r = win.getBoundingClientRect();
    zoomAt(Math.exp(-d * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  // safari on iphones and ipads also sends its own pinch "gesture" events: stop those zooming the whole page
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => win.addEventListener(t, (e) => e.preventDefault()));

  // drag with one finger or the mouse; pinch with two
  const pts = new Map();
  let moved = 0, last = null, pinch = null;
  win.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    cancelAnimationFrame(tween);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { moved = 0; last = { x: e.clientX, y: e.clientY }; }
    if (pts.size === 2) {
      const a = Array.from(pts.values());
      pinch = { d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), mx: (a[0].x + a[1].x) / 2, my: (a[0].y + a[1].y) / 2 };
    }
  });
  window.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = win.getBoundingClientRect();
    if (pts.size >= 2 && pinch) {
      const a = Array.from(pts.values());
      const d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y), mx = (a[0].x + a[1].x) / 2, my = (a[0].y + a[1].y) / 2;
      view.x += mx - pinch.mx;
      view.y += my - pinch.my;
      zoomAt(d / pinch.d, mx - r.left, my - r.top);
      pinch = { d, mx, my };
      moved = 99;
      return;
    }
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    moved += Math.abs(dx) + Math.abs(dy);
    last = { x: e.clientX, y: e.clientY };
    if (moved > 6) {
      if (!win.classList.contains('is-dragging')) {
        win.classList.add('is-dragging');
        try { win.setPointerCapture(e.pointerId); } catch (err) { /* already gone */ }
      }
      view.x += dx;
      view.y += dy;
      apply();
    }
  });
  function up(e) {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinch = null;
    if (pts.size === 1) { const v = Array.from(pts.values())[0]; last = { x: v.x, y: v.y }; }
    if (!pts.size) win.classList.remove('is-dragging');
  }
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);

  // keyboard on the map itself: arrows look around, + and - zoom, 0 shows it all
  win.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closePop(true); win.focus(); return; }
    if (e.target !== win) return;
    const step = 60, k = e.key;
    if (k === 'ArrowLeft') view.x += step;
    else if (k === 'ArrowRight') view.x -= step;
    else if (k === 'ArrowUp') view.y += step;
    else if (k === 'ArrowDown') view.y -= step;
    else if (k === '+' || k === '=') { e.preventDefault(); zoomAt(1.25, vw() / 2, vh() / 2); return; }
    else if (k === '-' || k === '_') { e.preventDefault(); zoomAt(0.8, vw() / 2, vh() / 2); return; }
    else if (k === '0') { e.preventDefault(); glideTo(fit()); return; }
    else return;
    e.preventDefault();
    apply();
  });

  // ---------- the card that pops up over a stop ----------
  let openStop = null, closeTimer = 0;
  function fillPop(s) {
    const pin = onPath[s.n - 1];
    let html = '';
    if (pin) {
      html += '<div class="art"><span class="shadow"></span><img src="assets/img/pins/' + encodeURIComponent(pin.slug) + '.webp" alt="" width="74" height="74"></div>';
      html += '<p class="pop-step">stop ' + s.n + ' of ' + PATH_END + '</p>';
      html += '<p class="pop-name">' + esc(pinName(pin)) + '</p>';
      if (pin.number) html += '<p class="pop-when">no. ' + esc(pin.number) + ' of ' + esc(pin.of) + '</p>';
      if (pin.at) html += '<p class="pop-when">registered ' + dayWords(pin.at) + '</p>';
      if (s.mark) html += '<p class="pop-special">you reached ' + s.n + ' pins! something special lives here. we\'re still working out what.</p>';
    } else {
      html += '<div class="art is-empty"><span class="ghost">' + s.n + '</span></div>';
      html += '<p class="pop-step">stop ' + s.n + ' of ' + PATH_END + '</p>';
      html += '<p class="pop-name">still ahead</p>';
      html += '<p class="pop-when">' + (s.n === count + 1 ? 'your next pin lands here.' : (s.n - count) + ' more pins to get here.') + '</p>';
      if (s.mark) html += '<p class="pop-special">at ' + s.n + ' pins: something special.</p>';
    }
    pop.innerHTML = html;
    const img = pop.querySelector('img');
    if (img) img.addEventListener('error', () => { img.hidden = true; }, { once: true });
  }
  const popRoom = (s) => (s.n <= count ? (s.mark ? 72 : 52) : 26);
  function placePop(s) {
    const x = view.x + s.x * view.s, y = view.y + s.y * view.s;
    const pw = pop.offsetWidth, ph = pop.offsetHeight, above = popRoom(s);
    const fitsAbove = y - above - ph - 12 >= 8, fitsBelow = y + 30 + ph + 8 <= vh();
    const below = !fitsAbove && fitsBelow, side = !fitsAbove && !fitsBelow;
    let left = Math.min(vw() - pw - 8, Math.max(8, x - pw / 2));
    let top = below ? y + 30 : y - above - ph - 10;
    if (side) { // no room above or below: beside the stop instead, whichever side has more room
      left = x + 30 + pw <= vw() - 8 || x < vw() / 2 ? Math.min(vw() - pw - 8, x + 30) : Math.max(8, x - 30 - pw);
      top = Math.min(vh() - ph - 8, Math.max(8, y - ph / 2));
    }
    pop.classList.toggle('is-below', below);
    pop.classList.toggle('is-side', side);
    pop.style.setProperty('--px', left + 'px');
    pop.style.setProperty('--py', top + 'px');
    pop.style.setProperty('--tail', Math.max(-pw / 2 + 18, Math.min(pw / 2 - 18, x - left - pw / 2)) + 'px');
  }
  function openPop(s) {
    clearTimeout(closeTimer);
    if (openStop === s) return;
    if (openStop) openStop.el.classList.remove('is-open');
    openStop = s;
    s.el.classList.add('is-open');
    pop.classList.remove('is-open');
    fillPop(s);
    placePop(s);
    void pop.offsetWidth;
    pop.classList.add('is-open');
  }
  function closePop(now) {
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (!openStop) return;
      openStop.el.classList.remove('is-open');
      openStop = null;
      pop.classList.remove('is-open');
    }, now ? 0 : 180);
  }
  stops.forEach((s) => {
    s.el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && !pts.size) openPop(s); });
    s.el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') closePop(); });
    s.el.addEventListener('focus', () => {
      openPop(s);
      // keep a stop reached with the keyboard inside the window
      const x = view.x + s.x * view.s, y = view.y + s.y * view.s;
      if (x < 60 || x > vw() - 60 || y < 120 || y > vh() - 40) glideTo(centerOn(s.x, s.y + 40, view.s));
    });
    s.el.addEventListener('blur', () => closePop());
    s.el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (moved > 6) return;
      if (openStop === s && e.pointerType !== 'mouse' && e.detail) { closePop(true); return; }
      openPop(s);
    });
  });
  pop.addEventListener('pointerenter', () => clearTimeout(closeTimer));
  pop.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') closePop(); });
  pop.addEventListener('pointerdown', (e) => e.stopPropagation());
  win.addEventListener('click', () => { if (moved <= 6) closePop(true); });
  // the window hides its overflow, but a browser still scrolls it to show a focused stop: undo that, the map pans itself
  win.addEventListener('scroll', () => { win.scrollTop = 0; win.scrollLeft = 0; });
  window.addEventListener('resize', apply);

  function update(pins, charges, landing) {
    const before = count;
    onPath = pathPins(pins, charges);
    count = onPath.length;
    closePop(true);
    paint();
    if (landing && count > before && count) {
      const s = stops[count - 1];
      glideTo(centerOn(s.x, s.y + 30, Math.max(view.s, fitScale() * 1.3)));
      land(s);
    }
  }
  update(data.pins, data.charges, false);
  view = startView();
  apply();
  // the window may not have its size until it's shown: settle once it has one
  if (!vw()) requestAnimationFrame(() => { view = startView(); apply(); });
  return { update };
}
