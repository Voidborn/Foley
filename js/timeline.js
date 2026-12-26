// The layer view: strips of tape on a time axis. The mix stays pinned on top.
import { h, fitCanvas, wave, colors, LEADER } from './ui.js';
const RULER = 28, ROW = 56, PAD = 14;
export class Timeline {
  // o: {variant(), info(id), mix(), sel(), select(id), cursor(), seek(t), begin(), touch(), end(), hint}
  constructor(o) {
    this.o = o; this.t0 = 0; this.pps = 200; this.auto = true; this.ptr = new Map(); this.guide = null;
    this.top = h('canvas', { class: 'tl-top', role: 'img', 'aria-label': 'Mix and time axis' }); this.low = h('canvas', { class: 'tl-low', role: 'img', 'aria-label': 'Layers' });
    this.head = h('div', { class: 'playhead' }); this.heads = h('div', { class: 'heads' }); this.fitBtn = h('button', { class: 'fit', type: 'button', onclick: () => { this.auto = true; this.draw(); } }, 'Fit');
    this.mixHead = h('button', { class: 'mixhead', type: 'button', onclick: () => o.select('mix') }, 'Mix'); this.hint = h('p', { class: 'hint' }, o.hint);
    this.scroll = h('div', { class: 'tl-scroll' }, this.heads, h('div', { class: 'lane' }, this.low, this.hint));
    this.el = h('section', { class: 'tl', 'aria-label': 'Timeline' }, h('div', { class: 'tl-pin' }, h('div', { class: 'corner' }, this.fitBtn, this.mixHead), h('div', { class: 'lane' }, this.top)), this.scroll, this.head);
    for (const c of [this.top, this.low]) { c.addEventListener('pointerdown', e => this.down(e, c)); c.addEventListener('pointermove', e => this.move(e)); for (const k of ['pointerup', 'pointercancel']) c.addEventListener(k, e => this.up(e)); }
    this.el.addEventListener('wheel', e => { if (!e.ctrlKey && Math.abs(e.deltaX) < Math.abs(e.deltaY)) return; e.preventDefault(); if (e.ctrlKey) this.zoom(Math.exp(-e.deltaY / 150), e.clientX - this.x0); else { this.auto = false; this.pan(e.deltaX); } this.draw(); }, { passive: false });
    this.ro = new ResizeObserver(() => this.draw()); this.ro.observe(this.scroll);
  }
  get x0() { return this.top.getBoundingClientRect().left; }
  dry(l) { const i = this.o.info(l.id); return i ? i.dry * (l.out - l.in) / Math.max(1e-6, i.span) : l.out - l.in; }
  end() { const m = this.o.mix(); let e = m ? m.len : 0; for (const l of this.o.variant().layers) e = Math.max(e, l.start + this.dry(l)); return e; }
  X(t) { return PAD + (t - this.t0) * this.pps; }
  T(x) { return this.t0 + (x - PAD) / this.pps; }
  pan(px) { this.t0 = Math.max(0, Math.min(this.end(), this.t0 + px / this.pps)); }
  zoom(k, x) { const t = this.T(x); this.auto = false; this.pps = Math.min(4000, Math.max(15, this.pps * k)); this.t0 = Math.max(0, t - (x - PAD) / this.pps); }
  draw() {
    const W = this.top.parentNode.clientWidth; if (!W) return; this.W = W;
    const v = this.o.variant(), C = colors(), sel = this.o.sel();
    if (this.auto && !this.ptr.size) { this.t0 = 0; this.pps = (W - PAD * 2) / Math.max(0.4, this.end()); }
    this.fitBtn.style.visibility = this.auto ? 'hidden' : ''; this.hint.hidden = v.layers.length > 0; this.mixHead.classList.toggle('sel', sel === 'mix');
    const c = fitCanvas(this.top, W, RULER + ROW); c.font = '500 13px Barlow, system-ui'; c.textBaseline = 'middle';
    const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30].find(s => s * this.pps >= 52) || 60, dp = step < 0.1 ? 2 : step < 1 ? 1 : 0;
    c.fillStyle = C.mute; for (let i = Math.max(0, Math.floor(this.t0 / step)); this.X(i * step) < W; i++) { const x = this.X(i * step); if (x < 0) continue; c.fillRect(x, RULER - 8, 1, 8); c.fillText((i * step).toFixed(dp) + (i ? '' : ' s'), x + 4, 12); for (let k = 1; k < 5; k++) c.fillRect(x + k * step * this.pps / 5, RULER - 4, 1, 4); }
    const m = this.o.mix();
    if (m && v.layers.length) this.strip(c, { x: this.X(0), w: m.len * this.pps, y: RULER + 4, fill: C.ink, ink: C.desk, pk: m.pk, on: sel === 'mix', C });
    const n = v.layers.length, g = fitCanvas(this.low, W, Math.max(n * ROW + 8, this.scroll.clientHeight - 1)); g.font = '600 13px Barlow, system-ui'; g.textBaseline = 'middle';
    const solo = v.layers.some(l => l.solo);
    v.layers.forEach((l, i) => {
      const f = this.o.info(l.id), d = this.dry(l), y = i * ROW + 4, x = this.X(l.start), w = d * this.pps, silent = solo ? !l.solo : l.mute; g.globalAlpha = silent ? 0.35 : 1;
      if (f && f.len > f.dry + 0.005) { g.fillStyle = LEADER[l.color % 8]; wave(g, f.pk, x + w, x + w + (f.len - f.dry) * this.pps, y + 24, 20, f.dry / f.len, 1, [0, W]); } // what echo and reverb add
      this.strip(g, { x, w, y, fill: LEADER[l.color % 8], ink: '#16201d', pk: f?.pk, to: f ? f.dry / f.len : 1, on: l.id === sel, handles: l.id === sel, name: l.name + (l.reverse ? ' (reversed)' : ''), C }); g.globalAlpha = 1;
    });
    if (this.guide != null) { const x = this.X(this.guide); g.fillStyle = C.rec; g.fillRect(x - 0.5, 0, 1.5, 9999); }
    if (this.heads.childElementCount !== n || this.key !== this.hkey(v)) this.drawHeads(v);
    this.place(this.o.cursor());
  }
  hkey(v) { return v.layers.map(l => l.id + l.mute).join(); }
  drawHeads(v) { this.key = this.hkey(v); this.heads.replaceChildren(...v.layers.map(l => this.o.muteButton(l))); }
  strip(c, { x, w, y, fill, ink, pk, to = 1, on, handles, name, C }) {
    const H = 48, s = Math.min(9, w / 3), W = this.W; w = Math.max(w, 3); if (x > W || x + w < 0) return;
    c.beginPath(); c.moveTo(x + s, y); c.lineTo(x + w, y); c.lineTo(x + w - s, y + H); c.lineTo(x, y + H); c.closePath(); c.fillStyle = fill; c.fill(); // ends cut at an angle, like spliced tape
    if (on) { c.strokeStyle = C.ink; c.lineWidth = 2.5; c.stroke(); }
    c.save(); c.clip(); c.fillStyle = ink; if (pk) { const a = c.globalAlpha; c.globalAlpha = a * 0.8; wave(c, pk, x, x + w, y + (name ? 29 : 24), name ? 17 : 21, 0, to, [0, W]); c.globalAlpha = a; }
    if (name && w > 34) { const tx = Math.max(x, 0) + 14; c.font = '600 13px Barlow, system-ui'; c.fillStyle = fill; c.fillRect(tx - 4, y + 2, c.measureText(name).width + 8, 15); c.fillStyle = ink; c.fillText(name, tx, y + 10); }
    c.restore();
    if (handles) for (const hx of w < 44 ? [x - 6, x + w + 6] : [x + s / 2, x + w - s / 2]) { c.fillStyle = C.ink; c.beginPath(); c.roundRect(hx - 5, y + 10, 10, H - 20, 5); c.fill(); c.fillStyle = C.desk; c.fillRect(hx - 0.75, y + 17, 1.5, H - 34); }
  }
  place(t) { const x = this.X(t); this.head.style.transform = `translateX(${x + 52}px)`; this.head.hidden = x < 0 || x > this.W; }
  hit(x, y) {
    const v = this.o.variant(), sel = this.o.sel(), i = Math.floor(y / ROW), l = v.layers[i]; if (!l) return null;
    const a = this.X(l.start), b = a + Math.max(3, this.dry(l) * this.pps), inn = Math.min(14, (b - a) * 0.22);
    if (l.id === sel) { const da = x - a, dbb = x - b; if (dbb > -inn && dbb < 26 && Math.abs(dbb) <= Math.abs(da)) return { l, z: 'r' }; if (da > -26 && da < inn) return { l, z: 'l' }; }
    return x > a - 8 && x < b + 8 ? { l, z: 'm' } : null;
  }
  down(e, cv) {
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; cv.setPointerCapture(e.pointerId); this.ptr.set(e.pointerId, { x, cx: e.clientX });
    if (this.ptr.size === 2) { if (this.g?.moved && this.g.l) this.o.end(); const [a, b] = [...this.ptr.values()]; this.g = { k: 'pinch', d: Math.max(30, Math.abs(a.x - b.x)) }; this.guide = null; return; }
    if (cv === this.top) this.g = y < RULER + 2 ? { k: 'seek' } : { k: 'mix', cx: e.clientX };
    else { const q = this.hit(x, y); this.g = q ? { k: 'clip', ...q, cx: e.clientX, s: { start: q.l.start, in: q.l.in, out: q.l.out }, r: (q.l.out - q.l.in) / Math.max(1e-6, this.dry(q.l)), pps: this.pps, moved: false } : { k: 'pan', cx: e.clientX }; }
    if (this.g.k === 'seek') this.o.seek(Math.max(0, this.T(x)));
  }
  move(e) {
    const p = this.ptr.get(e.pointerId); if (!p || !this.g) return; const dx0 = e.clientX - p.cx; p.x += dx0; p.cx = e.clientX; const g = this.g;
    if (g.k === 'pinch') { const [a, b] = [...this.ptr.values()]; if (!b) return; const d = Math.max(30, Math.abs(a.x - b.x)), m = (a.x + b.x) / 2; if (g.m != null) this.pan(g.m - m); this.zoom(d / g.d, m); g.d = d; g.m = m; this.draw(); return; }
    if (g.k === 'seek') { this.o.seek(Math.max(0, this.T(p.x))); return; }
    const dx = e.clientX - g.cx; if (!g.moved) { if (Math.abs(dx) < 5) return; g.moved = true; if (g.k === 'clip') { this.o.begin(); if (this.o.sel() !== g.l.id) this.o.select(g.l.id); } }
    if (g.k !== 'clip') { this.auto = false; this.pan(-dx0); this.draw(); return; }
    const l = g.l, dt = dx / g.pps, min = 0.01 * g.r, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    if (g.z === 'm') l.start = this.snap(l, Math.max(0, g.s.start + dt));
    else {
      const left = g.z === 'l'; let ds = dt * g.r;
      if (left) ds = Math.max(ds, -g.s.start * g.r); // never before zero
      if (left !== !!l.reverse) l.in = clamp(g.s.in + (left ? ds : -ds), 0, l.out - min); else l.out = clamp(g.s.out + (left ? -ds : ds), l.in + min, l.dur);
      if (left) l.start = Math.max(0, g.s.start + (l.reverse ? g.s.out - l.out : l.in - g.s.in) / g.r);
    }
    this.o.touch(); this.draw();
  }
  snap(l, t) {
    const d = this.dry(l), near = 7 / this.pps, spots = [0, this.o.cursor()]; for (const o of this.o.variant().layers) if (o !== l) spots.push(o.start, o.start + this.dry(o));
    let best = near, r = t; this.guide = null;
    for (const s of spots) { if (Math.abs(s - t) < best) { best = Math.abs(s - t); r = s; this.guide = s; } if (Math.abs(s - t - d) < best && s >= d) { best = Math.abs(s - t - d); r = s - d; this.guide = s; } }
    return r;
  }
  up(e) {
    if (!this.ptr.delete(e.pointerId)) return; const g = this.g; if (this.ptr.size) { this.g = g?.k === 'pinch' ? { k: 'none' } : g; return; } this.g = null; this.guide = null;
    if (g?.k === 'clip') { if (g.moved) this.o.end(); else if (e.type === 'pointerup') this.o.select(g.l.id, true); } else if (g?.k === 'mix' && !g.moved && e.type === 'pointerup') this.o.select('mix', true);
    this.draw();
  }
}
