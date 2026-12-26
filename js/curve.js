// Pitch and volume curves, drawn over the sound they shape.
import { h, fitCanvas, wave, colors, btn } from './ui.js';
// K: {min, max, flat, step, fmt, presets}, from model.js
export function curveEditor(K, label, get, set, src, g, color) {
  const H = 148, P = 15, cv = h('canvas', { class: 'curve', role: 'img', 'aria-label': label + ' curve' }), read = h('output'), del = btn('Remove point', () => { if (!canDel()) return; g.begin(); set(get().filter((_, i) => i !== act)); act = -1; g.touch(); g.end(); draw(); }, 'small');
  let act = -1, W = 0, d = false; const canDel = () => act > 0 && act < get().length - 1;
  const X = x => P + x * (W - 2 * P), Y = y => P + (1 - (y - K.min) / (K.max - K.min)) * (H - 2 * P);
  function draw() {
    W = cv.parentNode?.clientWidth || 0; if (!W) return; const c = fitCanvas(cv, W, H), C = colors(), pts = get();
    const s = src(); c.fillStyle = C.line; if (s) wave(c, s, X(0), X(1), H / 2, H / 2 - P);
    c.fillStyle = C.mute; c.globalAlpha = 0.5; if (K.flat != null) for (let x = X(0); x < X(1); x += 7) c.fillRect(x, Y(K.flat) - 0.5, 3, 1); c.globalAlpha = 1;
    c.beginPath(); pts.forEach((p, i) => c[i ? 'lineTo' : 'moveTo'](X(p.x), Y(p.y))); c.strokeStyle = C.ink; c.lineWidth = 2.5; c.lineJoin = 'round'; c.stroke();
    pts.forEach((p, i) => { c.beginPath(); c.arc(X(p.x), Y(p.y), i === act ? 10 : 7, 0, 7); c.fillStyle = color; c.fill(); c.stroke(); });
    read.textContent = act >= 0 && pts[act] ? `${K.fmt(pts[act].y)} at ${Math.round(pts[act].x * 100)} %` : 'Tap to add a point, drag to shape'; del.style.visibility = canDel() ? '' : 'hidden';
  }
  const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const val = (x, y) => { let v = K.min + (1 - (y - P) / (H - 2 * P)) * (K.max - K.min); if (K.flat != null && Math.abs(Y(v) - Y(K.flat)) < 5) v = K.flat; return { x: Math.min(1, Math.max(0, (x - P) / (W - 2 * P))), y: Math.min(K.max, Math.max(K.min, K.step ? Math.round(v / K.step) * K.step : v)) }; };
  cv.addEventListener('pointerdown', e => {
    cv.setPointerCapture(e.pointerId); const [x, y] = at(e), pts = get(); let best = 26, k = -1;
    pts.forEach((p, i) => { const q = Math.hypot(X(p.x) - x, Y(p.y) - y); if (q < best) { best = q; k = i; } });
    g.begin(); d = { x, y, moved: k < 0 };
    if (k < 0) { const p = val(x, y); k = pts.findIndex(q => q.x > p.x); if (k < 1) k = p.x <= 0 ? 1 : pts.length - 1; set([...pts.slice(0, k), p, ...pts.slice(k)]); g.touch(); }
    act = k; draw();
  });
  cv.addEventListener('pointermove', e => {
    if (!d) return; const [x, y] = at(e); if (!d.moved) { if (Math.hypot(x - d.x, y - d.y) < 4) return; d.moved = true; }
    const pts = get().slice(), p = val(x, y); p.x = act === 0 ? 0 : act === pts.length - 1 ? 1 : Math.min(pts[act + 1].x - 0.002, Math.max(pts[act - 1].x + 0.002, p.x)); pts[act] = p; set(pts); g.touch(); draw();
  });
  for (const k of ['pointerup', 'pointercancel']) cv.addEventListener(k, () => { if (d) { d = false; g.end(); } });
  const chips = h('div', { class: 'chips' }, Object.entries(K.presets).map(([n, p]) => h('button', { type: 'button', onclick: () => { g.begin(); set(p.map(([x, y]) => ({ x, y }))); act = -1; g.touch(); g.end(); draw(); } }, n)));
  const el = h('div', { class: 'curvebox' }, h('div', { class: 'cread' }, read, del), h('div', {}, cv), chips); new ResizeObserver(draw).observe(el); return { el, draw };
}
