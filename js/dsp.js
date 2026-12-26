// All sound processing. Pure functions on Float32Arrays, no browser APIs,
// so the preview, the export and the tests run exactly the same code.
import { EFFECTS, toValue } from './model.js';
export const SR = 48000;
const MAX_TAIL = 12; // seconds an echo or reverb may ring on
const db2g = d => Math.pow(10, d / 20);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

// points: [{x:0..1, y}], sorted by x, straight lines between them
export function curveAt(pts, x) {
  if (!pts || !pts.length) return 0;
  if (x <= pts[0].x) return pts[0].y;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (x <= b.x) return b.x === a.x ? b.y : a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
  }
  return pts[pts.length - 1].y;
}
const isFlat = (pts, v) => !pts || pts.every(p => Math.abs(p.y - v) < 1e-6);

/* ---------- varispeed reader (tape-style pitch) ---------- */
const ZC = 8, RES = 512;
const SINC = (() => {
  const t = new Float32Array(ZC * RES + 2);
  for (let i = 0; i <= ZC * RES; i++) {
    const x = i / RES, w = 0.42 + 0.5 * Math.cos(Math.PI * x / ZC) + 0.08 * Math.cos(2 * Math.PI * x / ZC);
    t[i] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w;
  }
  return t;
})();
function readAt(d, a, b, pos, rate) { // band-limited value of d[a..b) at pos
  const c = rate > 1 ? 1 / rate : 1, half = ZC / c;
  let i = Math.ceil(pos - half), e = Math.floor(pos + half), s = 0;
  if (i < a) i = a;
  if (e > b - 1) e = b - 1;
  for (; i <= e; i++) {
    const q = Math.abs(i - pos) * c * RES, k = q | 0;
    s += d[i] * (SINC[k] + (SINC[k + 1] - SINC[k]) * (q - k));
  }
  return s * c;
}
const BLK = 16;

// Trim, reverse, pitch, volume curve, fades, gain and pan. Returns [L, R].
export function renderSource(clip, o) {
  const a = clamp(Math.round((o.in ?? 0) * clip.sr), 0, clip.ch[0].length);
  const b = clamp(Math.round((o.out ?? Infinity) * clip.sr), a, clip.ch[0].length);
  const len = b - a;
  if (len < 2) return [new Float32Array(1), new Float32Array(1)];
  const ratio = clip.sr / SR, flat = isFlat(o.pitch, 0) && !o.semis;
  const rateAt = p => clamp(Math.pow(2, ((o.semis || 0) + curveAt(o.pitch, p)) / 12), 0.03, 32) * ratio;
  let n = 0;
  if (flat) n = Math.max(1, Math.floor(len / ratio));
  else for (let pos = 0; pos < len;) {
    const r = rateAt(pos / len);
    if (pos + r * BLK >= len) { n += Math.max(1, Math.ceil((len - pos) / r)); break; }
    pos += r * BLK; n += BLK;
  }
  const chs = clip.ch.length > 1 ? 2 : 1, out = [];
  for (let c = 0; c < chs; c++) out.push(new Float32Array(n));
  const volFlat = isFlat(o.vol, 1);
  if (flat && ratio === 1) {
    for (let c = 0; c < chs; c++) {
      const d = clip.ch[c], w = out[c];
      if (o.reverse) for (let i = 0; i < n; i++) w[i] = d[b - 1 - i];
      else w.set(d.subarray(a, a + n));
      if (!volFlat) for (let i = 0; i < n; i++) w[i] *= curveAt(o.vol, i / len);
    }
  } else {
    let pos = 0;
    for (let i = 0; i < n; i += BLK) {
      const r = rateAt(pos / len), e = Math.min(BLK, n - i);
      const g0 = volFlat ? 1 : curveAt(o.vol, pos / len);
      const g1 = volFlat ? 1 : curveAt(o.vol, Math.min(1, (pos + r * BLK) / len));
      for (let j = 0; j < e; j++) {
        const q = pos + r * j, at = o.reverse ? b - 1 - q : a + q, g = g0 + (g1 - g0) * j / BLK;
        for (let c = 0; c < chs; c++) out[c][i + j] = readAt(clip.ch[c], a, b, at, r) * g;
      }
      pos += r * BLK;
    }
  }
  const declick = Math.min(72, n >> 2);
  const fi = clamp(Math.round((o.fadeIn || 0) * SR), declick, n), fo = clamp(Math.round((o.fadeOut || 0) * SR), declick, n);
  const g = db2g(o.gain || 0), pan = clamp(o.pan || 0, -1, 1);
  for (const w of out) {
    for (let i = 0; i < fi; i++) w[i] *= Math.sin(Math.PI / 2 * i / fi);
    for (let i = 0; i < fo; i++) w[n - 1 - i] *= Math.sin(Math.PI / 2 * i / fo);
  }
  const L = out[0], R = out[1] || new Float32Array(L);
  const gl = g * Math.min(1, 1 - pan), gr = g * Math.min(1, 1 + pan); // balance: centre stays at full level
  for (let i = 0; i < n; i++) { L[i] *= gl; R[i] *= gr; }
  return [L, R];
}

/* ---------- effects: each works on [L, R] in place ---------- */
// State variable filters (after Andrew Simper): they stay stable while a curve moves them.
function stage(kind, f, q, dB = 0) {
  const A = Math.pow(10, dB / 40); let g = Math.tan(Math.PI * clamp(f, 10, SR * 0.49) / SR), k = 1 / q, m;
  if (kind === 'low') m = [0, 0, 1]; else if (kind === 'high') m = [1, -k, -1];
  else if (kind === 'bell') { k = 1 / (q * A); m = [1, k * (A * A - 1), 0]; }
  else if (kind === 'loshelf') { g /= Math.sqrt(A); m = [1, k * (A - 1), A * A - 1]; }
  else { g *= Math.sqrt(A); m = [A * A, k * (1 - A) * A, 1 - A * A]; }
  const a1 = 1 / (1 + g * (g + k)); return { g, k, m, a1, a2: g * a1, a3: g * g * a1 };
}
const STEP = 32; // automation moves the settings every 32 samples
function run(d, make, tick) { // make() gives the list of stages for the current settings
  let co = make(); const s = new Float64Array(co.length * 2);
  for (let i = 0; i < d.length; i += STEP) {
    if (tick) { tick(i); co = make(); } const e = Math.min(d.length, i + STEP);
    for (let n = 0; n < co.length; n++) {
      const { a1, a2, a3, m: [m0, m1, m2] } = co[n]; let x1 = s[2 * n], x2 = s[2 * n + 1];
      for (let j = i; j < e; j++) { const v0 = d[j], v3 = v0 - x2, v1 = a1 * x1 + a2 * v3, v2 = x2 + a2 * x1 + a3 * v3; x1 = 2 * v1 - x1; x2 = 2 * v2 - x2; d[j] = m0 * v0 + m1 * v1 + m2 * v2; }
      s[2 * n] = Math.abs(x1) < 1e-20 ? 0 : x1; s[2 * n + 1] = Math.abs(x2) < 1e-20 ? 0 : x2;
    }
  }
}
const cutStages = (kind, f, reso = 0) => [stage(kind, f, 0.5412), stage(kind, f, 1.3066 * (1 + 9 * reso * reso))]; // 24 dB per octave
const pass = (d, f, kind) => run(d, () => cutStages(kind, f));
const eqStages = p => [stage('loshelf', p.f1, 0.7, p.g1), stage('bell', p.f2, p.q, p.g2), stage('bell', p.f3, p.q, p.g3), stage('hishelf', p.f4, 0.7, p.g4)];
export function eqResponse(p, f) { // in dB, for the graph
  let dB = 0; const t = Math.tan(Math.PI * Math.min(f, SR * 0.49) / SR);
  for (const { g, k, m } of eqStages(p)) { const w = t / g, re = 1 - w * w, im = k * w, n = re * re + im * im, nr = m[2], ni = m[1] * w; dB += 20 * Math.log10(Math.hypot(m[0] + (nr * re + ni * im) / n, (ni * re - nr * im) / n)); }
  return dB;
}
const peakOf = chs => { let p = 0; for (const d of chs) for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > p) p = v; } return p; };

// half-band filter for 2x oversampling, so distortion doesn't alias
const HB = (() => {
  const N = 47, m = 23, h = new Float32Array(N); let s = 0;
  for (let i = 0; i < N; i++) {
    const x = i - m, w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (N - 1));
    h[i] = (x === 0 ? 0.5 : Math.sin(Math.PI * x / 2) / (Math.PI * x)) * w; s += h[i];
  }
  for (let i = 0; i < N; i++) h[i] /= s;
  return h;
})();
function up2(d) {
  const n = d.length, o = new Float32Array(n * 2), m = 23;
  for (let i = 0; i < n; i++) {
    o[2 * i] = d[i] * HB[m] * 2;
    let s = 0; // odd taps only: the others are zero
    for (let k = 0; k < 24; k++) { const j = i + 12 - k; if (j >= 0 && j < n) s += d[j] * HB[2 * k]; }
    o[2 * i + 1] = s * 2;
  }
  return o;
}
function down2(d) {
  const n = d.length >> 1, o = new Float32Array(n), m = 23;
  for (let i = 0; i < n; i++) {
    let s = d[2 * i] * HB[m];
    for (let k = 0; k < 47; k += 2) { const j = 2 * i + m - k; if (j >= 0 && j < d.length) s += d[j] * HB[k]; }
    o[i] = s;
  }
  return o;
}

export const FX = {
  filter(chs, p, tick, auto = {}) {
    const lo = p.lo > 21 || auto.lo, hi = p.hi < 19900 || auto.hi;
    if (lo || hi) for (const d of chs) run(d, () => [...(lo ? cutStages('high', p.lo, p.reso) : []), ...(hi ? cutStages('low', p.hi, p.reso) : [])], tick);
  },
  eq(chs, p, tick) { for (const d of chs) run(d, () => eqStages(p), tick); },
  distortion(chs, p, tick, auto = {}) {
    const dry = chs.map(d => d.slice()), pk = peakOf(chs);
    if (pk < 1e-7) return;
    if (p.type === 'crush') { // fewer bits and a lower sample rate, on purpose without smoothing
      let steps, hold; const set = i => { tick?.(i); steps = Math.pow(2, 9 - 7.5 * p.drive); hold = 1 + 23 * p.drive * p.drive; };
      for (const d of chs) { let h = 0, c = 1e9; set(0); for (let i = 0; i < d.length; i++) { if (tick && i % STEP === 0) set(i); if (c >= hold) { h = Math.round(d[i] / pk * steps) / steps * pk; c -= c > 1e8 ? 1e9 : hold; } d[i] = h; c++; } }
    } else {
      const hard = p.type === 'hard', bias = hard ? 0 : 0.18, off = Math.tanh(bias);
      chs.forEach((d, c) => {
        const o = up2(up2(d)); let g = Math.pow(10, p.drive * 2.1) / pk;
        for (let i = 0; i < o.length; i++) { if (tick && i % (STEP * 4) === 0) { tick(i / 4); g = Math.pow(10, p.drive * 2.1) / pk; } const x = o[i] * g; o[i] = hard ? (x > 1 ? 1 : x < -1 ? -1 : x) : Math.tanh(x + bias) - off; }
        d.set(down2(down2(o)));
      });
      if (!hard) for (const d of chs) dcBlock(d);
    }
    for (const d of chs) if (auto.tone) run(d, () => cutStages('low', p.tone), tick); else if (p.tone < 19900) pass(d, p.tone, 'low');
    const k = pk / (peakOf(chs) || 1); // same peak in and out, so more drive isn't just more volume
    chs.forEach((d, c) => { for (let i = 0; i < d.length; i++) { if (tick && i % STEP === 0) tick(i); d[i] = dry[c][i] * (1 - p.mix) + d[i] * k * p.mix; } });
  },
  compressor(chs, p, tick) {
    const [L, R] = chs, at = Math.exp(-1 / (SR * p.attack / 1000)), rl = Math.exp(-1 / (SR * p.release / 1000));
    let slope = 1 / p.ratio - 1, mk = p.makeup || 0; const knee = 6;
    let env = 0;
    for (let i = 0; i < L.length; i++) {
      if (tick && i % STEP === 0) { tick(i); slope = 1 / p.ratio - 1; mk = p.makeup || 0; }
      const v = Math.max(Math.abs(L[i]), Math.abs(R[i])), over = 20 * Math.log10(v + 1e-9) - p.threshold;
      const red = over <= -knee / 2 ? 0 : over >= knee / 2 ? over * slope : slope * (over + knee / 2) ** 2 / (2 * knee);
      env = red < env ? red + (env - red) * at : red + (env - red) * rl;
      const g = Math.exp((env + mk) * 0.11512925464970229); L[i] *= g; R[i] *= g;
    }
  },
  phaser(chs, p, tick) {
    chs.forEach((d, c) => {
      const x1 = new Float32Array(6), y1 = new Float32Array(6);
      let ph = c * Math.PI / 2, fb = 0, a = 0;
      for (let i = 0; i < d.length; i++) {
        if ((i & 15) === 0) { if (tick && i % STEP === 0) tick(i); const f = 300 * Math.pow(2, p.depth * 4 * (0.5 + 0.5 * Math.sin(ph))), t = Math.tan(Math.PI * f / SR); a = (t - 1) / (t + 1); ph += 32 * Math.PI * p.rate / SR; }
        let s = d[i] + fb * p.feedback;
        for (let k = 0; k < 6; k++) { const y = a * s + x1[k] - a * y1[k]; x1[k] = s; y1[k] = y; s = y; }
        fb = Math.abs(s) < 1e-20 ? 0 : s;
        d[i] = d[i] * (1 - p.mix * 0.5) + s * p.mix * 0.5;
      }
    });
  },
  echo(chs, p, tick) {
    const [L, R] = chs, n = Math.max(1, Math.round(p.time / 1000 * SR)), bl = new Float32Array(n), br = new Float32Array(n);
    let lp = 1 - Math.exp(-2 * Math.PI * p.tone / SR); let k = 0, zl = 0, zr = 0;
    for (let i = 0; i < L.length; i++) {
      if (tick && i % STEP === 0) { tick(i); lp = 1 - Math.exp(-2 * Math.PI * p.tone / SR); }
      const el = bl[k], er = br[k], l = L[i], r = R[i];
      zl += lp * (el - zl); zr += lp * (er - zr);
      if (p.pingpong) { bl[k] = (l + r) * 0.5 + zr * p.feedback; br[k] = zl * p.feedback; }
      else { bl[k] = l + zl * p.feedback; br[k] = r + zr * p.feedback; }
      if (++k === n) k = 0;
      L[i] = l + el * p.mix; R[i] = r + er * p.mix;
    }
  },
  reverb(chs, p, tick) {
    const [L, R] = chs, N = 8, base = [29.7, 37.1, 41.1, 43.7, 53.3, 59.9, 67.1, 73.9], sz = 0.25 + 1.5 * p.size;
    const bufs = base.map(ms => new Float32Array(Math.round(ms * sz / 1000 * SR) | 1)), idx = new Int32Array(N), z = new Float32Array(N);
    const g = bufs.map(b => Math.pow(10, -3 * b.length / SR / p.decay)); let damp = 1 - Math.exp(-2 * Math.PI * p.tone / SR);
    const pre = new Float32Array(Math.max(1, Math.round((p.predelay || 0) / 1000 * SR)) * 2); let pi = 0;
    const ap = [[4.77, 3.59, 12.73, 9.31], [5.03, 3.41, 12.11, 9.77]].map(a => a.map(ms => ({ b: new Float32Array(Math.round(ms * (0.5 + sz / 2) / 1000 * SR)), i: 0 })));
    const v = new Float64Array(N), lvl = 0.42 / Math.sqrt(Math.max(0.15, p.decay)) + 0.1;
    const diff = (x, set) => { for (const q of set) { const y = q.b[q.i], w = x + y * 0.62; q.b[q.i] = w; if (++q.i === q.b.length) q.i = 0; x = y - w * 0.62; } return x; };
    for (let i = 0; i < L.length; i++) {
      if (tick && i % STEP === 0) { tick(i); damp = 1 - Math.exp(-2 * Math.PI * p.tone / SR); }
      const pl = pre[pi], pr = pre[pi + 1]; pre[pi] = L[i]; pre[pi + 1] = R[i]; pi += 2; if (pi === pre.length) pi = 0;
      const il = diff(pl, ap[0]), ir = diff(pr, ap[1]);
      for (let k = 0; k < N; k++) { z[k] += damp * (bufs[k][idx[k]] - z[k]); v[k] = z[k] * g[k]; }
      const wl = v[0] - v[2] + v[4] - v[6], wr = v[1] - v[3] + v[5] - v[7];
      for (let s = 1; s < N; s <<= 1) for (let k = 0; k < N; k += s << 1) for (let j = k; j < k + s; j++) { const a = v[j], b = v[j + s]; v[j] = a + b; v[j + s] = a - b; }
      for (let k = 0; k < N; k++) { bufs[k][idx[k]] = v[k] * 0.35355339 + (k & 1 ? ir : il) + 1e-18; if (++idx[k] === bufs[k].length) idx[k] = 0; }
      L[i] = L[i] * (1 - p.mix * 0.6) + wl * p.mix * lvl; R[i] = R[i] * (1 - p.mix * 0.6) + wr * p.mix * lvl;
    }
  }
};
function dcBlock(d) { let x1 = 0, y = 0; for (let i = 0; i < d.length; i++) { const x = d[i]; y = x - x1 + 0.9987 * y; x1 = x; d[i] = y; } }

const tailOf = f => !f.on ? 0 : f.type === 'reverb' ? f.p.decay * 1.1 + (f.p.predelay || 0) / 1000
  : f.type === 'echo' ? f.p.time / 1000 * (1 + (loudest(f) > 0.01 ? Math.log(0.001) / Math.log(loudest(f)) : 0))
  : f.type === 'phaser' || f.type === 'filter' || f.type === 'eq' ? 0.05 : 0;
const loudest = f => f.auto?.feedback ? Math.max(...f.auto.feedback.map(q => q.y)) * 0.9 : f.p.feedback; // 0.9 is the top of the range

function chain(chs, fx) {
  const act = (fx || []).filter(f => f.on);
  if (!act.length) return chs;
  const tail = Math.min(MAX_TAIL, act.reduce((s, f) => s + tailOf(f), 0));
  let out = chs.map(d => { const w = new Float32Array(d.length + Math.ceil(tail * SR)); w.set(d); return w; });
  const dry = chs[0].length;
  for (const f of act) { // curves run over the sound itself, the ringing afterwards keeps their last value
    const p = { ...f.p }, moving = EFFECTS[f.type].params.filter(q => f.auto?.[q.k]);
    FX[f.type](out, p, moving.length ? i => { const x = Math.min(1, i / dry); for (const q of moving) p[q.k] = toValue(q, curveAt(f.auto[q.k], x)); } : null, f.auto || {});
  }
  return trimTail(out, dry, 0.0003);
}
function trimTail(chs, min, thr) { // drop inaudible ringing and end softly
  let n = chs[0].length;
  while (n > min && Math.abs(chs[0][n - 1]) < thr && Math.abs(chs[1][n - 1]) < thr) n--;
  n = Math.max(n, 1);
  const out = n === chs[0].length ? chs : chs.map(d => d.slice(0, n));
  if (n > min) { const f = Math.min(n - min, 960); for (const d of out) for (let i = 0; i < f; i++) d[n - 1 - i] *= i / f; }
  return out;
}

export function renderLayer(clip, layer) {
  const src = renderSource(clip, layer), dry = src[0].length;
  return { chs: chain(src, layer.fx), dry };
}

// Look-ahead peak limiter: the result never goes above the ceiling
export function limit(chs, ceilDb) {
  const ceil = db2g(ceilDb), [L, R] = chs, n = L.length, W = 144;
  if (peakOf(chs) <= ceil) return 0;
  const need = new Float32Array(n + W);
  for (let i = 0; i < n + W; i++) { const v = i < n ? Math.max(Math.abs(L[i]), Math.abs(R[i])) : 0; need[i] = v > ceil ? ceil / v : 1; }
  // smallest gain within the next W samples, then a slow release, then an average over W samples
  const dq = new Int32Array(n + W), low = new Float32Array(n + W); let h = 0, t = 0;
  for (let i = 0; i < n + W; i++) { while (t > h && need[dq[t - 1]] >= need[i]) t--; dq[t++] = i; while (dq[h] < i - W) h++; low[i] = need[dq[h]]; }
  const rel = 1 - Math.exp(-1 / (SR * 0.06)); let g = 1, min = 1;
  for (let i = 0; i < n + W; i++) { g = low[i] < g ? low[i] : g + (low[i] - g) * rel; low[i] = g; }
  let sum = W; const box = new Float32Array(W).fill(1); let bi = 0; sum = W;
  const gain = new Float32Array(n);
  for (let i = 0; i < n + W; i++) {
    sum += low[i] - box[bi]; box[bi] = low[i]; if (++bi === W) bi = 0;
    if (i >= W) gain[i - W] = sum / W;
  }
  for (let i = 0; i < n; i++) { const k = Math.min(gain[i], need[i]); if (k < min) min = k; L[i] *= k; R[i] *= k; }
  return -20 * Math.log10(min); // dB taken off at the loudest spot
}

export const CEILING = -1;
export function mixdown(parts, master) { // parts: [{chs, start}]
  let n = 1;
  for (const p of parts) n = Math.max(n, Math.round(p.start * SR) + p.chs[0].length);
  const pre = [new Float32Array(n), new Float32Array(n)];
  for (const p of parts) { const s = Math.round(p.start * SR); for (let c = 0; c < 2; c++) { const d = p.chs[c], w = pre[c]; for (let i = 0; i < d.length; i++) w[s + i] += d[i]; } }
  const keep = pre.map(d => d.slice());
  const src = renderSource({ sr: SR, ch: pre }, { ...master, in: 0, out: undefined }), dry = src[0].length, out = chain(src, master.fx);
  if (master.normalize) { const pk = peakOf(out); if (pk > 1e-5) { const k = db2g(CEILING) / pk; for (const d of out) for (let i = 0; i < d.length; i++) d[i] *= k; } }
  const reduced = limit(out, CEILING);
  return { chs: out, dry, pre: keep, reduced, peak: 20 * Math.log10(peakOf(out) + 1e-9) };
}

export function trimSilence(chs) { // starts right at the attack and ends with the sound
  const thr = peakOf(chs) * 0.002, n = chs[0].length, on = i => chs.some(d => Math.abs(d[i]) > thr); if (thr < 1e-7) return chs;
  let a = 0, b = n; while (a < n && !on(a)) a++; while (b > a + 1 && !on(b - 1)) b--;
  a = Math.max(0, a - 48); b = Math.min(n, b + 480); const out = chs.map(d => d.slice(a, b)), m = b - a, fi = a ? Math.min(24, m) : 0, fo = Math.min(240, m >> 1);
  for (const d of out) { for (let i = 0; i < fi; i++) d[i] *= i / fi; for (let i = 0; i < fo; i++) d[m - 1 - i] *= i / fo; }
  return out;
}
export function resample(chs, from, to) {
  if (from === to) return chs;
  const r = from / to, n = Math.max(1, Math.round(chs[0].length / r));
  return chs.map(d => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = readAt(d, 0, d.length, i * r, r); return o; });
}

export function peaks(chs, bins) { // [min, max] pairs
  const n = chs[0].length, o = new Float32Array(bins * 2);
  for (let b = 0; b < bins; b++) {
    const s = Math.floor(b * n / bins), e = Math.max(s + 1, Math.floor((b + 1) * n / bins)); let lo = 0, hi = 0;
    for (const d of chs) for (let i = s; i < e && i < n; i++) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    o[2 * b] = lo; o[2 * b + 1] = hi;
  }
  return o;
}

export function wav(chs, sr, depth) { // depth 16, 24, or 32 (float, used for backups)
  const c = chs.length, n = chs[0].length, by = depth / 8, buf = new ArrayBuffer(44 + n * c * by), v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * c * by, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, depth === 32 ? 3 : 1, true); v.setUint16(22, c, true); v.setUint32(24, sr, true); v.setUint32(28, sr * c * by, true);
  v.setUint16(32, c * by, true); v.setUint16(34, depth, true); str(36, 'data'); v.setUint32(40, n * c * by, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) {
    const x = chs[k][i];
    if (depth === 32) v.setFloat32(o, x, true);
    else if (depth === 24) { const q = Math.round(clamp(x, -1, 1) * 8388607); v.setUint8(o, q & 255); v.setUint8(o + 1, (q >> 8) & 255); v.setUint8(o + 2, (q >> 16) & 255); }
    else v.setInt16(o, clamp(Math.round(clamp(x, -1, 1) * 32767 + Math.random() - Math.random()), -32768, 32767), true); // dithered
    o += by;
  }
  return buf;
}
