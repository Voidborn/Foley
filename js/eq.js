// The EQ as a graph: drag a point sideways for frequency, up and down for boost or cut.
import { h, fitCanvas, colors } from './ui.js';
import { EFFECTS } from './model.js';
import { eqResponse } from './dsp.js';
export function eqGraph(f, g, color, changed) {
  const H = 150, R = 18, cv = h('canvas', { class: 'curve', role: 'img', 'aria-label': 'EQ curve' }), Q = Object.fromEntries(EFFECTS.eq.params.map(q => [q.k, q])), bands = [1, 2, 3, 4]; let W = 0, act = 0;
  const X = v => Math.log(v / 25) / Math.log(800) * W, Y = d => H / 2 - d / R * (H / 2 - 14), F = x => 25 * Math.pow(800, x / W), clamp = (q, v) => Math.min(q.max, Math.max(q.min, v));
  function draw() {
    W = cv.parentNode?.clientWidth || 0; if (!W) return; const c = fitCanvas(cv, W, H), C = colors(); c.font = '500 13px Barlow, system-ui'; c.textAlign = 'center';
    for (const [v, n] of [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k']]) { c.fillStyle = C.line; c.fillRect(X(v), 0, 1, H - 17); c.fillStyle = C.mute; c.fillText(n, X(v), H - 4); }
    c.fillStyle = C.mute; c.fillRect(0, Y(0), W, 1);
    c.beginPath(); for (let x = 0; x <= W; x += 2) c.lineTo(x, Math.max(2, Math.min(H - 2, Y(eqResponse(f.p, F(x)))))); c.strokeStyle = C.ink; c.lineWidth = 2.5; c.stroke();
    for (const b of bands) { c.beginPath(); c.arc(X(f.p['f' + b]), Y(f.p['g' + b]), b === act ? 11 : 9, 0, 7); c.fillStyle = color; c.fill(); c.stroke(); }
  }
  const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }; let d = null;
  cv.addEventListener('pointerdown', e => { const [x, y] = at(e); let best = 40; act = 0; for (const b of bands) { const q = Math.hypot(X(f.p['f' + b]) - x, Y(f.p['g' + b]) - y); if (q < best) { best = q; act = b; } } if (!act) return; cv.setPointerCapture(e.pointerId); d = { x: x - X(f.p['f' + act]), y: y - Y(f.p['g' + act]) }; g.begin(); draw(); });
  cv.addEventListener('pointermove', e => { if (!d) return; const [x, y] = at(e), fk = 'f' + act, gk = 'g' + act; if (!f.auto[fk]) f.p[fk] = clamp(Q[fk], F(x - d.x)); if (!f.auto[gk]) { const v = (H / 2 - (y - d.y)) / (H / 2 - 14) * R; f.p[gk] = clamp(Q[gk], Math.abs(v) < 0.6 ? 0 : v); } draw(); changed(); g.touch(); });
  for (const k of ['pointerup', 'pointercancel']) cv.addEventListener(k, () => { if (d) { d = null; act = 0; g.end(); draw(); } });
  const el = h('div', {}, cv); new ResizeObserver(draw).observe(el); return { el, draw };
}
