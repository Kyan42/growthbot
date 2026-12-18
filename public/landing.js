(()=>{
  function hex(c) { const n = parseInt(c.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function mix(a, b, t) {
    const x = hex(a), y = hex(b);
    return 'rgb(' + Math.round(x[0] + (y[0] - x[0]) * t) + ',' + Math.round(x[1] + (y[1] - x[1]) * t) + ',' + Math.round(x[2] + (y[2] - x[2]) * t) + ')';
  }

  const BG = '#1a1816', LINE = '#4b453e', AMBER = '#f5b83d';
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
  function note(g, x, y, w, h, c, kind) {
    g.r(x + 1, y + 1, w, h, 'rgba(0,0,0,.28)');
    g.r(x, y, w, h, c); g.r(x, y, w, 1, mix(c, '#ffffff', 0.35)); g.r(x + w - 2, y + h - 2, 2, 2, mix(c, '#000000', 0.18));
    const ink = mix(c, '#3a2a05', 0.55);
    if (kind === 2) { g.r(x + 2, y + 3, w - 4, 5, '#3b3320'); g.r(x + 3, y + 4, w - 6, 3, '#6aaef0'); g.r(x + 4, y + 4, 1, 3, '#fff'); g.r(x + 5, y + 5, 1, 1, '#fff'); g.r(x + 2, y + 9, w - 5, 1, ink); }
    else { g.r(x + 2, y + 3, w - 4, 1, ink); g.r(x + 2, y + 5, w - 5, 1, ink); g.r(x + 2, y + 7, w - 6, 1, ink); }
    g.r(x + (w >> 1) - 1, y - 1, 2, 2, '#e5533d'); g.r(x + (w >> 1) - 1, y - 1, 1, 1, '#ff8a75');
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

// Studio at dusk. Reuse the app's Milo and Rover animation scripts on a new set.
const $=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s));
const state={selectedTarget:null};
let k=0,g,seed=41;
function random(n){seed=(seed*16807)%2147483647;return Math.floor(n*seed/2147483647)}
function surface(w,h,el=document.createElement('canvas')){el.width=w;el.height=h;return el}
const room=surface(290,84),city=surface(680,156),scene=$('#city'),crew=surface(290,84);
const ink='#10101b',cream='#fff5da',r=(...a)=>g.r(...a);
function plant(x,y,h=12){
 r(x-3,y-5,7,5,'#ac5754');r(x-4,y-6,9,2,'#e99161');r(x+1,y-4,3,4,'#6e3d49');
 for(let a=-2;a<=2;a++){let peak=h-random(4)-Math.abs(a);for(let i=0;i<peak;i++){
 let dx=Math.round(a*i/peak*3);r(x+dx,y-7-i,1,1,'#367569');
 if(i>peak/3)r(x+dx-1,y-7-i,3,1,i===peak-1?'#88cf8e':a%2?'#56a977':'#428677')
 }}
}
function cityscape(){
 seed=78;g=G(city.getContext('2d'));
 const stops=[[0,ink],[22,'#171829'],[49,'#31315a'],[75,'#63528a'],[96,'#bf708f'],[117,'#f49b75'],[155,'#72486a']];
 for(let i=1;i<stops.length;i++){
 const [y,c]=stops[i-1],[v,d]=stops[i];
 for(let j=y;j<v;j++)r(0,j,680,1,mix(c,d,(j-y)/(v-y)))
 }
 for(let i=0;i<195;i++){
 let x=random(680),y=3+random(73);if(y<36&&Math.abs(x-340)<76)continue;r(x,y,1,1,['#666183','#c2afd3','#596085','#454168'][random(4)])}
 for(const [x,y] of [[205,25],[119,43],[522,28],[425,14],[254,24],[563,47],[157,10]]){
 r(x-1,y,3,1,'#ae9bcc');r(x,y-1,1,3,'#ffebcb')}
 for(let j=0;j<31;j++){
 const x=random(690),y=52+random(54);for(let i=0;i<8;i++)r(x+random(40)-20,y+random(5),random(26)+4,1+random(2),'rgba(226,141,161,.14)')
 }
 const mx=482,my=38;
 g.glow(mx,my,26,26,'255,198,164',.022);
 for(let y=-9;y<=9;y++)for(let x=-9;x<=9;x++)if(x*x+y*y<=84&&(x-4)**2+(y+3)**2>=77)r(mx+x,my+y,1,1,'#ffe3b5');
 const colors=['#684e79','#423965','#282645','#18192e','#10111e'];
 for(let layer=0;layer<5;layer++){
 let x=-10;while(x<680){
 const w=8+random(12+layer*3),y=86+layer*13-random(22+layer*6);
 let c=colors[layer]; if(layer===4&&x>205&&x<460)c=ink;
 r(x,y,w,160-y,c);r(x+2,y-random(6),w-6,6,c);r(x+1,y+1,1,151-y,'#bb90b215');
 if(random(3)===0){r(x+4,y-14,1,16,c);r(x+4,y-15,1,1,'#fa8b7f')}
 let light=['#e38e84','#ffc685','#948ed6','#7262a2'][random(4)];
 for(let i=x+3;i<x+w-2;i+=4)for(let j=y+4;j<150;j+=5)if(random(5)<2)r(i,j,2,random(2)+1,random(5)?mix(c,light,0.25+random(4)/13):light);
 x+=w+random(4)}
 }
 for(let i=0;i<27;i++)r(0,129+i,680,1,'rgba(16,16,27,'+i/26+')')
}
function roomSet(){
 g=G(room.getContext('2d'));seed=2026;
 // rooftop aerial, vents and parapet
 for(let x of [16,218,251]){
 r(x,14,23,10,'#1e1b34');r(x,13,23,1,'#6a567a');r(x+2,15,19,1,'#494263');
 for(let j=0;j<4;j++)r(x+3+j*4,17,2,5,'#332f51')}
 r(48,4,1,20,'#161829');r(44,10,9,1,'#161829');r(42,7,13,1,'#161829');r(48,2,1,2,'#fb8478');
 for(let j=0;j<6;j++)r(48+j*2,14+j,2,1,'#252538');
 r(4,22,282,62,'#10101b');r(0,20,290,4,'#211e31');r(0,20,290,1,'#9e7892');r(2,21,285,1,'#473650');
 r(8,26,274,49,'#292338');
 for(const [x,w,c,light] of [[9,90,'#403967','#c4affd'],[102,86,'#214451','#97e7ee'],[191,90,'#5a3349','#ffc495']]){
 r(x,26,w,46,c);r(x,26,w,4,'#100e2359');r(x,54,w,18,'#14112073');r(x,52,w,2,'#161321');
 for(let j=0;j<6;j++){r(x,56+j*3,w,1,'#12122340');for(let i=0;i<3;i++)r(x+(j%2)*10+i*30,54+j*3,1,2,'#17162271')}
 r(x+20,26,w-40,1,light);g.glow(x+44,30,41,21,hex(light).join(','),.027)
 }
 for(let x of [7,99,188,281]){
 r(x,25,3,48,'#171528');r(x+2,26,1,46,'#524263');r(x-1,25,5,3,'#282039')}
 r(0,73,290,4,'#29243a');r(0,73,290,1,'#6b5764');r(2,77,286,2,'#191822');
 strat(g,15,30);shelf(g,68,29);plant(16,66,10);lamp(g,30,54);desk(g,26,56,41);mug(g,30,57);
 viewport(g,116,31,true);r(116,47,58,2,'#151929');plant(178,66,12);
 r(198,30,30,20,'#482837');r(199,31,28,18,'#ab7359');note(g,201,34,7,9,'#ffd777',0);note(g,210,38,7,8,'#f4aa5c',1);note(g,218,33,7,10,'#ffe88a',2);
 r(237,28,38,25,'#2b2033');clip(g,241,30,12,20,0);clip(g,258,30,12,20,1);
 plant(199,68,9);
 r(267,66,8,1,'#130e1e');r(270,53,2,13,'#ab7766');g.glow(271,53,16,15,'255,171,97',.07);
 for(let i=0;i<6;i++)r(267-Math.floor(i/2),50+i,8+2*Math.floor(i/2),1,i===5?'#ffd894':'#d88a54');
 r(267,56,8,1,cream)
}
const bots=[makeActor('milo',77,67,'milo',0,SUIT),makeActor('edit',151,68,'rover',7),makeActor('cap',240,68,'camera',21)];
bots.forEach((a,i)=>{a.mode='loop';a.i=[6,15,8][i]});
let span=440,roomX=75,view,artWidth;
function size(){
 const w=scene.clientWidth;
 span=Math.min(680,Math.round(w/(w>=760?Math.min(3.2,w/400):w>=600?2.12:1.65)));
 span=Math.max(span,232);if(span%2)span++;
 const rw=w<761?span-18:Math.round(span*Math.min(.80,1140/w));
 artWidth=rw;roomX=(span-rw)/2;surface(span,156,scene);view=scene.getContext('2d');view.imageSmoothingEnabled=false;paint();extendCity()
}
function paint(){
 view.drawImage(city,(span-680)/2,0);
 g=G(crew.getContext('2d'));g.r(0,0,290,84,'rgba(0,0,0,0)');crew.getContext('2d').clearRect(0,0,290,84);crew.getContext('2d').drawImage(room,0,0);
 bots.forEach(drawActorOnBoard);
 r(165,34,2,2,k%28>10?'#ff554f':'#ffb399');
 if(k%52<18)g.glow(48,3,3,3,'255,92,69',.09);
 const h=Math.min(108,Math.round(84*artWidth/290*scene.clientWidth/span*156/scene.clientHeight)); view.drawImage(crew,roomX,157-h,artWidth,h);
 if(k%185<23){
  const d=k%185;for(let i=0;i<Math.min(7,d);i++){view.fillStyle=mix('#ffebdc','#28253c',i/7);view.fillRect(span/2-106-d*2+i*2,5+d-i,2,1)}
 }
}
function glyph(cv){
 surface(28,22,cv);g=G(cv.getContext('2d'));
 const p={y:'#f5b44b',h:'#ffdb85',l:'#fff3c7',o:'#a86239',d:'#322138',b:'#6095ea',a:'#a2d1ff',c:'#3f59a2',n:'#25283e',m:'#64dab7',s:'#329684',w:'#fff7ed',r:'#ef7f68',g:'#9278d4'};
 const sprites={
 folder:['.hhhhh..........','.hllyyh.........','.hyyyyyhhhhhhhhh','.hyyyyyyyyyyyyyo','.hywwwwwwwwwwwo.','.hyaaaaaaaaaaao.','hhhhhhhhhhhhhhho','hlllllllllllllho','hyyyyyyyyyyyyyyo','hyyyyyyyyyyyyyyo','hyyyyyyyyyyyyyyo','.oooooooooooooo.'],
 plan:['..ccccccccccc...','..cwwrrrrwwwa...','..cwrrrrrrwwa...','..cwwwwwwwwwa...','..cwwnnnnnwwa...','..cwwwwwwwwwa...','..cwbbbbwwwma.m.','..cwwwwwmwwmmm..','..cwbbbwmmwmm...','..cwwwwwwmmm....','..caaaaaaama....','..ccccccccccc...'],
 reel:['.cccccccccccccc.','cnbbnnnnnnnnbbnc','cnnnnnnnnnnnnnnc','cnbbnwwnnnnnbbnc','cnnnnwwwwnnnnnnc','cnbbnwwwwwwnbbnc','cnnnnwwwwwwnnnnc','cnbbnwwwwnnnbbnc','cnnnnwwnnnnnnnnc','cnbbnnnnnnnnbbnc','.cccccccccccccc.'],
 ask:['..aaaaaaaaaaaa..','.awwwwwwwwwwwwa.','awwwwccccccwwwwa','awwwccwwwwccwwwa','awwwwwwwwcccwwwa','awwwwwwcccwwwwwa','awwwwwwccwwwwwwa','awwwwwwwwwwwwwwa','awwwwwwccwwwwwwa','.awwwwwwwwwwwwa.','..aaawwwaaaaaa..','....awa.........','....aa..........'],
 audio:['........m.......','........m.......','....a...m...h...','....a...m...h...','..c.a.b.m.s.h.y.','c.c.a.b.m.s.h.y.','c.c.a.b.m.s.h.y.','..c.a.b.m.s.h.y.','....a...m...h...','....a...m...h...','........m.......','........m.......'],
 pack:['....lhhhhhhh....','..lhhhhoohhhhh..','lhhhhoohhhhhhhhy','yyyyyhhyyyyyyyyo','yyyyyhhyoooooyyo','yyyyyhhyyyyyyyyo','yyyyyyyyyyyyyyyo','yyyyyyyyyyyyyooo','yyyyyyyyyyoooooo','yyyyyyyyoooooooo','..yyyyyyoooooo..','....yyyooyoo....']};
 let id=cv.dataset.icon;
 if(sprites[id])g.s(6,5,sprites[id],p);
 else {let pose={eye:id==='happy'?-1:4};let bot=drawBot(g,14,20,pose,0,id==='rover'?STD:SUIT);arms(g,bot,pose,14,20)}
}
all('[data-icon]').forEach(glyph);cityscape();roomSet();size();window.addEventListener('resize',size);
let moving=!matchMedia('(prefers-reduced-motion: reduce)').matches,onscreen=true;
new IntersectionObserver(e=>onscreen=e[0].isIntersecting).observe(scene);
function syncMotion(){$('#pause').setAttribute('aria-label',moving?'Pause animation':'Play animation');$('#pause').innerHTML=moving?'<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M4 3h3v10H4zm5 0h3v10H9z"/></svg>':'<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><path d="M4 3l9 5-9 5z"/></svg>'}
$('#pause').onclick=()=>{moving=!moving;syncMotion();if(title)title.pause(!moving)};syncMotion();
setInterval(()=>{if(!moving||document.hidden||!onscreen)return;k++;bots.forEach(stepActor);paint()},1000/15)
// Continue below the studio roof into the city. Only redraw this layer when its dimensions change.
function extendCity(){
 const w=scene.clientWidth,back=$('#facade'),sky=$('#stars');
 const sh=scene.getBoundingClientRect().top+window.scrollY;
 const scale=w/span;
 sky.style.height=sh+'px';surface(span,Math.max(1,Math.ceil(sh/scale)),sky);
 g=G(sky.getContext('2d'));seed=735;
 for(let i=0;i<span*.36;i++){
  const x=random(span),y=random(sky.height);
  if(y*scale<81||Math.abs(x-span/2)<Math.min(.43*span,420/scale))continue;
  r(x,y,1,1,['#555574','#444560','#292942','#393952'][random(4)])
 }
 const H=Math.round(back.clientHeight/scale);
 surface(span,H,back);
 g=G(back.getContext('2d'));seed=151;
 const pad=(w-$('.steps').clientWidth)/scale/2,edge=Math.floor(pad*.74);
 const join=Math.round(76/scale);r(0,join,span,H-join,ink);
 for(const side of [0,1]){
  const x=(u,d=1)=>side?span-d-u:u;
  const draw=(u,y,d,h,c)=>r(x(u,d),y,d,h,c);
  // The side streets get darker as the studio windows fall behind.
  for(let y=join;y<H;y++){
   const depth=Math.min((y-join)/26,1),a=Math.min(1,(H-y)/98);
   draw(0,y,edge,1,mix(ink,'#1c1b32',depth*a));
   draw(0,y,Math.floor(edge*.56),1,mix(ink,'#24223b',depth*a));
  }
  const size=Math.max(1,Math.min(3,Math.floor(edge/12)));
  for(let j=0;j<2;j++){
   let start=2+random(Math.max(2,Math.floor(join*.55))),stop=edge;
   while(start<H-24){
    const wide=Math.max(3,Math.floor(edge*(j?.42:.83))+random(4)-3),height=46+random(75);
    const wall=j?'#11111e':'#171727', light=['#403355','#433659','#563949','#685046','#3d415e'][random(5)];
    const left=j?0:stop-wide;
    draw(left,start,wide,height,wall);
    if(wide>=7){
     draw(left+1,start-2,wide-3,2,wall);
     if(random(2))draw(left+3,start-6,1,6,wall);
    }
    for(let u=left+1;u<=left+wide-size-1;u+=size+2)for(let y=start+3;y<start+height-3;y+=size+4){
     if(random(9)>4)continue;
     let strength=(random(9)===1?.94:.42)*Math.min(1,(H-y)/67);
     draw(u,y,size,size,mix(wall,light,strength));
    }
    start+=height+4+random(13)
   }
  }
  // Small pipes and inset windows follow the outside of the tower.
  let xx=edge+1;
  draw(xx,join,1,H,'#1b1b2c');
  for(let y=join+12;y<H-35;y+=36){
   draw(xx-1,y,3,1,'#222137');
   draw(xx-1,y+1,3,1,'#131320');
  }
  for(let j=0;j<6;j++){
   const ww=7+random(16),u=Math.floor(j*span/14),hh=Math.floor((.45-j*.075)*(56+random(26)));
   draw(u,H-hh,ww,hh,'#19192c');draw(u+2,H-hh-2,ww-6,2,'#19192c');
   for(let k=2;k<ww;k+=4)for(let y=3;y<hh;y+=5)if(random(3)===1)draw(u+k,H-hh+y,2,2,random(4)?'#383653':'#886054')
  }
 }
 for(let i=0;i<span;i+=12)r(i,H-4,12,4,'#0a0b14');
 for(let pos of [.22,.78]){
  const u=Math.floor(span*pos);r(u,H-17,1,14,'#51495b');r(u-1,H-5,3,2,'#50485c');r(u-1,H-18,3,4,'#ffdd91');r(u-2,H-19,5,1,'#856a6c');r(u,H-20,1,1,'#9e807a');g.glow(u,H-16,9,9,'255,165,82',.037)
 }
}
new ResizeObserver(extendCity).observe($('.building'));
new ResizeObserver(extendCity).observe($('.intro'));
// The wordmark: the Rovers cut it together above the tagline. Click it to watch them do it again.
let title;
const stage=$('#title');
// How many title pixels of sky sit above the stage, so the crew flies in from the top of the page.
function headroom(){const box=stage.getBoundingClientRect();if(title&&box.width)title.sky(Math.ceil((box.top+window.scrollY)*354/box.width)+1)}
// Edit bay is the intro. For review, ?intro=1 or 3 plays one of the other two and ?pre=N&hold=1 freezes tick N.
import('/title.js').then(m=>{
 const q=new URLSearchParams(location.search),n=key=>q.get(key)?Number(q.get(key)):null;
 title=m.createTitle(stage,{variant:n('intro')||2,pre:n('pre'),hold:q.has('hold')});headroom();title.pause(!moving);
 stage.onclick=()=>{if(moving){headroom();title.play()}};
 new ResizeObserver(headroom).observe(stage)
});
// The install command copies itself.
all('.install').forEach(b=>{
 const said=b.querySelector('.said');let timer;
 b.addEventListener('click',async()=>{
  const text=b.querySelector('code').textContent;
  let ok=true;
  try{await navigator.clipboard.writeText(text)}catch{
   const range=document.createRange();range.selectNodeContents(b.querySelector('code'));
   const sel=getSelection();sel.removeAllRanges();sel.addRange(range);
   try{ok=document.execCommand('copy')}catch{ok=false}
   if(ok)sel.removeAllRanges()
  }
  b.classList.toggle('copied',ok);said.textContent=ok?'Copied':'Selected. Copy it from here.';
  clearTimeout(timer);timer=setTimeout(()=>{b.classList.remove('copied');said.textContent=''},1800)
 })
});
})();
