// Pixel-art board engine lifted verbatim from design/home.html (354x200 board pixels, 15fps).
// Parameterized for live state updates, dynamic badges (0-9), and clickable bots + stations.

export function createBoard(mountEl, options = {}) {
  const onSelect = options.onSelect || (() => {});
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FPS = 15;
  const BW = 354;
  const BH = 200;

  // ---------- colour ----------
  function hex(c) { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function mix(a, b, t) {
    const x = hex(a), y = hex(b);
    return 'rgb(' + Math.round(x[0] + (y[0] - x[0]) * t) + ',' + Math.round(x[1] + (y[1] - x[1]) * t) + ',' + Math.round(x[2] + (y[2] - x[2]) * t) + ')';
  }

  const BG = '#10131C', LINE = '#435583', AMBER = '#a3bfff';
  const ST = { research: '#4d9bff', rec: '#ff5a4d', edit: '#39c6a5', sleep: '#8a857b' };
  const MAT = {
    wood: { hi: '#c08a5b', b: '#a36f45', lo: '#7a4f2f', d: '#553521' },
    metal: { hi: '#6a645c', b: '#4d4841', lo: '#38342f' },
    indigo: { wall: '#323b6b', whi: '#3d4782', wlo: '#283058', base: '#1f2547', rug: '#262b49', rb: '#343b68', ri: '#2c3258' },
    teal: { wall: '#2a524f', whi: '#34635f', wlo: '#224340', base: '#1a3432', rug: '#1e2928', rb: '#2c3d3c', ri: '#243231' },
    plum: { wall: '#50304a', whi: '#613b5a', wlo: '#412640', base: '#321d31', rug: '#33202f', rb: '#4a2e44', ri: '#3c2637' }
  };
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

  // ---------- drawing surface ----------
  function G(ctx) {
    const g = {
      ox: 0, oy: 0,
      agents: [],
      zones: [],
      hover: null,
      hoverZone: null,
      selectedZone: null,
      r(x, y, w, h, c) { if (w > 0 && h > 0) { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); } },
      s(x, y, rows, pal) {
        for (let j = 0; j < rows.length; j++) for (let i = 0; i < rows[j].length; i++) {
          const c = pal[rows[j][i]]; if (c) { ctx.fillStyle = c; ctx.fillRect(x + i, y + j, 1, 1); }
        }
      },
      at(x, y, fn) { ctx.save(); ctx.translate(x, y); g.ox += x; g.oy += y; fn(); g.ox -= x; g.oy -= y; ctx.restore(); },
      hd(x1, x2, y, c) { for (let x = x1; x < x2; x += 6) g.r(x, y, Math.min(3, x2 - x), 1, c); },
      vd(x, y1, y2, c) { for (let y = y1; y < y2; y += 6) g.r(x, y, 1, Math.min(3, y2 - y), c); },
      ar(x, y, c) { g.r(x - 5, y, 6, 1, c); for (let i = 1; i <= 3; i++) { g.r(x - i, y - i, 1, 1, c); g.r(x - i, y + i, 1, 1, c); } },
      ad(x, y, c) { g.r(x, y - 5, 1, 6, c); for (let i = 1; i <= 3; i++) { g.r(x - i, y - i, 1, 1, c); g.r(x + i, y - i, 1, 1, c); } },
      pad(x, y, w, h, c, b) {
        g.r(x + 1, y, w - 2, h, c); g.r(x, y + 1, w, h - 2, c);
        if (b) { g.r(x + 1, y, w - 2, 1, b); g.r(x + 1, y + h - 1, w - 2, 1, b); g.r(x, y + 1, 1, h - 2, b); g.r(x + w - 1, y + 1, 1, h - 2, b); }
      },
      box(x, y, w, h, c) { g.r(x, y, w, 1, c); g.r(x, y + h - 1, w, 1, c); g.r(x, y, 1, h, c); g.r(x + w - 1, y, 1, h, c); },
      dashbox(x, y, w, h, c) {
        for (let i = 0; i < w; i += 4) { g.r(x + i, y, Math.min(2, w - i), 1, c); g.r(x + i, y + h - 1, Math.min(2, w - i), 1, c); }
        for (let i = 0; i < h; i += 4) { g.r(x, y + i, 1, Math.min(2, h - i), c); g.r(x + w - 1, y + i, 1, Math.min(2, h - i), c); }
      },
      disc(cx, cy, rad, c) {
        for (let dy = -rad; dy <= rad; dy++) { const w = Math.floor(Math.sqrt(rad * rad - dy * dy) + 0.5); g.r(cx - w, cy + dy, 2 * w + 1, 1, c); }
      },
      glow(cx, cy, rx, ry, rgb, a) {
        ctx.fillStyle = 'rgba(' + rgb + ',' + a + ')';
        for (let y = cy - ry; y <= cy + ry; y++) for (let x = cx - rx; x <= cx + rx; x++) {
          const d = ((x - cx) / rx) * ((x - cx) / rx) + ((y - cy) / ry) * ((y - cy) / ry);
          if (d <= 0.22) ctx.fillRect(x, y, 1, 1);
          if (d <= 0.55) ctx.fillRect(x, y, 1, 1);
          if (d <= 1) ctx.fillRect(x, y, 1, 1);
        }
      }
    };
    return g;
  }

  const DIG = {
    0: ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
    1: ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
    2: ['.###.', '#...#', '....#', '..##.', '.#...', '#....', '#####'],
    3: ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
    4: ['#...#', '#...#', '#...#', '#####', '....#', '....#', '....#'],
    5: ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
    6: ['.###.', '#....', '####.', '#...#', '#...#', '#...#', '.###.'],
    7: ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
    8: ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
    9: ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.']
  };
  function badge(g, x, y, n) {
    if (!n || n <= 0) return;
    const d = Math.min(9, n);
    g.r(x, y, 11, 11, AMBER); g.r(x, y, 11, 1, '#ffd67a'); g.r(x, y, 1, 11, '#ffd67a');
    g.r(x, y + 10, 11, 1, '#c58c17'); g.r(x + 10, y, 1, 11, '#c58c17');
    g.s(x + 3, y + 2, DIG[d], { '#': '#2b1c03' });
  }
  function brackets(g, x, y, w, h, c = '#ffffff') {
    g.r(x, y, 4, 1, c); g.r(x, y, 1, 4, c); g.r(x + w - 4, y, 4, 1, c); g.r(x + w - 1, y, 1, 4, c);
    g.r(x, y + h - 1, 4, 1, c); g.r(x, y + h - 4, 1, 4, c); g.r(x + w - 4, y + h - 1, 4, 1, c); g.r(x + w - 1, y + h - 4, 1, 4, c);
  }

  // ---------- the bot: Rover ----------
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
    g.r(x - sw / 2, by, sw, 1, 'rgba(0,0,0,.42)');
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
    if (L) limb(g, b.x - 10, b.ay, cx + L[0], by + L[1], b.P, false, b.sl); else nub(g, b.x - 11, b.ay, b.P, true, b.sl);
    if (R) limb(g, b.x + 8, b.ay, cx + R[0], by + R[1], b.P, true, b.sl); else nub(g, b.x + 9, b.ay, b.P, false, b.sl);
  }

  // ---------- tools ----------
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
  function tripod(g, x, fy, h) {
    if (h <= 0) return;
    const c = '#7a7f8a', d = '#565b66', legs = Math.min(4, h - 1);
    g.r(x, fy - h + 1, 1, Math.max(0, h - legs - 1), c);
    g.r(x - 2, fy - h, 5, 1, d);
    for (let i = 0; i < legs; i++) { const yy = fy - legs + i; g.r(x - 1 - i, yy, 1, 1, c); g.r(x + 1 + i, yy, 1, 1, c); g.r(x, yy, 1, 1, d); }
  }
  function camera(g, x, y, c) {
    const t = c.tilt || 0;
    trail(g, x, y, c.tr, 9, 6);
    g.r(x - 4, y - 6, 9, 6, '#5a6070'); g.r(x - 4, y - 6, 9, 1, '#828a9a'); g.r(x - 4, y - 1, 9, 1, '#3d424d');
    g.r(x - 7, y - 5 + t, 3, 4, '#33373f'); g.r(x - 8, y - 4 + t, 1, 2, '#9fd0f5');
    g.r(x + 5, y - 5, 2, 3, '#828a9a'); g.r(x - 1, y - 4, 3, 2, '#474d5a');
    g.r(x + 1, y - 7, 2, 1, c.rec ? '#ff3b30' : '#5a2a27');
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

  // ---------- scripts ----------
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
    const outro = S(
      [2, X(T, { h1: [-16, -17], lp: { x: rx, y: ry, a: 3 } })],
      [1, X(T, { h1: [-17, -20], lp: { x: rx, y: ry, a: 2 } })],
      [1, X(T, { h1: [-13, -17], lp: { x: rx, y: ry, a: 1 } })],
      [2, X(T, { h1: [-13, -13], lp: shut })],
      [1, X(T, { bob: 0, h1: [-12, -14], lp: { x: -14, y: -11, a: 0 } })],
      [1, { dy: -1, lookY: -1, h1: [-11, -18], lp: { x: -9, y: -18, a: 0, tr: [[-4, 3], [-7, 7]] } }],
      [1, { dy: -2, lookY: -1, h1: [5, -24], h2: [-8, -24], lp: { x: 0, y: -22, a: 0 } }],
      [2, { dy: 1, lookX: 1, h1: [11, -10], lp: { x: 11, y: -5, a: 0, back: 1 } }],
      [1, { dy: 1, lookX: 1 }], [5, I2]);
    return { intro, loop, outro };
  }

  function capScript() {
    const tx = -22, th = 11, T = { turn: 1, lookX: -1, dy: -3, bob: 1 }, tp = { x: tx, h: th };
    function film(e) { return X(X(T, { tp, cam: { x: tx, y: -th, rec: 1 }, h1: [-15, -15] }), e || {}); }
    const intro = S(OPEN,
      [1, { dy: 2, lookX: -1, h1: [-17, -7], tp: { x: tx, h: 3 } }],
      [1, { dy: 0, lookX: -1, h1: [-17, -12], tp: { x: tx, h: 8 } }],
      [1, { dy: -1, lookX: -1, tp: { x: tx, h: 13 } }],
      [2, { dy: -1, lookX: -1, tp }],
      [2, { dy: 1, lookX: 1, h1: [11, -10], tp, cam: { x: 12, y: -4, back: 1 } }],
      [1, { dy: -1, lookY: -1, h1: [5, -21], h2: [-8, -21], tp, cam: { x: 0, y: -18 } }],
      [2, { dy: -3, lookY: -1, eye: 5, h1: [5, -23], h2: [-8, -23], tp, cam: { x: 0, y: -20 } }],
      [1, { dy: -3, turn: 1, lookX: -1, lookY: -1, h1: [-12, -21], tp, cam: { x: -11, y: -19, tr: [[4, -1], [8, -1]] } }],
      [1, X(T, { bob: 0, h1: [-15, -17], tp, cam: { x: tx, y: -th - 3 } })],
      [1, X(T, { bob: 0, tp: { x: tx, h: th - 1 }, cam: { x: tx, y: -th + 1 }, fx: { t: 'puff', x: tx, y: -th - 2 } })],
      [2, X(T, { tp, cam: { x: tx, y: -th } })],
      [1, X(T, { tp, cam: { x: tx, y: -th }, h1: [-15, -15] })],
      [2, film({ eye: 5 })],
      hop(film()));
    const loop = [];
    for (let i = 0; i < 60; i++) {
      const ph = i % 30, tilt = ph < 6 ? 0 : ph < 14 ? -1 : ph < 20 ? 0 : 1, rec = (i % 15) < 8;
      const p = film({ lookY: tilt < 0 ? -1 : 0, cam: { x: tx, y: -th, rec, tilt }, h1: [-15, -15 - tilt] });
      if (i % 40 === 25 || i % 40 === 26) p.eye = 1;
      loop.push(p);
    }
    const outro = S(
      [2, X(T, { tp, cam: { x: tx, y: -th }, h1: [-15, -15] })],
      [1, X(T, { bob: 0, h1: [-15, -17], tp, cam: { x: tx, y: -th - 3 } })],
      [1, { dy: -3, lookY: -1, h1: [-12, -21], tp, cam: { x: -11, y: -19, tr: [[-4, 2], [-7, 5]] } }],
      [2, { dy: 1, lookX: 1, h1: [11, -10], tp, cam: { x: 12, y: -4, back: 1 } }],
      [1, { dy: 0, lookX: -1, h1: [-17, -12], tp: { x: tx, h: 7 } }],
      [1, { dy: 2, lookX: -1, h1: [-17, -7], tp: { x: tx, h: 3 } }], [1, { lookX: -1 }], [5, I2]);
    return { intro, loop, outro };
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
    const outro = S(
      [2, X(T, { ct: ct(8, 10, 1) })], [1, X(T, { ct: ct(8, 10) })], [1, X(T, { ct: ct(8, 12) })], [1, X(T, { ct: ct(8, 6) })],
      [1, X(T, { ct: ct(8, 2) })], [1, { dy: -1, lookX: -1, h1: [-14, -13], ct: ct(9) }],
      [1, { dy: 0, lookX: -1, h1: [-14, -10], ct: ct(5) }], [1, { dy: 2, lookX: -1, h1: [-14, -6], ct: ct(2) }], [1, { lookX: -1 }], [5, I2]);
    return { intro, loop, outro };
  }

  function sleepScript() {
    const Z = { tone: 1, eye: 0, dy: 3, zz: 1 };
    const intro = S(
      [8, I2], [4, { bob: 2, eye: 3 }], [4, { bob: 1, eye: 2 }], [3, { bob: 1, eye: 3 }], [5, { eye: 2, lookY: 1, dy: 1 }], [2, { eye: 5, dy: -1 }], [3, {}],
      [3, { eye: 2, dy: 1 }], [3, { eye: 1, dy: 2, tone: 0.2 }],
      [1, { eye: 0, dy: 3, tone: 0.4, fx: { t: 'puff', x: 0, y: 0, w: 11 } }], [3, { eye: 0, dy: 3, tone: 0.6 }], [3, { eye: 0, dy: 3, tone: 0.8 }]);
    const loop = S([22, Z], [3, X(Z, { led: '#7d7972' })], [8, X(Z, { led: '#a39e96' })], [3, X(Z, { led: '#7d7972' })]);
    const bang = { t: '!' };
    const outro = S(
      [1, { tone: 0.4, eye: 5, dy: 3, fx: bang }], [1, { eye: 5, dy: 0, fx: bang }], [2, { eye: 5, dy: -3, fx: bang }],
      [1, { eye: 5, dy: -1, fx: bang }], [1, { dy: 1 }], [1, { dx: -1 }], [1, { dx: 1 }], [1, { dx: -1 }], [1, { dx: 1 }],
      [3, { lookX: -1 }], [3, { lookX: 1 }], [6, I2]);
    return { intro, loop, outro };
  }
  const SCRIPTS = { milo: miloScript(), cap: capScript(), edit: editScript(), sleep: sleepScript() };

  function makeActor(kind, cx, by, id, ph = 0, look = STD) {
    return { kind, nextKind: null, script: SCRIPTS[kind], cx, by, id, mode: kind === 'sleep' ? 'loop' : 'intro', i: 0, ph, look };
  }
  function setActorKind(A, newKind) {
    if (A.kind === newKind && !A.nextKind) return;
    if (A.nextKind === newKind) return;
    A.nextKind = newKind;
    if (A.mode === 'loop') {
      A.mode = 'outro';
      A.i = 0;
    }
  }
  function stepActor(A) {
    A.i++;
    if (A.i < A.script[A.mode].length) return;
    A.i = 0;
    if (A.mode === 'outro') {
      if (A.nextKind) {
        A.kind = A.nextKind;
        A.script = SCRIPTS[A.kind];
        A.nextKind = null;
      }
      A.mode = 'intro';
    } else if (A.mode === 'intro') {
      A.mode = 'loop';
    } else {
      if (A.nextKind) {
        A.mode = 'outro';
      }
    }
  }
  function poseOf(A) { const arr = A.script[A.mode]; return arr[A.i % arr.length] || {}; }

  // ---------- furniture and rooms ----------
  function wall(g, x, y, w, h, m) {
    g.r(x, y, w, h, m.wall); g.r(x, y, w, 1, m.whi); g.r(x, y + h - 2, w, 2, m.base); g.r(x, y, 2, h, m.wlo); g.r(x + w - 2, y, 2, h, m.wlo);
    g.r(x + 2, y + h - 9, w - 4, 1, m.wlo);
    for (let i = x + 14; i < x + w - 6; i += 16) g.r(i, y + h - 8, 1, 6, m.wlo);
  }
  function floor(g, x, y, w, h) {
    g.r(x, y, w, h, '#25211e'); g.r(x, y, w, 1, '#1c1917');
    let row = 0;
    for (let yy = y + 8; yy < y + h; yy += 8, row++) {
      g.r(x, yy, w, 1, '#2c2723');
      for (let xx = x + (row % 2 ? 10 : 23); xx < x + w - 2; xx += 26) g.r(xx, yy - 7, 1, 7, '#2c2723');
    }
  }
  function rug(g, x, y, w, h, m) {
    g.pad(x, y, w, h, m.rug, m.rb);
    g.box(x + 3, y + 3, w - 6, h - 6, m.ri);
    for (let yy = y + 2; yy < y + h - 1; yy += 2) { g.r(x - 1, yy, 1, 1, m.rb); g.r(x + w, yy, 1, 1, m.rb); }
  }
  function desk(g, x, y, w) {
    const W = MAT.wood;
    g.r(x + 2, y + 14, w - 4, 1, 'rgba(0,0,0,.32)');
    g.r(x, y, w, 8, W.b); g.r(x, y, w, 1, W.hi); g.r(x, y + 8, w, 4, W.lo); g.r(x, y + 11, w, 1, W.d);
    g.r(x + 1, y + 12, 2, 2, W.d); g.r(x + w - 3, y + 12, 2, 2, W.d);
    g.r(x + 5, y + 3, 9, 1, '#946240'); g.r(x + 18, y + 6, 12, 1, '#946240');
  }
  function mug(g, x, y) {
    g.r(x, y, 3, 3, '#ef6f51'); g.r(x, y, 3, 1, '#ff9a80'); g.r(x + 3, y + 1, 1, 1, '#ef6f51');
    g.r(x + 1, y - 2, 1, 1, '#6a6f8a'); g.r(x + 2, y - 4, 1, 1, '#565b78');
  }
  function strat(g, x, y) {
    const fr = '#6c7396';
    g.r(x, y, 44, 20, fr); g.r(x, y, 44, 1, mix(fr, '#ffffff', 0.22)); g.r(x, y + 19, 44, 1, mix(fr, '#000000', 0.3));
    g.r(x + 2, y + 2, 40, 16, '#1b2035'); g.r(x + 2, y + 2, 40, 1, '#141830');
    const hs = [3, 4, 6, 8, 11];
    for (let i = 0; i < 5; i++) { g.r(x + 5 + i * 4, y + 16 - hs[i], 2, hs[i], '#46c9a0'); g.r(x + 5 + i * 4, y + 16 - hs[i], 2, 1, '#8fe6cb'); }
    for (let i = x + 4; i < x + 24; i += 4) g.r(i, y + 4, 2, 1, '#56608f');
    g.r(x + 4, y + 16, 21, 1, '#2e3760'); g.r(x + 26, y + 3, 1, 14, '#2a3152');
    const nx = [29, 33, 37], ny = [14, 10, 6];
    for (let i = 0; i < 2; i++) { g.r(x + nx[i] + 2, y + ny[i] - 1, 1, 1, '#56608f'); g.r(x + nx[i] + 3, y + ny[i] - 2, 1, 1, '#56608f'); }
    for (let i = 0; i < 3; i++) g.r(x + nx[i], y + ny[i], 2, 2, '#9fb0ff');
    g.r(x + 39, y + 3, 1, 4, '#cfd4dc'); g.r(x + 40, y + 3, 2, 2, '#ef6f51');
    g.r(x + 3, y + 7, 3, 3, '#e98bb0'); g.r(x + 21, y + 9, 3, 3, '#8fd3ff');
  }
  function shelf(g, x, y) {
    const W = MAT.wood, c = ['#b0604c', '#3f8f78', '#b3a060', '#5f79ad', '#8a6bb0', '#c98a4b', '#6f9a5a'];
    g.r(x, y, 24, 24, W.lo); g.r(x, y, 24, 1, W.b); g.r(x, y + 23, 24, 1, W.d);
    g.r(x + 2, y + 2, 20, 9, '#2e1d10'); g.r(x + 2, y + 13, 20, 9, '#2e1d10');
    const r1 = [[2, 7, 0], [2, 6, 1], [3, 8, 2], [2, 7, 3], [2, 5, 4], [3, 8, 5], [2, 6, 0], [2, 7, 6], [2, 7, 3]];
    let sx = x + 2;
    for (let i = 0; i < r1.length; i++) { g.r(sx, y + 11 - r1[i][1], r1[i][0], r1[i][1], c[r1[i][2]]); g.r(sx, y + 11 - r1[i][1], r1[i][0], 1, mix(c[r1[i][2]], '#ffffff', 0.3)); sx += r1[i][0]; }
    const r2 = [[2, 7, 2], [2, 8, 4], [3, 6, 1], [2, 7, 5]]; sx = x + 2;
    for (let i = 0; i < r2.length; i++) { g.r(sx, y + 22 - r2[i][1], r2[i][0], r2[i][1], c[r2[i][2]]); g.r(sx, y + 22 - r2[i][1], r2[i][0], 1, mix(c[r2[i][2]], '#ffffff', 0.3)); sx += r2[i][0]; }
    for (let i = 0; i < 6; i++) g.r(x + 12 + Math.floor(i / 2), y + 16 + i, 2, 1, c[3]);
    g.r(x + 16, y + 18, 6, 4, '#8f95a0'); g.r(x + 16, y + 18, 6, 1, '#b3b8c1');
    g.disc(x + 9, y - 5, 3, '#3f77c9'); g.r(x + 8, y - 7, 2, 2, '#58b87a'); g.r(x + 10, y - 4, 2, 1, '#58b87a'); g.r(x + 8, y - 1, 3, 1, '#b9975a'); g.r(x + 13, y - 7, 1, 5, '#b9975a');
  }
  function nightWindow(g, x, y) {
    g.r(x, y, 24, 16, '#7c84a8'); g.r(x, y, 24, 1, '#a0a8c8'); g.r(x + 2, y + 2, 20, 12, '#0f1530');
    g.r(x + 5, y + 4, 1, 1, '#ffffff'); g.r(x + 16, y + 5, 1, 1, '#cfd8ff'); g.r(x + 9, y + 10, 1, 1, '#cfd8ff'); g.r(x + 19, y + 11, 1, 1, '#ffffff');
    g.r(x + 13, y + 3, 2, 3, '#f1ead0'); g.r(x + 14, y + 4, 1, 1, '#0f1530');
    g.r(x + 11, y + 2, 1, 12, '#7c84a8'); g.r(x + 2, y + 8, 20, 1, '#7c84a8');
    g.r(x - 1, y + 16, 26, 1, '#a0a8c8');
    const b = '#b9975a', d = '#8a6f3e';
    for (let i = 0; i < 8; i++) g.r(x + 9 + i, y + 27 - i, 2, 1, i < 5 ? b : d);
    g.r(x + 12, y + 26, 1, 8, d); g.r(x + 11, y + 31, 1, 3, d); g.r(x + 13, y + 31, 1, 3, d); g.r(x + 10, y + 33, 1, 1, d); g.r(x + 14, y + 33, 1, 1, d);
  }
  function lamp(g, x, y) {
    g.glow(x + 4, y + 8, 18, 9, '255,222,160', 0.035);
    g.r(x, y + 4, 5, 1, '#38342f'); g.r(x + 2, y - 4, 1, 8, '#565b66');
    g.r(x, y - 7, 6, 1, '#58b094'); g.r(x - 1, y - 6, 8, 2, '#3f8f78'); g.r(x + 1, y - 4, 4, 1, '#ffe9b8');
  }
  function hqSet(g) {
    const I = MAT.indigo;
    wall(g, 0, 0, 118, 28, I); floor(g, 0, 28, 118, 48); rug(g, 10, 44, 100, 30, I);
    nightWindow(g, 56, 5); strat(g, 6, 5); shelf(g, 88, 7); lamp(g, 30, 50); desk(g, 20, 50, 42); mug(g, 24, 52);
  }
  function note(g, x, y, w, h, c, kind) {
    g.r(x + 1, y + 1, w, h, 'rgba(0,0,0,.28)');
    g.r(x, y, w, h, c); g.r(x, y, w, 1, mix(c, '#ffffff', 0.35)); g.r(x + w - 2, y + h - 2, 2, 2, mix(c, '#000000', 0.18));
    const ink = mix(c, '#3a2a05', 0.55);
    if (kind === 2) { g.r(x + 2, y + 3, w - 4, 5, '#3b3320'); g.r(x + 3, y + 4, w - 6, 3, '#6aaef0'); g.r(x + 4, y + 4, 1, 3, '#fff'); g.r(x + 5, y + 5, 1, 1, '#fff'); g.r(x + 2, y + 9, w - 5, 1, ink); }
    else { g.r(x + 2, y + 3, w - 4, 1, ink); g.r(x + 2, y + 5, w - 5, 1, ink); g.r(x + 2, y + 7, w - 6, 1, ink); }
    g.r(x + (w >> 1) - 1, y - 1, 2, 2, '#e5533d'); g.r(x + (w >> 1) - 1, y - 1, 1, 1, '#ff8a75');
  }
  function pinboard(g, n, hasWaiting) {
    const W = MAT.wood;
    g.r(6, 34, 2, 9, W.lo); g.r(40, 34, 2, 9, W.lo); g.r(3, 43, 8, 1, W.lo); g.r(37, 43, 8, 1, W.lo);
    g.r(8, 39, 32, 1, W.d);
    g.r(1, 0, 46, 34, W.b); g.r(1, 0, 46, 1, W.hi); g.r(1, 0, 1, 34, W.hi); g.r(1, 33, 46, 1, W.lo); g.r(46, 0, 1, 34, W.lo);
    g.r(3, 2, 42, 30, '#b98a57'); g.r(3, 2, 42, 1, '#a07444');
    for (let i = 0; i < 24; i++) g.r(4 + (i * 17 + 5) % 40, 4 + (i * 11 + 3) % 27, 1, 1, i % 3 ? '#a87a49' : '#caa06c');
    for (let i = 0; i < 13; i += 2) g.r(12 + i, 6 + Math.round(i * 9 / 13), 1, 1, '#b5483a');
    if (n > 2) for (let i = 0; i < 13; i += 2) g.r(25 + i, 15 - Math.round(i * 10 / 13), 1, 1, '#b5483a');
    if (n >= 1) note(g, 6, 6, 11, 11, '#f6d77a', 0);
    if (n >= 2) note(g, 19, 15, 11, 11, hasWaiting ? AMBER : '#e6d39c', 1);
    if (n >= 3) note(g, 32, 5, 11, 12, '#f1c95f', 2);
    g.r(5, 34, 38, 2, W.b); g.r(5, 34, 38, 1, W.hi); g.r(11, 33, 7, 1, '#e8c14a'); g.r(18, 33, 1, 1, '#d9a06a'); g.r(10, 33, 1, 1, '#e98bb0');
  }
  function clip(g, x, y, w, h, v) {
    const sky = v ? '#62b5cf' : '#4f97e0', sky2 = v ? '#8fd0e0' : '#7db6ef', ground = v ? '#d7ecdf' : '#e8eef5', who = v ? '#3f6ee8' : '#e5533d';
    const gh = Math.round(h * 0.36), sy = h - gh;
    g.r(x, y, w, sy, sky); g.r(x, y + sy - 3, w, 3, sky2); g.r(x, y + sy, w, gh, ground);
    g.r(x, y + sy, w, 1, '#ffffff');
    const px = v ? x + w - 5 : x + 1, py = y + sy - 6;
    g.r(px + 1, py, 1, 1, '#2f6b4f'); g.r(px, py + 1, 3, 2, '#2f6b4f'); g.r(px - 1, py + 3, 5, 2, '#2f6b4f'); g.r(px + 1, py + 5, 1, 1, '#5a3f2a');
    const wx = x + (v ? 3 : w - 7);
    g.r(wx, y + sy - 3, 4, 5, who); g.r(wx + 1, y + sy - 5, 2, 2, '#f4d7b8');
    const cx = x + (w >> 1) - 2, cy = y + 4;
    g.r(cx, cy, 1, 7, '#fff'); g.r(cx + 1, cy + 1, 1, 5, '#fff'); g.r(cx + 2, cy + 2, 1, 3, '#fff'); g.r(cx + 3, cy + 3, 1, 1, '#fff');
    g.r(x + 1, y + h - 2, w - 2, 1, 'rgba(0,0,0,.35)'); g.r(x + 1, y + h - 2, Math.round((w - 2) * (v ? 0.4 : 0.7)), 1, '#ffffff');
  }
  function armchair(g, x, y) {
    g.r(x - 2, y + 13, 22, 1, 'rgba(0,0,0,.3)');
    g.r(x, y, 18, 11, '#8a4a5f'); g.r(x, y, 18, 2, '#a85f79'); g.r(x + 1, y, 16, 1, '#bf7790'); g.r(x, y + 9, 18, 2, '#6e3a4c');
    g.r(x - 3, y + 4, 3, 9, '#7a4154'); g.r(x - 3, y + 4, 3, 1, '#a85f79'); g.r(x + 18, y + 4, 3, 9, '#7a4154'); g.r(x + 18, y + 4, 3, 1, '#a85f79');
  }
  function reviewSet(g, cutCount) {
    const M = MAT.metal, P = MAT.plum, W = MAT.wood;
    wall(g, 0, 0, 62, 34, P); floor(g, 0, 34, 62, 42);
    g.r(5, 3, 52, 28, M.b); g.r(5, 3, 52, 1, M.hi); g.r(5, 30, 52, 1, M.lo); g.r(7, 5, 48, 24, '#121419');
    if (cutCount >= 1) clip(g, 13, 7, 13, 20, 0);
    if (cutCount >= 2) clip(g, 36, 7, 13, 20, 1);
    g.glow(31, 42, 27, 7, '120,190,255', 0.032);
    rug(g, 7, 46, 48, 26, P); armchair(g, 22, 54);
    g.r(45, 68, 8, 1, 'rgba(0,0,0,.3)'); g.r(48, 62, 2, 6, W.lo); g.r(46, 67, 6, 1, W.d);
    g.r(45, 60, 8, 2, W.b); g.r(45, 60, 8, 1, W.hi);
    g.r(47, 55, 4, 5, '#d9483b'); g.r(48, 55, 1, 5, '#f3efe6'); g.r(50, 55, 1, 5, '#f3efe6');
    g.r(46, 53, 6, 2, '#f1d98a'); g.r(47, 52, 3, 1, '#fff1bd'); g.r(50, 53, 1, 1, '#fff1bd');
  }
  const SNOW = ['.www.', '.www.', '..c..', 'wwwww', 'wwwww', '.www.'];
  function pine(g, x, y) { g.r(x + 2, y, 1, 1, '#e4ebf2'); g.r(x + 1, y + 1, 3, 2, '#2f6b4f'); g.r(x, y + 3, 5, 2, '#285c44'); g.r(x + 2, y + 5, 1, 2, '#5a3f2a'); }
  function viewport(g, x, y, rec) {
    const M = MAT.metal;
    g.r(x, y, 58, 16, M.b); g.r(x, y, 58, 1, M.hi); g.r(x, y + 15, 58, 1, M.lo);
    g.r(x + 1, y + 1, 56, 4, '#3f76b3'); g.r(x + 1, y + 5, 56, 4, '#5a93c9'); g.r(x + 1, y + 9, 56, 6, '#c5cfdb'); g.r(x + 1, y + 9, 56, 1, '#e4ebf2');
    pine(g, x + 6, y + 4); pine(g, x + 13, y + 6); pine(g, x + 47, y + 5);
    g.s(x + 32, y + 6, SNOW, { w: '#ffffff', c: '#ef6f51' });
    g.r(x + 24, y + 10, 3, 4, '#e5533d'); g.r(x + 25, y + 8, 2, 2, '#f4d7b8');
    if (rec) {
      const c = '#ffffff';
      g.r(x + 3, y + 3, 3, 1, c); g.r(x + 3, y + 3, 1, 3, c); g.r(x + 52, y + 3, 3, 1, c); g.r(x + 54, y + 3, 1, 3, c);
      g.r(x + 3, y + 12, 3, 1, c); g.r(x + 3, y + 10, 1, 3, c); g.r(x + 52, y + 12, 3, 1, c); g.r(x + 54, y + 10, 1, 3, c);
      g.r(x + 49, y + 3, 2, 2, '#ff3b30');
    }
  }
  function onAir(g, x, y, on) {
    if (on) g.glow(x + 9, y + 12, 13, 4, '255,80,60', 0.04);
    g.r(x, y, 18, 8, MAT.metal.lo); g.r(x + 1, y + 1, 16, 6, on ? '#c2362e' : '#4a2623');
    const c = on ? '#ffd9d2' : '#6e3d39';
    g.r(x + 3, y + 3, 2, 2, c); g.r(x + 6, y + 3, 2, 2, c); g.r(x + 10, y + 3, 1, 2, c); g.r(x + 12, y + 3, 1, 2, c); g.r(x + 14, y + 3, 2, 2, c);
  }
  function filmStrip(g, x, y) {
    g.r(x, y, 50, 14, '#16181d');
    for (let i = 1; i < 50; i += 4) { g.r(x + i, y + 1, 2, 1, '#343842'); g.r(x + i, y + 12, 2, 1, '#343842'); }
    g.r(x + 2, y + 3, 14, 8, '#4f97e0'); g.r(x + 2, y + 8, 14, 3, '#e8eef5'); g.r(x + 9, y + 6, 3, 4, '#e5533d');
    g.r(x + 18, y + 3, 14, 8, '#62b5cf'); g.r(x + 18, y + 8, 14, 3, '#d7ecdf'); g.r(x + 21, y + 6, 3, 4, '#3f6ee8');
    g.dashbox(x + 34, y + 3, 14, 8, '#565b66');
  }
  function softbox(g) {
    g.glow(46, 61, 34, 8, '255,236,190', 0.03);
    g.r(10, 34, 1, 30, '#565b66'); g.r(7, 64, 7, 1, '#565b66'); g.r(9, 63, 3, 1, '#565b66');
    g.r(4, 26, 11, 12, '#2c3038'); g.r(4, 26, 11, 1, '#474c57'); g.r(13, 27, 2, 10, '#fff2cf'); g.r(12, 27, 1, 10, '#e9d9ab');
  }
  function crates(g, x, y) {
    g.r(x, y + 6, 13, 8, '#6b5a45'); g.r(x, y + 6, 13, 1, '#84705a'); g.r(x, y + 13, 13, 1, '#4f4233'); g.r(x + 4, y + 9, 5, 1, '#3d3327');
    g.r(x + 2, y, 9, 6, '#565b66'); g.r(x + 2, y, 9, 1, '#727886'); g.r(x + 5, y + 2, 3, 1, '#2c3038');
    g.r(x + 1, y + 14, 12, 1, 'rgba(0,0,0,.3)');
  }
  function cushion(g, cx, by) {
    g.pad(cx - 16, by - 3, 32, 6, '#46536e'); g.r(cx - 15, by - 3, 30, 1, '#6177a0'); g.r(cx - 15, by + 2, 30, 1, '#35405a');
  }
  function blanket(g, cx, by) {
    g.r(cx - 12, by - 4, 24, 4, '#4a5a78'); g.r(cx - 12, by - 4, 24, 1, '#7189b8'); g.r(cx - 14, by - 1, 28, 2, '#4a5a78');
    g.r(cx - 12, by - 2, 24, 1, '#5d7098');
  }
  function studioSet(g, rec, beds) {
    const T = MAT.teal;
    wall(g, 0, 0, 238, 22, T); floor(g, 0, 22, 238, 50);
    viewport(g, 14, 3, rec); onAir(g, 78, 7, rec); filmStrip(g, 112, 4);
    rug(g, 174, 40, 60, 30, MAT.plum);
    softbox(g); crates(g, 154, 46);
    beds.forEach((x) => cushion(g, x, 60));
  }

  // ---------- dynamic board state ----------
  const state = {
    miloKind: 'milo',
    miloLabel: 'Milo / Watching & listening',
    miloDot: ST.research,
    ideasCount: 2,
    ideasTotal: 3,
    reviewCount: 2,
    totalCuts: 2,
    selectedTarget: null,
    workers: [
      { id: 'w1', kind: 'sleep', label: 'W1 / Sleeping', dot: ST.sleep, job: '' },
      { id: 'w2', kind: 'sleep', label: 'W2 / Sleeping', dot: ST.sleep, job: '' },
      { id: 'w3', kind: 'sleep', label: 'W3 / Sleeping', dot: ST.sleep, job: '' }
    ]
  };

  const milo = makeActor('milo', 97, 83, 'milo', 0, SUIT);
  const workerActors = [
    makeActor('sleep', 84, 178, 'w1', 9, STD),
    makeActor('sleep', 156, 178, 'w2', 21, STD),
    makeActor('sleep', 224, 178, 'w3', 0, STD)
  ];
  const allActors = [milo, ...workerActors];

  const ZONES = [
    { id: 'hq', x: 24, y: 16, w: 122, h: 80 },
    { id: 'ideas', x: 228, y: 20, w: 56, h: 50 },
    { id: 'studio', x: 18, y: 118, w: 242, h: 76 },
    { id: 'review', x: 276, y: 112, w: 66, h: 82 }
  ];

  // Build DOM
  mountEl.textContent = '';
  const cv = document.createElement('canvas');
  cv.width = BW;
  cv.height = BH;
  cv.setAttribute('role', 'img');
  cv.setAttribute('aria-label', 'GrowthBot pixel-art office board with HQ, Ideas Board, Production Studio, and Review Bay');
  mountEl.appendChild(cv);

  const labelLayer = document.createElement('div');
  labelLayer.className = 'label-layer';
  mountEl.appendChild(labelLayer);

  function renderLabels() {
    labelLayer.textContent = '';
    const wPos = [80, 154, 224];
    const items = [
      { k: 'zone', x: 26, y: 15.5, t: 'Milo’s HQ' },
      { k: 'chip', x: 85, y: 96, t: state.miloLabel, dot: state.miloDot },
      { k: 'zone', x: 231, y: 21.5, t: 'Ideas board' },
      { k: 'zone', x: 20, y: 117.5, t: 'Production studio' },
      ...state.workers.map((w, idx) => ({
        k: 'chip',
        x: w.kind === 'sleep' ? wPos[idx] : wPos[idx] - 6,
        y: 184,
        t: w.label,
        dot: w.dot,
        job: w.job
      })),
      { k: 'zone', x: 278, y: 113.5, t: 'Review bay' }
    ];

    for (const l of items) {
      const d = document.createElement('div');
      d.className = 'lab' + (l.k === 'zone' ? ' zone' : '');
      d.style.left = (l.x / BW * 100) + '%';
      d.style.top = (l.y / BH * 100) + '%';
      if (l.k === 'zone') {
        d.textContent = l.t;
      } else {
        const c = document.createElement('span');
        c.className = 'chip';
        const dot = document.createElement('i');
        dot.style.background = l.dot;
        c.appendChild(dot);
        c.appendChild(document.createTextNode(l.t));
        d.appendChild(c);
        if (l.job) {
          const j = document.createElement('span');
          j.className = 'job';
          j.textContent = l.job;
          d.appendChild(j);
        }
      }
      labelLayer.appendChild(d);
    }
  }

  const ctx = cv.getContext('2d');
  const g = G(ctx);
  let k = 0;

  function drawActorOnBoard(A) {
    const p = poseOf(A), cx = A.cx, by = A.by, up = (A.look || STD).shell.length - 10;
    if (p.tp) tripod(g, cx + p.tp.x, by, p.tp.h);
    if (p.ct) cart(g, cx + p.ct.x, by, p.ct, p.tk || 0);
    if (p.lp && p.lp.back) laptop(g, cx + p.lp.x, by + p.lp.y, p.lp);
    if (p.cam && p.cam.back) camera(g, cx + p.cam.x, by + p.cam.y, p.cam);
    if (p.fx && p.fx.t === 'puff') {
      const fx = cx + p.fx.x, fy = by + p.fx.y, w = p.fx.w || 8;
      g.r(fx - w, fy - 1, 2, 1, '#9a9388'); g.r(fx + w - 1, fy - 1, 2, 1, '#9a9388');
      g.r(fx - w - 2, fy - 3, 1, 1, '#6f695f'); g.r(fx + w + 2, fy - 3, 1, 1, '#6f695f');
    }
    const body = drawBot(g, cx, by, p, k + A.ph, A.look);
    if (A.id !== 'milo' && A.kind === 'sleep' && A.mode === 'loop') {
      blanket(g, A.cx, 180);
    }
    if (p.lp && !p.lp.back) laptop(g, cx + p.lp.x, by + p.lp.y, p.lp);
    if (p.cam && !p.cam.back) camera(g, cx + p.cam.x, by + p.cam.y, p.cam);
    arms(g, body, p, cx, by);
    if (p.zz) zz(g, cx + 10, by - 17, k);
    if (p.fx && p.fx.t === '!') { g.r(cx + 12, by - 24 + (p.dy || 0), 2, 5, '#ef6f51'); g.r(cx + 12, by - 18 + (p.dy || 0), 2, 1, '#ef6f51'); }
    g.agents.push({ x: g.ox + cx - 12, y: g.oy + by - 20 - up, w: 24, h: 21 + up, A });
    if (g.hover === A || state.selectedTarget === A.id) {
      brackets(g, cx - 14, by - 23 - up, 28, 26 + up, '#ffffff');
    }
  }

  function paint() {
    g.agents = [];
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, BW, BH);

    // Flow arrows: HQ -> Ideas -> Studio -> Review
    g.hd(150, 221, 54, LINE); g.ar(225, 54, LINE);
    g.vd(255, 72, 106, LINE); g.hd(141, 256, 106, LINE); g.vd(140, 106, 112, LINE); g.ad(140, 117, LINE);
    g.hd(261, 270, 158, LINE); g.ar(274, 158, LINE);

    const anyRec = workerActors.some((w) => {
      const cp = poseOf(w);
      return Boolean(cp.cam && cp.cam.rec && !cp.cam.back && cp.tp);
    });

    const beds = [];
    const slotBedX = [64, 136, 204];
    workerActors.forEach((w, idx) => {
      if (w.kind === 'sleep') beds.push(slotBedX[idx]);
    });

    g.at(26, 18, () => hqSet(g));
    g.at(230, 24, () => pinboard(g, Math.max(1, state.ideasTotal), state.ideasCount > 0));
    g.at(20, 120, () => studioSet(g, anyRec, beds));
    g.at(278, 116, () => reviewSet(g, state.totalCuts));

    for (const a of allActors) drawActorOnBoard(a);

    // Subtle zone brackets on hover or selection (never amber, strictly light neutral)
    for (const z of ZONES) {
      if (!g.hover && (g.hoverZone === z.id || state.selectedTarget === z.id)) {
        brackets(g, z.x, z.y, z.w, z.h, 'rgba(235, 227, 213, 0.7)');
      }
    }

    badge(g, 271, 19, state.ideasCount);
    badge(g, 330, 113, state.reviewCount);
  }

  function hitTest(clientX, clientY) {
    const r = cv.getBoundingClientRect();
    const x = (clientX - r.left) / r.width * BW;
    const y = (clientY - r.top) / r.height * BH;
    for (const a of g.agents) {
      if (x >= a.x - 3 && x < a.x + a.w + 3 && y >= a.y - 4 && y < a.y + a.h + 4) {
        return { kind: 'agent', id: a.A.id, actor: a.A };
      }
    }
    for (const z of ZONES) {
      if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) {
        return { kind: 'zone', id: z.id };
      }
    }
    return null;
  }

  cv.addEventListener('mousemove', (e) => {
    const hit = hitTest(e.clientX, e.clientY);
    const nextHover = hit && hit.kind === 'agent' ? hit.actor : null;
    const nextZone = hit && hit.kind === 'zone' ? hit.id : null;
    if (nextHover !== g.hover || nextZone !== g.hoverZone) {
      g.hover = nextHover;
      g.hoverZone = nextZone;
      cv.style.cursor = hit ? 'pointer' : 'default';
      paint();
    }
  });

  cv.addEventListener('mouseleave', () => {
    if (g.hover || g.hoverZone) {
      g.hover = null;
      g.hoverZone = null;
      cv.style.cursor = 'default';
      paint();
    }
  });

  cv.addEventListener('click', (e) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.kind === 'agent') {
      const target = hit.id === 'milo' ? { station: 'hq', focus: 'milo' } : { station: 'studio', focus: hit.id };
      state.selectedTarget = hit.id;
      onSelect(target);
      paint();
    } else {
      state.selectedTarget = hit.id;
      onSelect({ station: hit.id, focus: null });
      paint();
    }
  });

  function updateState(patch = {}) {
    if (patch.miloKind) {
      state.miloKind = patch.miloKind;
      setActorKind(milo, patch.miloKind);
    }
    if (patch.miloLabel != null) state.miloLabel = patch.miloLabel;
    if (patch.miloDot != null) state.miloDot = patch.miloDot;
    if (patch.ideasCount != null) state.ideasCount = patch.ideasCount;
    if (patch.ideasTotal != null) state.ideasTotal = patch.ideasTotal;
    if (patch.reviewCount != null) state.reviewCount = patch.reviewCount;
    if (patch.totalCuts != null) state.totalCuts = patch.totalCuts;
    if (patch.selectedTarget !== undefined) state.selectedTarget = patch.selectedTarget;
    if (Array.isArray(patch.workers)) {
      patch.workers.forEach((w, idx) => {
        if (!state.workers[idx]) return;
        const kind = w.state === 'cap' ? 'cap' : w.state === 'edit' ? 'edit' : 'sleep';
        const dot = kind === 'cap' ? ST.rec : kind === 'edit' ? ST.edit : ST.sleep;
        const verb = kind === 'cap' ? 'Capturing' : kind === 'edit' ? 'Editing' : 'Sleeping';
        state.workers[idx] = {
          id: w.id,
          kind,
          label: `${w.name} / ${verb}`,
          dot,
          job: kind === 'sleep' ? '' : (w.jobTitle || '')
        };
        setActorKind(workerActors[idx], kind);
        workerActors[idx].by = kind === 'sleep' ? 178 : 180;
      });
    }
    renderLabels();
    paint();
  }

  renderLabels();
  paint();

  let rafId = null;
  if (!reduce) {
    let last = 0;
    const tickMs = 1000 / FPS;
    const loop = (ts) => {
      if (!last) last = ts;
      let due = Math.floor((ts - last) / tickMs);
      if (due > 0) {
        last += due * tickMs;
        if (due > 3) due = 1;
        for (let i = 0; i < due; i++) {
          k++;
          for (const a of allActors) stepActor(a);
        }
        paint();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  }

  return {
    updateState,
    destroy() { if (rafId) cancelAnimationFrame(rafId); }
  };
}
