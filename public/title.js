// GrowthBot title: a pixel wordmark the Rovers put together, and the crew that settles on it.
//
// It runs on the same 15 fps clock and the same board pixels as board.js, on its own canvas, so a
// Rover here is the same size as a Rover in the office underneath.
//
// The Rover, its tools and its acted sequences are copied verbatim from board.js, which keeps them
// private to createBoard. A change to the bot there has to be repeated here until the drawing code
// is pulled into one module. The only addition is the `air` pose flag (no floor shadow in flight).
//
// The canvas is taller than the title: LEAD rows of clear sky sit above row 0, so a bot can fly in
// from the top of the page instead of appearing at the title's own top edge.
//
// Letterforms: FS Pixel Sans by NZWStudios2024, Open Font License (see /fonts).

export const TW = 354;
export const TH = 72;
export const LEAD = 110; // rows of sky above the title that the canvas also covers
export const INTROS = ['Airlift', 'Edit bay', 'Move in'];

const FPS = 15;
const SETTLED = 200; // a tick by which every intro has reached its idle loop

// ---------- colour (board.js) ----------
function hex(c) { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function mix(a, b, t) {
  const x = hex(a), y = hex(b);
  return 'rgb(' + Math.round(x[0] + (y[0] - x[0]) * t) + ',' + Math.round(x[1] + (y[1] - x[1]) * t) + ',' + Math.round(x[2] + (y[2] - x[2]) * t) + ')';
}
const AW = {
  a: '#f4ecd8', h: '#fffaee', s: '#d9cba8', d: '#b9a983', n: '#1a2340', nd: '#111830', e: '#4d9bff', eh: '#a5d0ff', k: '#aab4c8', l: '#4d9bff',
  ca: '#4c4c58', ch: '#7a7a8c', cs: '#3a3a44', cd: '#2e2e36', sh: '#fffaee', ha: '#8b7cf0', hs: '#6c5fd0'
};
const SL = {
  a: '#96918a', h: '#a39e96', s: '#78736c', d: '#6c6862', n: '#4b4844', nd: '#42403c', e: '#aea89e', eh: '#aea89e', k: '#78736c', l: '#5a5651',
  ca: '#5a5753', ch: '#6c6964', cs: '#4e4b48', cd: '#44423f', sh: '#a39e96', ha: '#6b667a', hs: '#5b566a'
};
const palCache = {};
function palFor(t) {
  t = Math.round((t || 0) * 10) / 10;
  if (!palCache[t]) {
    const p = {};
    for (const k in AW) p[k] = mix(AW[k], SL[k], t);
    palCache[t] = p;
  }
  return palCache[t];
}

// ---------- drawing surface (the parts of board.js G that the title uses) ----------
function G(ctx) {
  const g = {
    r(x, y, w, h, c) { if (w > 0 && h > 0) { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); } },
    s(x, y, rows, pal) {
      for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) {
        const c = pal[rows[j][i]]; if (c) { ctx.fillStyle = c; ctx.fillRect(x + i, y + j, 1, 1); }
      }
    },
    pad(x, y, w, h, c, b) {
      g.r(x + 1, y, w - 2, h, c); g.r(x, y + 1, w, h - 2, c);
      if (b) { g.r(x + 1, y, w - 2, 1, b); g.r(x + 1, y + h - 1, w - 2, 1, b); g.r(x, y + 1, 1, h - 2, b); g.r(x + w - 1, y + 1, 1, h - 2, b); }
    },
    // A whole-pixel crop of a prepared sprite.
    img(src, sx, sy, sw, sh, dx, dy) { if (sw > 0 && sh > 0) ctx.drawImage(src, sx, sy, sw, sh, dx, dy, sw, sh); }
  };
  return g;
}

// ---------- the bot: Rover (board.js) ----------
const TAU = Math.PI * 2, HOVER = 3;
const STD = { shell: [7, 8, 9, 9, 9, 9, 9, 9, 9, 8], arm: 5 };
const SUIT = { shell: [7, 8, 9, 9, 9, 9, 9, 9, 9, 9, 9, 8], arm: 8, suit: 4, sleeve: 1 };
function inShell(S, x, y) { const h = S[y]; return h != null && x >= -h && x < h; }
function inJacket(L, x, y) {
  if (!L.suit) return false;
  if (y >= L.shell.length - L.suit) return true;
  return (y === 7 && (x <= -8 || x >= 7)) || (y === 6 && (x === -9 || x === 8));
}
function shell(g, cx, top, P, L) {
  const S = L.shell;
  for (let y = 0; y < S.length; y++) for (let x = -S[y]; x < S[y]; x++) {
    const j = inJacket(L, x, y);
    let c = j ? P.ca : P.a;
    if (!inShell(S, x, y - 1) && x < 0) c = P.h;
    if (!inShell(S, x + 1, y) || (!j && !inShell(S, x, y + 2))) c = j ? P.cs : P.s;
    if (!inShell(S, x, y + 1)) c = j ? P.cd : P.d;
    if (j && !inShell(S, x - 1, y) && inShell(S, x, y + 1)) c = P.ch;
    g.r(cx + x, top + y, 1, 1, c);
  }
}
const FRONT = ['...LwkkwL...', '....LttL.pp.', '.....te.....'];
function suitFront(g, x, y, P) { g.s(x - 6, y, FRONT, { L: P.ch, w: P.sh, k: P.hs, t: P.ha, e: P.hs, p: P.sh }); }
function bobOf(amp, k) { return amp === 2 ? Math.round(1 + Math.sin(k / 26 * TAU)) : amp === 1 ? (Math.sin(k / 34 * TAU) > 0 ? 1 : 0) : 0; }
function drawBot(g, cx, by, p, k, L) {
  L = L || STD;
  const P = palFor(p.tone), x = cx + (p.dx || 0), turn = Math.round(p.turn || 0);
  const lift = Math.max(0, HOVER + bobOf(p.bob || 0, k) - (p.dy || 0)), top = by - lift - L.shell.length;
  const sw = Math.max(8, Math.min(16, 16 - (lift - HOVER) * 2));
  if (!p.air) g.r(x - sw / 2, by, sw, 1, 'rgba(0,0,0,.42)');
  shell(g, x, top, P, L);
  if (L.suit) suitFront(g, x - turn, top + L.shell.length - L.suit, P);
  const vx = x - 7 - turn;
  g.pad(vx, top + 2, 14, 6, P.n); g.r(vx + 1, top + 2, 12, 1, P.nd);
  const e = p.eye == null ? 4 : p.eye, c = vx + 7 + Math.max(-1, Math.min(1, p.lookX || 0));
  const y0 = top + 3 + (p.lookY || 0), yb = Math.min(top + 8, y0 + 4), yt = Math.max(top + 2, yb - Math.min(e, 5));
  for (let i = 0; i < 2; i++) {
    const ex = i ? c + 2 : c - 5;
    if (e === 0) g.r(ex - (i ? 0 : 1), top + 5, 4, 1, P.e);
    else if (e === -1) { g.r(ex, top + 4, 3, 1, P.e); g.r(ex, top + 5, 1, 1, P.e); g.r(ex + 2, top + 5, 1, 1, P.e); }
    else { g.r(ex, yt, 3, yb - yt, P.e); if (e >= 3) g.r(ex, yt, 3, 1, P.eh); }
  }
  const kn = p.knob || 0;
  g.r(x + 3, top - 2 - kn, 3, 2 + kn, P.k); g.r(x + 4, top - 2 - kn, 1, 1, p.led || P.l);
  return { x, ay: top + L.arm, P, sl: L.sleeve };
}
function nub(g, x, y, P, lit, sl) { g.r(x, y, 2, 3, sl ? P.ca : P.a); if (lit) g.r(x, y, 2, 1, sl ? P.ch : P.h); g.r(x, y + 2, 2, 1, sl ? P.cs : P.s); }
function limb(g, sx, sy, hx, hy, P, right, sl) {
  const x1 = right ? hx - 1 : hx + 2, y1 = hy + 1, n = Math.max(Math.abs(sx - x1), Math.abs(sy - y1), 1);
  for (let i = 0; i <= n; i++) g.r(Math.round(x1 + (sx - x1) * i / n), Math.round(y1 + (sy - y1) * i / n), 2, 3, sl ? P.ca : P.a);
  g.r(hx, hy, 3, 4, P.a); g.r(right ? hx + 3 : hx - 1, hy + 1, 1, 2, P.a); g.r(hx, hy, 3, 1, P.h); g.r(hx, hy + 3, 3, 1, P.d);
}
function arms(g, b, p, cx, by) {
  let L = null, R = null;
  const a = p.h1, c = p.h2;
  if (a && c) { if (a[0] <= c[0]) { L = a; R = c; } else { L = c; R = a; } }
  else if (a) { if (a[0] < 0) L = a; else R = a; }
  // p.tuck (title only): the hands are held in under the body, so no arm shows.
  const t = p.tuck;
  if (L) limb(g, t ? cx + L[0] + 2 : b.x - 10, t ? by + L[1] + 1 : b.ay, cx + L[0], by + L[1], b.P, false, b.sl); else nub(g, b.x - 11, b.ay, b.P, true, b.sl);
  if (R) limb(g, t ? cx + R[0] - 1 : b.x + 8, t ? by + R[1] + 1 : b.ay, cx + R[0], by + R[1], b.P, true, b.sl); else nub(g, b.x + 9, b.ay, b.P, false, b.sl);
}

// ---------- tools (board.js) ----------
const LID = {
  1: [[0, 0], [1, -1], [2, -1], [3, -2], [4, -2], [5, -3], [6, -3], [7, -4]],
  2: [[0, 0], [0, -1], [1, -2], [1, -3], [2, -4], [2, -5], [3, -6], [3, -7]],
  3: [[0, 0], [0, -1], [0, -2], [-1, -3], [-1, -4], [-1, -5], [-2, -6], [-2, -7]],
  4: [[0, 0], [-1, -1], [-1, -2], [-2, -3], [-2, -4], [-3, -5], [-3, -6], [-4, -7]]
};
function trail(g, x, y, tr, w, h) {
  if (!tr) return;
  for (let i = 0; i < tr.length; i++) g.r(x - (w >> 1) + tr[i][0], y - h + tr[i][1], w, h, 'rgba(200,205,214,' + (0.34 - i * 0.14) + ')');
}
function laptop(g, x, y, lp) {
  const a = lp.a || 0, bx = x - 5, by = y - 2;
  trail(g, x, y, lp.tr, 10, 3);
  g.r(bx, by, 10, 1, '#e6e9ee'); g.r(bx, by + 1, 10, 1, '#8f95a0');
  if (a === 0) { g.r(bx, by - 1, 10, 1, '#b9bec7'); return; }
  const pts = LID[a], scr = lp.on ? '#a8e6ff' : '#4a5263', back = '#8a909c';
  for (let i = 0; i < pts.length; i++) {
    const px = bx + pts[i][0], py = by - 1 + pts[i][1];
    if (a === 1) { g.r(px, py - 1, 1, 1, back); g.r(px, py, 1, 1, scr); }
    else { g.r(px - 1, py, 1, 1, back); g.r(px, py, 1, 1, scr); }
  }
  if (lp.on) g.r(bx + 2, by - 5, 6, 4, 'rgba(168,230,255,.10)');
}
function timeline(g, x, y, w, h, tk) {
  const ph = tk % 30, px = Math.floor(ph * w / 30);
  for (let i = 0; i < w; i += 3) g.r(x + i, y, 1, 1, '#3a4152');
  g.r(x, y + 2, 5, 2, '#39c6a5'); g.r(x + 5, y + 2, 3, 2, '#9b8cff'); g.r(x + 8, y + 2, 4, 2, '#39c6a5');
  g.r(x, y + 5, 3, 1, '#e98bb0'); g.r(x + 4, y + 5, 7, 1, '#2f9d86');
  if (ph >= 18) g.r(x + 7, y + 2, 1, 2, '#12151c');
  g.r(x + px, y, 1, h, '#ffffff');
  if (ph === 18 || ph === 19) g.r(x + 6, y + 1, 3, 4, '#ffffff');
}
function cart(g, x, fy, c, tk) {
  const h = c.h || 0; if (h <= 0) return;
  const ty = fy - h;
  g.r(x - 13, ty, 26, 1, '#8a8f9a'); g.r(x - 13, ty + 1, 26, 1, '#565b66');
  if (h > 3) { g.r(x - 12, ty + 2, 1, h - 3, '#565b66'); g.r(x + 11, ty + 2, 1, h - 3, '#565b66'); }
  g.r(x - 13, fy - 1, 3, 1, '#2c3038'); g.r(x + 10, fy - 1, 3, 1, '#2c3038');
  const m = c.m || 0;
  if (m > 0) {
    const mx = x - 13, my = ty - 1 - m;
    g.r(mx + 6, ty - 1, 2, 1, '#38342f');
    g.r(mx, my, 14, m, '#4d4841'); g.r(mx, my, 14, 1, '#6a645c');
    if (m >= 4) { g.r(mx + 1, my + 1, 12, m - 2, c.on ? '#12151c' : '#1d1e22'); if (c.on && m >= 10) timeline(g, mx + 1, my + 1, 12, m - 2, tk); }
  }
  if (c.kb) { g.r(x + 3, ty - 2, 8, 1, '#c3c8d0'); g.r(x + 3, ty - 1, 8, 1, '#7f8591'); }
}
const ZG = [['zzzz', '..z.', '.z..', 'zzzz'], ['zzzzz', '...z.', '..z..', '.z...', 'zzzzz'], ['zzzzzz', '....z.', '...z..', '..z...', '.z....', 'zzzzzz']];
function zz(g, x, y, k) {
  for (let i = 0; i < 2; i++) {
    const a = (k + i * 21) % 42, s = a < 14 ? 0 : a < 28 ? 1 : 2, rise = Math.floor(a * 0.3);
    const drift = [0, 0, 1, 1, 0, 0, -1, -1][Math.floor(a / 3) % 8], col = a < 30 ? '#9a948a' : a < 36 ? '#716c64' : '#4a4640';
    g.s(x + drift + Math.floor(a / 3), y - rise, ZG[s], { z: col });
  }
}

// ---------- scripts (board.js) ----------
function X(a, b) { return Object.assign({}, a, b); }
function S(...args) {
  let o = [];
  for (const f of args) {
    if (Array.isArray(f[0])) { o = o.concat(S(...f)); continue; }
    for (let n = 0; n < f[0]; n++) o.push(f[1]);
  }
  return o;
}
function hop(b) {
  const d = b.dy || 0;
  return [[1, X(b, { dy: d - 1, eye: -1, bob: 0 })], [2, X(b, { dy: d - 3, eye: -1, bob: 0 })], [1, X(b, { dy: d - 1, eye: -1, bob: 0 })], [1, X(b, { dy: d + 1, bob: 0 })], [2, b]];
}
const I2 = { bob: 2 };
const OPEN = [[4, I2], [3, X(I2, { lookX: -1 })], [1, X(I2, { lookX: -1, eye: 1 })], [2, X(I2, { lookX: -1 })], [3, X(I2, { lookX: 1 })], [2, { dy: 1, eye: 2, lookX: 1 }]];
const TAPS = [0, 1, 0, 0, 1, 1, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0];

function miloScript() {
  const rx = -16, ry = -8, T = { turn: 1, lookX: -1, dy: -1, bob: 1 };
  const on = { x: rx, y: ry, a: 3, on: 1 }, shut = { x: rx, y: ry, a: 0 };
  const intro = S(OPEN,
    [2, { dy: 1, lookX: 1, h1: [11, -10], lp: { x: 11, y: -5, a: 0, back: 1 } }],
    [1, { dy: 0, lookY: -1, h1: [5, -21], h2: [-8, -21], lp: { x: 0, y: -19, a: 0 } }],
    [2, { dy: -2, lookY: -1, eye: 5, h1: [5, -24], h2: [-8, -24], lp: { x: 0, y: -22, a: 0 } }],
    [1, { dy: -1, turn: 1, lookX: -1, lookY: -1, h1: [-11, -18], lp: { x: -9, y: -18, a: 0, tr: [[4, -1], [8, -2]] } }],
    [1, X(T, { bob: 0, h1: [-12, -14], lp: { x: -14, y: -11, a: 0, tr: [[4, -4]] } })],
    [1, X(T, { bob: 0, dy: 0, h1: [-13, -12], lp: { x: rx, y: ry + 1, a: 0 }, fx: { t: 'puff', x: rx - 2, y: ry, w: 7 } })],
    [2, X(T, { lp: shut })],
    [1, X(T, { h1: [-13, -17], lp: { x: rx, y: ry, a: 1 } })],
    [1, X(T, { h1: [-17, -20], lp: { x: rx, y: ry, a: 2 } })],
    [1, X(T, { lp: { x: rx, y: ry, a: 4 } })],
    [2, X(T, { lp: { x: rx, y: ry, a: 3 } })],
    [2, X(T, { lp: on, eye: 5 })],
    hop(X(T, { lp: on })));
  const loop = [];
  for (let i = 0; i < 72; i++) {
    const p = X(T, { lp: on, lookX: (i % 18) < 14 ? -1 : 0, h1: [[-13, -14, -16, -14][(i >> 2) % 4], -14 - TAPS[(i >> 1) % 16]] });
    if (i % 36 === 20 || i % 36 === 21) p.eye = 1;
    if (i >= 52 && i < 62) { p.h1 = [-11, -12]; p.lookX = 0; p.lookY = -1; if (i >= 55 && i < 58) { p.knob = 1; p.led = '#ffffff'; } }
    loop.push(p);
  }
  return { intro, loop };
}

function editScript() {
  const cx = -24, T = { turn: 1, lookX: -1, dy: -1, bob: 1 };
  function ct(h, m, kb, on) { return { x: cx, h, m: m || 0, kb: kb || 0, on: on || 0 }; }
  const full = ct(8, 10, 1, 1);
  const intro = S(OPEN,
    [1, { dy: 2, lookX: -1, h1: [-14, -6], ct: ct(2) }], [1, { dy: 0, lookX: -1, h1: [-14, -11], ct: ct(6) }],
    [1, { dy: -1, lookX: -1, ct: ct(10) }], [2, { dy: -1, lookX: -1, ct: ct(8) }],
    [1, X(T, { ct: ct(8, 4) })], [1, X(T, { ct: ct(8, 9) })], [1, X(T, { ct: ct(8, 12) })], [2, X(T, { ct: ct(8, 10) })],
    [1, X(T, { ct: ct(8, 10, 1), h1: [-15, -14] })], [2, X(T, { ct: ct(8, 10, 1) })],
    [2, X(T, { ct: full, eye: 5 })],
    hop(X(T, { ct: full })));
  const loop = [];
  for (let i = 0; i < 60; i++) {
    const ph = i % 30, cut = ph === 18 || ph === 19;
    const p = X(T, { ct: full, tk: i, lookX: ph < 20 ? -1 : 0, h1: [-18 + [0, 0, 1, 1, 2, 2, 3, 3, 2, 2, 1, 1][i % 12], cut ? -13 : -14] });
    if (cut) { p.dy = 0; p.bob = 0; }
    if (i % 40 === 31 || i % 40 === 32) p.eye = 1;
    loop.push(p);
  }
  return { intro, loop };
}

function sleepScript() {
  const Z = { tone: 1, eye: 0, dy: 3, zz: 1 };
  const intro = S(
    [8, I2], [4, { bob: 2, eye: 3 }], [4, { bob: 1, eye: 2 }], [3, { bob: 1, eye: 3 }], [5, { eye: 2, lookY: 1, dy: 1 }], [2, { eye: 5, dy: -1 }], [3, {}],
    [3, { eye: 2, dy: 1 }], [3, { eye: 1, dy: 2, tone: 0.2 }],
    [1, { eye: 0, dy: 3, tone: 0.4, fx: { t: 'puff', x: 0, y: 0, w: 11 } }], [3, { eye: 0, dy: 3, tone: 0.6 }], [3, { eye: 0, dy: 3, tone: 0.8 }]);
  const loop = S([22, Z], [3, X(Z, { led: '#7d7972' })], [8, X(Z, { led: '#a39e96' })], [3, X(Z, { led: '#7d7972' })]);
  return { intro, loop };
}
const SCRIPTS = { milo: miloScript(), edit: editScript(), sleep: sleepScript() };
const OPEN_LEN = S(OPEN).length;

// One acting bot with its tool, as board.js draws it.
function drawActor(g, cx, by, p, k, look) {
  if (p.ct) cart(g, cx + p.ct.x, by, p.ct, p.tk || 0);
  if (p.lp && p.lp.back) laptop(g, cx + p.lp.x, by + p.lp.y, p.lp);
  if (p.fx && p.fx.t === 'puff') {
    const fx = cx + p.fx.x, fy = by + p.fx.y, w = p.fx.w || 8;
    g.r(fx - w, fy - 1, 2, 1, '#9a9388'); g.r(fx + w - 1, fy - 1, 2, 1, '#9a9388');
    g.r(fx - w - 2, fy - 3, 1, 1, '#6f695f'); g.r(fx + w + 2, fy - 3, 1, 1, '#6f695f');
  }
  const body = drawBot(g, cx, by, p, k, look);
  if (p.lp && !p.lp.back) laptop(g, cx + p.lp.x, by + p.lp.y, p.lp);
  arms(g, body, p, cx, by);
  if (p.zz) zz(g, cx + 10, by - 17, k);
}

// ---------- the wordmark ----------
// One character is one font pixel. Each font pixel becomes a CELL x CELL block, thickened by BOLD
// to the right and down so diagonal neighbours join into one solid piece a bot can carry.
const FONT = {
  G: ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.###.'],
  r: ['#.##.', '##..#', '#....', '#....', '#....'],
  o: ['.###.', '#...#', '#...#', '#...#', '.###.'],
  w: ['#...#', '#...#', '#.#.#', '#.#.#', '.#.#.'],
  t: ['.#.', '.#.', '###', '.#.', '.#.', '.#.', '.#.'],
  h: ['#....', '#....', '#.##.', '##..#', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.']
};
const WORD = 'GrowthBot';
const CELL = 4, BOLD = 2, DEPTH = 3, GAP = 3;
const FY = 60;            // the row under the letter faces
const GND = FY + DEPTH;   // the floor line: letters stand on it, bots cast their shadow on it
// The Rover's own shell tones, so the title is made of the same stuff as the bots.
const INK = { face: AW.a, hi: AW.h, sh: AW.s, lo: AW.d, side: '#94866a', foot: '#6f6450' };
const UNRENDERED = '#34344c'; // a letter not rendered yet: a step up from the night sky behind it

function sprite(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(G(c.getContext('2d')));
  return c;
}

function makeGlyph(rows) {
  const W = rows[0].length * CELL + BOLD, H = rows.length * CELL + BOLD;
  const m = [];
  for (let y = 0; y < H; y++) m.push(new Array(W).fill(false));
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (row[c] !== '#') continue;
      for (let y = r * CELL; y < r * CELL + CELL + BOLD; y++) for (let x = c * CELL; x < c * CELL + CELL + BOLD; x++) m[y][x] = true;
    }
  });
  const at = (x, y) => y >= 0 && y < H && x >= 0 && x < W && m[y][x];
  // The face is lit like the Rover's shell (light from the top left); under every bottom edge
  // the block shows DEPTH rows of its side.
  const solid = (face) => sprite(W, H + DEPTH, (g) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!at(x, y)) continue;
      let c = INK.face;
      if (!at(x, y - 1)) c = INK.hi;
      if (!at(x + 1, y) || !at(x, y + 2)) c = INK.sh;
      if (!at(x, y + 1)) c = INK.lo;
      g.r(x, y, 1, 1, face || c);
      if (!at(x, y + 1)) for (let d = 1; d <= DEPTH && !at(x, y + d); d++) g.r(x, y + d, 1, 1, face || (d === DEPTH ? INK.foot : INK.side));
    }
  });
  // Where a carrying bot's hands go. Only the letter's top row is held, and only where it lies
  // under a shoulder, so an arm is always short and straight: both hands on a wide top, one hand
  // on an ascender (h), and on a narrow stem (t) both hands tucked in under the body.
  let ga = 0, gb = W - 1;
  while (ga < W - 1 && !at(ga, 0)) ga++;
  while (gb > 0 && !at(gb, 0)) gb--;
  const mid = W >> 1, reachL = Math.abs(ga - (mid - 10)) <= 4, reachR = Math.abs(gb - (mid + 9)) <= 4;
  const tuck = !reachL && !reachR;
  const grip = { tuck, at: [reachL || tuck ? ga : null, reachR || tuck ? gb : null].filter((v) => v != null) };
  const feet = [];
  for (let x = 0; x < W; x++) {
    if (!at(x, H - 1)) continue;
    const last = feet[feet.length - 1];
    if (last && last[1] === x) last[1] = x + 1; else feet.push([x, x + 1]);
  }
  return { w: W, h: H, full: solid(), ghost: solid(UNRENDERED), white: solid('#ffffff'), grip, feet };
}

let wordCache = null;
function buildWord() {
  if (wordCache) return wordCache;
  const glyphs = {};
  for (const ch of new Set(WORD)) glyphs[ch] = makeGlyph(FONT[ch]);
  const total = [...WORD].reduce((n, ch) => n + glyphs[ch].w, 0) + GAP * (WORD.length - 1);
  let x = Math.round((TW - total) / 2);
  const L = [...WORD].map((ch) => {
    const gl = glyphs[ch], l = { ch, gl, x, top: FY - gl.h, cx: x + (gl.w >> 1) };
    x += gl.w + GAP;
    return l;
  });
  const xTop = L[1].top; // the top of the small letters, where the crew sits
  wordCache = {
    L,
    bot: 6,          // index of the B: the word splits here in the edit-bay intro
    eye: L[7],       // the o of Bot looks back at you
    left: L[0].x, right: L[8].x + L[8].gl.w,
    // Milo sits on the r so the taller G is his desk; a worker naps across the w; the editor parks
    // on the floor to the right, facing the word.
    perch: { milo: { cx: L[1].x + 7, by: xTop }, nap: { cx: L[3].cx, by: xTop }, edit: { cx: L[8].x + L[8].gl.w + 56, by: GND } }
  };
  return wordCache;
}

function letter(g, l, dx = 0, dy = 0, kind = 'full') { g.img(l.gl[kind], 0, 0, l.gl.w, l.gl.h + DEPTH, l.x + dx, l.top + dy); }
function footShadow(g, l, dx = 0) { for (const [a, b] of l.gl.feet) g.r(l.x + dx + a + 1, GND, b - a, 1, 'rgba(0,0,0,.34)'); }
function dust(g, l, n, dx = 0) {
  const a = l.x + dx, b = a + l.gl.w, y = GND - 1 - n;
  g.r(a - 2 - n, y, 2, 1, n ? '#6f695f' : '#9a9388'); g.r(b + n, y, 2, 1, n ? '#6f695f' : '#9a9388');
  if (!n) { g.r(a - 4, y - 2, 1, 1, '#6f695f'); g.r(b + 3, y - 2, 1, 1, '#6f695f'); }
}

// The o of Bot is a Rover visor. n counts ticks since it powered on (below zero: dark).
function visor(g, l, n, look, dx = 0, dy = 0) {
  const x = l.x + dx + 6, y = l.top + dy + 6;
  g.r(x, y, 10, 10, AW.n); g.r(x, y, 10, 1, AW.nd);
  if (n < 0) return;
  const blink = n % 76 === 60 || n % 76 === 61 || n % 76 === 66;
  const open = n < 2 ? 1 : n < 3 ? 2 : blink ? 1 : 4;
  const lx = Math.max(-1, Math.min(1, look.x)), ey = y + 3 + Math.max(0, Math.min(1, look.y));
  for (let i = 0; i < 2; i++) {
    const ex = x + 1 + i * 5 + lx;
    g.r(ex, ey + Math.ceil((4 - open) / 2), 3, open, AW.e);
    if (open >= 3) g.r(ex, ey, 3, 1, AW.eh);
  }
}

// ---------- staging ----------
const outCubic = (u) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);
// A flight that starts from a standstill: slow out, quick middle, slow in. One value per eighth.
const FROM_REST = [0, 0.06, 0.24, 0.48, 0.69, 0.84, 0.93, 0.97, 1];
const fromRest = (u) => {
  const f = Math.max(0, Math.min(1, u)) * 8, i = Math.min(7, Math.floor(f));
  return FROM_REST[i] + (FROM_REST[i + 1] - FROM_REST[i]) * (f - i);
};

// A crew member flies from `from` to its perch over [t0, t0 + dur], lands, then acts out its
// office sequence (intro once, then the loop) as it does on the board. `skip` drops the first
// frames of the idle wait that opens every office sequence, so the tools come out sooner.
function member(g, k, m) {
  const n = k - m.t0;
  if (n < 0) return;
  const { cx, by } = m.to;
  if (n < m.dur) {
    const u = (m.ease || outCubic)(n / m.dur), dir = Math.sign(cx - m.from[0]) || 1, near = n >= m.dur - 1;
    const x = Math.round(m.from[0] + (cx - m.from[0]) * u);
    const y = Math.round(m.from[1] + (by - m.from[1]) * u - (m.arc || 0) * Math.sin(Math.PI * n / m.dur));
    drawActor(g, x, y, { air: near ? 0 : 1, bob: 0, turn: near ? 0 : -dir, lookX: near ? 0 : dir, lookY: 1 }, k, m.look);
    return;
  }
  if (n === m.dur) { drawActor(g, cx, by, { dy: 1, bob: 0, eye: 2 }, k, m.look); return; }
  const i = n - m.dur - 1;
  let p;
  if (m.pose) p = m.pose(i);
  else {
    const s = SCRIPTS[m.script], j = i + (m.skip || 0);
    p = j < s.intro.length ? s.intro[j] : s.loop[(j - s.intro.length) % s.loop.length];
  }
  drawActor(g, cx, by, p, k + (m.ph || 0), m.look);
}

function crew(g, k, W, at) {
  const P = W.perch;
  // Back to front: the editor on the floor, the napper, then Milo and his laptop.
  member(g, k, Object.assign({ script: 'edit', to: P.edit, from: [TW + 14, 12], dur: 8, ph: 9, skip: 8 }, at.edit));
  member(g, k, Object.assign({ script: 'sleep', to: P.nap, from: [P.nap.cx + 8, -2], dur: 8, ph: 21, skip: 6 }, at.nap));
  member(g, k, Object.assign({ script: 'milo', look: SUIT, to: P.milo, from: [W.left - 18, 1], dur: 9, skip: 8 }, at.milo));
}

// 1 · Airlift. Three workers relay the nine letters down from above, then two of them stay on:
// one naps on the w, one wheels out the edit cart. Milo arrives last to look the work over.
// How far above its place a carried letter is, tick by tick. The second and third steps are set so
// a carrier is either wholly above the top edge or in view down to its visor, never a sliver.
const DROP = [-68, -40, -19, -9, -4, -2, -1, 0];
const DRIFT = [9, 7, 5, 3, 2, 1, 0, 0]; // and how far to the right: every letter comes in from the same side
const TRIP = 12;
function airlift(g, k, W, look) {
  const trips = [];
  [0, 2, 4].forEach((s0, w) => { for (let t = 0; t < 3; t++) trips.push({ start: s0 + t * TRIP, l: W.L[w + t * 3], stays: t === 2 && w !== 1 }); });
  // Letters first and bots after, so a letter arriving next door never paints over a carrier.
  for (const t of trips) {
    const n = k - t.start, l = t.l;
    if (n < 0) continue;
    if (n >= 7) { footShadow(g, l); letter(g, l); if (l === W.eye) visor(g, l, k - 37, look); }
    else { letter(g, l, DRIFT[n], DROP[n]); if (l === W.eye) visor(g, l, -1, look, DRIFT[n], DROP[n]); }
  }
  for (const t of trips) {
    const n = k - t.start, l = t.l;
    if (n < 0 || n > 11) continue;
    if (n <= 7) {
      if (n === 7) dust(g, l, 0);
      const cx = l.cx + DRIFT[n], by = l.top + DROP[n], gp = l.gl.grip;
      const hands = gp.at.map((x) => [l.x + DRIFT[n] + x - 1 - cx, -1]);
      drawActor(g, cx, by, { air: 1, bob: 0, lookY: 1, dy: (gp.tuck ? 2 : 0) + (n === 7 ? 1 : 0), tuck: gp.tuck, h1: hands[0], h2: hands[1] }, k, STD);
    } else if (n === 8) {
      dust(g, l, 1);
      drawActor(g, l.cx, l.top, { air: 1, bob: 0, dy: -2, eye: -1 }, k, STD);
    } else if (!t.stays) {
      drawActor(g, l.cx, l.top + [-8, -19, -50][n - 9], { air: 1, bob: 0, lookY: -1 }, k, STD); // gone by the third step
    }
  }
  // The two carriers that stay take off from a standstill. Milo waits until they are nearly down,
  // so no more than two bots are crossing the title at once.
  const b = W.L[6], t = W.L[8];
  crew(g, k, W, {
    nap: { t0: 33, from: [b.cx, b.top], arc: 12, ease: fromRest },
    edit: { t0: 37, from: [t.cx, t.top], dur: 7, ease: fromRest },
    milo: { t0: 40 }
  });
}

// 2 · Edit bay. The title starts as a rough cut: unrendered letters with a bad take spliced into
// the middle. An editor sets up the cart, scrubs the playhead across to render it, and cuts the
// bad take out so the two halves close up.
const SETUP = [15, 16, 17, 19, 20, 21, 22, 25, 29]; // the cart sequence from the office intro, tightened
function junk(g, x, flash, drop) {
  const h = 22 - drop, y = FY - h;
  if (h <= 0) return;
  if (flash === 1) { g.r(x, y, 20, h + DEPTH, '#ffffff'); return; }          // the cut: one tick of white,
  if (flash === 2) { g.r(x + 4, y + 3, 12, h + DEPTH - 6, INK.face); return; }  // then a smaller cream afterimage
  g.r(x, y, 20, h, '#343842'); g.r(x, y, 20, 1, '#474c57'); g.r(x, FY, 20, DEPTH, '#23262d');
  for (let i = 1; i < 20; i += 4) { g.r(x + i, y + 1, 2, 1, '#565b66'); if (h > 4) g.r(x + i, y + h - 2, 2, 1, '#565b66'); }
  if (h >= 22) {
    g.r(x + 2, y + 4, 16, 14, '#3d3564');
    for (let i = 0; i < 8; i++) { g.r(x + 6 + i, y + 7 + i, 1, 1, AW.ha); g.r(x + 13 - i, y + 7 + i, 1, 1, AW.ha); }
  }
}
function editBay(g, k, W, look, top) {
  const SPREAD = 13, SWEEP = 13, CUT = 22, JOINED = 27, DONE = 31; // both sweeps run at about 17px a tick
  const xc = W.L[W.bot].x - 2;                       // the cut point, in the gap between h and B
  const xl = W.left - SPREAD - 3, xr = W.right + 3;
  const off = k < CUT + 3 ? SPREAD : k === CUT + 3 ? 7 : k === CUT + 4 ? 2 : 0;
  const play = k < SWEEP ? xl : k <= CUT ? xl + (xc - xl) * (k - SWEEP) / (CUT - SWEEP) : k < JOINED ? xc : k <= DONE ? xc + (xr - xc) * (k - JOINED) / (DONE - JOINED) : xr;
  const px = Math.round(play);
  // The ruler and the playhead come in over two ticks as the monitor goes up, and leave the same
  // way once the last letter is rendered: 0 and 1 are the steps in and out, 2 is fully there.
  const IN = SWEEP - 2;
  const tl = k < IN || k > DONE + 2 ? -1 : k === IN || k === DONE + 2 ? 0 : k === IN + 1 || k === DONE + 1 ? 1 : 2;

  if (tl >= 0) {                                     // the timeline ruler under the word
    const c = ['#232337', '#34344c', '#4a4a66'][tl];
    for (let x = xl, i = 0; x <= W.right + SPREAD + 3; x += 3, i++) g.r(x, GND + (i % 8 ? 4 : 3), 1, i % 8 ? 1 : 2, c);
  }
  W.L.forEach((l, i) => {
    const dx = i < W.bot ? -off : off, x = l.x + dx;
    const done = k > DONE ? l.gl.w : Math.max(0, Math.min(l.gl.w, px - x));
    if (!off) footShadow(g, l);
    if (done < l.gl.w) letter(g, l, dx, 0, 'ghost');
    g.img(l.gl.full, 0, 0, done, l.gl.h + DEPTH, x, l.top);
    if (done > 0 && done < l.gl.w) g.img(l.gl.white, Math.max(0, done - 2), 0, Math.min(2, done), l.gl.h + DEPTH, x + Math.max(0, done - 2), l.top);
    if (l === W.eye && done >= 16) visor(g, l, k - (DONE + 1), look, dx);
  });
  if (k < CUT + 3) junk(g, xc - 10, k === CUT ? 1 : k === CUT + 1 ? 2 : 0, k === CUT + 2 ? 12 : 0);
  if (tl >= 0) {                                     // the playhead, dropping in from the top edge and lifting back out
    const up = [44 - top, 14, 0][tl];
    g.r(px, 20 - up, 1, GND + 6 - 20, 'rgba(255,255,255,.82)'); g.r(px - 2, 17 - up, 5, 3, '#ffffff'); g.r(px - 1, 20 - up, 3, 1, '#ffffff');
  }

  const E = SCRIPTS.edit;
  crew(g, k, W, {
    edit: {
      t0: 0, dur: 4, from: [TW + 14, 10], ph: 9,
      pose(i) {                                      // i = 0 on tick 5
        if (i < SETUP.length) return E.intro[SETUP[i]];
        const kk = i + 5;
        if (kk <= DONE) return E.loop[(kk - SWEEP + 9) % 60];   // lands the loop's cut frames on CUT
        if (kk <= DONE + 7) return E.intro[OPEN_LEN + 15 + (kk - DONE - 1)]; // the hop
        return E.loop[(kk - DONE - 8) % 60];
      }
    },
    milo: { t0: DONE, from: [W.left - 18, top + 1] },
    nap: { t0: DONE + 4, from: [W.perch.nap.cx + 8, top - 2] }
  });
}

// 3 · Move in. The letters come up out of the floor one after another, then the crew flies in and
// sets up on top of them.
const RISE = [0.52, 0.85, 1, 1]; // how much of a letter is out of the floor, tick by tick; the last two hop 1 and 2 rows clear
function moveIn(g, k, W, look) {
  W.L.forEach((l, j) => {
    const n = k - 1 - j, full = l.gl.h + DEPTH;
    if (n < 0) return;
    if (n >= RISE.length) { footShadow(g, l); letter(g, l); return; }
    const vis = Math.round(full * RISE[n]), top = GND - vis - Math.max(0, n - 1);
    g.img(l.gl.full, 0, 0, l.gl.w, vis, l.x, top);
    if (l === W.eye && vis > 6) {                     // the o comes up with its visor already in it
      g.r(l.x + 6, top + 6, 10, Math.min(10, vis - 6), AW.n); g.r(l.x + 6, top + 6, 10, 1, AW.nd);
    }
    if (n === 3) dust(g, l, 0);
  });
  if (k >= 12) visor(g, W.eye, k - 15, look);
  crew(g, k, W, { edit: { t0: 5 }, milo: { t0: 9 }, nap: { t0: 12 } });
}

const SCENES = [airlift, editBay, moveIn];

// ---------- mount ----------
export function createTitle(mountEl, options = {}) {
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const still = reduce || Boolean(options.hold);
  let variant = Math.max(1, Math.min(SCENES.length, Math.round(options.variant) || 1));
  let k = options.pre != null ? Math.max(0, Math.round(options.pre)) : reduce ? SETTLED : 0;

  // The mount keeps the title's own 354 x 72 box; the canvas hangs from its bottom edge and runs
  // LEAD rows up past its top, and never takes a click meant for whatever is up there.
  const cv = document.createElement('canvas');
  cv.width = TW;
  cv.height = TH + LEAD;
  cv.setAttribute('aria-hidden', 'true');
  cv.style.cssText = `position:absolute;left:0;bottom:0;width:100%;height:${100 * (TH + LEAD) / TH}%;pointer-events:none`;
  mountEl.textContent = '';
  mountEl.style.position = 'relative';
  mountEl.appendChild(cv);
  const ctx = cv.getContext('2d');
  ctx.translate(0, LEAD);
  let sky = 0; // rows of sky in view above the title, set by sky()
  const g = G(ctx);
  const W = buildWord();

  // The visor in the o follows the pointer: sideways, and down when you are over the office.
  const look = { x: 0, y: 0 };
  function onMove(e) {
    const r = cv.getBoundingClientRect();
    const ex = r.left + (W.eye.cx / TW) * r.width, dead = r.width * 0.05;
    look.x = e.clientX < ex - dead ? -1 : e.clientX > ex + dead ? 1 : 0;
    look.y = e.clientY > r.bottom ? 1 : 0;
  }
  if (!still) window.addEventListener('pointermove', onMove, { passive: true });

  function paint() {
    ctx.clearRect(0, -LEAD, TW, TH + LEAD);
    const scene = SCENES[variant - 1];
    if (scene === editBay) { scene(g, k, W, look, -sky); return; }
    ctx.save();                                        // the other intros are staged for the 72 rows alone
    ctx.beginPath(); ctx.rect(0, 0, TW, TH); ctx.clip();
    scene(g, k, W, look);
    ctx.restore();
  }

  let raf = 0, last = 0, onScreen = true, paused = false;
  const tickMs = 1000 / FPS;
  function frame(ts) {
    if (!last) last = ts;
    let due = Math.floor((ts - last) / tickMs);
    if (due > 0) {
      last += due * tickMs;
      if (due > 3) due = 1;
      k += due;
      paint();
    }
    raf = requestAnimationFrame(frame);
  }
  function start() { if (!still && !paused && !raf && onScreen) { last = 0; raf = requestAnimationFrame(frame); } }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }

  // The idle loop is decoration: it stops when the title scrolls out of view.
  let watcher = null;
  if (!still && 'IntersectionObserver' in window) {
    watcher = new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
      if (onScreen) start(); else stop();
    });
    watcher.observe(cv);
  }

  const api = {
    get variant() { return variant; },
    // Replay an intro from its first tick. With reduced motion the finished title stays put.
    play(v) {
      if (v != null) variant = Math.max(1, Math.min(SCENES.length, Math.round(v) || 1));
      if (!reduce) k = 0;
      paint();
      start();
    },
    // The page's own pause control.
    pause(on) { paused = Boolean(on); if (paused) stop(); else start(); },
    // How many rows of sky show above the title (up to LEAD). Flights start just out of view above them.
    sky(rows) { sky = Math.max(0, Math.min(LEAD, Math.round(rows) || 0)); if (!raf) paint(); },
    destroy() {
      stop();
      if (watcher) watcher.disconnect();
      window.removeEventListener('pointermove', onMove);
    }
  };

  paint();
  start();
  return api;
}
