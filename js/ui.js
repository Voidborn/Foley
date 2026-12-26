// Small building blocks for the interface.
export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v;
    else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(x => x != null && x !== false)); return e;
}
const I = {
  back: '<path d="M15 5l-7 7 7 7"/>', undo: '<path d="M9 5L4 10l5 5M4 10h10a6 6 0 010 12h-3" transform="translate(0 -2)"/>', redo: '<path d="M15 5l5 5-5 5M20 10H10a6 6 0 000 12h3" transform="translate(0 -2)"/>',
  share: '<path d="M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1"/>', more: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></g>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>', stop: '<rect x="6" y="6" width="12" height="12" fill="currentColor"/>', loop: '<path d="M17 3l3 3-3 3M4 11V9a3 3 0 013-3h13M7 21l-3-3 3-3M20 13v2a3 3 0 01-3 3H4"/>',
  import: '<path d="M12 3v12M8 11l4 4 4-4M4 17v4h16v-4"/>', plus: '<path d="M12 5v14M5 12h14"/>', on: '<path d="M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 010 6M19 6.5a8 8 0 010 11"/>', off: '<path d="M4 9v6h4l5 4V5L8 9zM17 9.5l5 5M22 9.5l-5 5"/>',
  pad: '<path d="M7 7h10a5 5 0 015 5v2.5a3 3 0 01-5.4 1.8L15.500 15h-7l-1.100 1.300A3 3 0 012 14.500V12a5 5 0 015-5zM8 9.500v3M6.500 11h3"/><circle cx="16" cy="11" r="1.200" fill="currentColor"/>', folder: '<path d="M3 6h6l2 2h10v11H3zM12 11v5M9.500 13.500h5"/>', paste: '<path d="M9 5H6v16h12V5h-3"/><path d="M9 3h6v4H9z"/>', curve: '<path d="M4 18C9 18 9 6 14 6"/><circle cx="4" cy="18" r="1.8" fill="currentColor"/><circle cx="14" cy="6" r="1.8" fill="currentColor"/><path d="M14 6l6 5"/><circle cx="20" cy="11" r="1.8" fill="currentColor"/>', down: '<path d="M6 9l6 6 6-6"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>'
};
export const icon = n => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = I[n]; return s; };
export const btn = (label, on, cls = '', ic) => h('button', { type: 'button', class: 'btn ' + cls, onclick: on }, ic && icon(ic), label);
export const ibtn = (ic, label, on, cls = '') => h('button', { type: 'button', class: 'ib ' + cls, 'aria-label': label, onclick: on }, icon(ic));

// Drag anywhere on the row to change a value; double tap puts it back.
export function slider({ n, min, max, def, fmt, log, step }, get, set, g) {
  const to = v => log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min), from = p => log ? min * Math.pow(max / min, p) : min + (max - min) * p;
  const round = v => { if (step) v = Math.round(v / step) * step; return Math.min(max, Math.max(min, v)); };
  const fill = h('i'), val = h('b'), mid = !log && min < 0 && max > 0 ? to(0) : 0;
  const el = h('div', { class: 'sl', role: 'slider', tabindex: '0', 'aria-label': n, 'aria-valuemin': String(min), 'aria-valuemax': String(max) }, fill, h('span', {}, n), val);
  const show = () => { const v = get(), p = Math.min(1, Math.max(0, to(v))), a = Math.min(p, mid), b = Math.max(p, mid); fill.style.left = a * 100 + '%'; fill.style.width = (b - a) * 100 + '%'; val.textContent = fmt(v); el.setAttribute('aria-valuenow', String(v)); el.setAttribute('aria-valuetext', fmt(v)); };
  let d = null, tap = 0;
  const put = v => { set(round(v)); show(); };
  el.addEventListener('pointerdown', e => { d = { x: e.clientX, p: to(get()), moved: false }; el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointermove', e => {
    if (!d) return; const dx = e.clientX - d.x;
    if (!d.moved) { if (Math.abs(dx) < 5) return; d.moved = true; d.x = e.clientX; g.begin(); el.classList.add('live'); return; }
    put(from(Math.min(1, Math.max(0, d.p + dx / el.clientWidth)))); g.touch();
  });
  const up = () => { if (!d) return; const m = d.moved; d = null; el.classList.remove('live'); if (m) { g.end(); return; } const t = performance.now(); if (t - tap < 350) { g.begin(); put(def); g.touch(); g.end(); tap = 0; } else tap = t; };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  el.addEventListener('keydown', e => { const k = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (!k) return; e.preventDefault(); g.begin(); put(step ? get() + k * step : from(Math.min(1, Math.max(0, to(get()) + k * 0.02)))); g.touch(); g.end(); });
  show(); el.refresh = show; return el;
}
export const toggle = (label, get, set) => { const b = h('button', { type: 'button', class: 'tg', role: 'switch', 'aria-checked': String(!!get()), onclick: () => { set(!get()); b.setAttribute('aria-checked', String(!!get())); } }, h('span', {}, label), h('i')); return b; };
export function segment(label, opts, get, set) {
  const w = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
  const draw = () => w.replaceChildren(...Object.entries(opts).map(([k, n]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(String(get()) === k), onclick: () => { set(k); draw(); } }, n))); draw(); return w;
}
export function sheet(title, build, { onclose, locked } = {}) {
  const d = h('dialog', { 'aria-label': title }), close = () => d.close();
  d.append(h('header', {}, h('h2', {}, title), !locked && ibtn('close', 'Close', close)), h('div', { class: 'body' }, build(close, d)));
  d.addEventListener('close', () => { d.remove(); onclose?.(); }); if (locked) d.addEventListener('cancel', e => e.preventDefault());
  else d.addEventListener('click', e => { if (e.target === d) close(); });
  document.body.append(d); d.showModal(); return { el: d, close };
}
export const menu = (title, items) => sheet(title, close => h('div', { class: 'menu' }, items.filter(Boolean).map(([n, f, cls]) => h('button', { type: 'button', class: cls || '', onclick: () => { close(); f(); } }, n))));
export const ask = (title, value, action, done, placeholder = '') => sheet(title, close => {
  const i = h('input', { type: 'text', value, placeholder, maxLength: 60, autocomplete: 'off', 'aria-label': 'Name', enterkeyhint: 'done' });
  setTimeout(() => { i.focus(); i.select(); }, 30);
  return h('form', { onsubmit: e => { e.preventDefault(); const v = i.value.trim() || placeholder; if (!v) return; close(); done(v); } }, i, h('button', { class: 'btn pri', type: 'submit' }, action));
});
let tt;
export function toast(msg, action, fn, ms = 5000) {
  document.querySelector('.toast')?.remove(); clearTimeout(tt);
  const t = h('div', { class: 'toast', role: 'status', onclick: () => t.remove() }, h('span', {}, msg), action && h('button', { type: 'button', onclick: () => { t.remove(); fn(); } }, action));
  document.body.append(t); if (ms) tt = setTimeout(() => t.remove(), ms);
}
export function fitCanvas(cv, w, hgt) { const r = Math.min(3, devicePixelRatio || 1), W = Math.round(w * r), H = Math.round(hgt * r); if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; cv.style.width = w + 'px'; cv.style.height = hgt + 'px'; } const c = cv.getContext('2d'); c.setTransform(r, 0, 0, r, 0, 0); c.clearRect(0, 0, w, hgt); return c; }
export const LEADER = ['#f0b323', '#4f9bd9', '#e56b8a', '#52b073', '#ef7f3c', '#9a83dc', '#35b0b0', '#c9a27a'];
let pal; export const colors = () => pal ??= (s => Object.fromEntries(['desk', 'panel', 'ink', 'mute', 'line', 'rec'].map(k => [k, s.getPropertyValue('--' + k).trim()])))(getComputedStyle(document.documentElement));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { pal = null; dispatchEvent(new Event('recolor')); });
// draws min/max pairs between x0 and x1, clipped to the visible part
export function wave(c, pk, x0, x1, mid, amp, from = 0, to = 1, vis = [0, 1e9]) {
  const n = pk.length / 2, w = x1 - x0; if (w <= 0) return; c.beginPath();
  const a = Math.max(x0, vis[0]), b = Math.min(x1, vis[1]), sh = v => Math.sign(v) * Math.min(1, Math.abs(v)) ** 0.7;
  for (let x = a; x < b; x += 1.5) {
    const i = Math.floor((from + (to - from) * (x - x0) / w) * n), j = Math.max(i + 1, Math.ceil((from + (to - from) * (x + 1.5 - x0) / w) * n)); let lo = 0, hi = 0;
    for (let k = i; k < j && k < n; k++) { if (pk[2 * k] < lo) lo = pk[2 * k]; if (pk[2 * k + 1] > hi) hi = pk[2 * k + 1]; }
    const t = mid - Math.max(0.5, sh(hi) * amp), u = mid + Math.max(0.5, sh(-lo) * amp); c.rect(x, t, 1.1, u - t);
  }
  c.fill();
}
