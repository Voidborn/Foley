// What a sound is made of, and the settings the interface offers.
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);
export const clone = o => JSON.parse(JSON.stringify(o));
const flatCurve = y => [{ x: 0, y }, { x: 1, y }];

const hz = v => v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + ' kHz' : Math.round(v) + ' Hz';
const ms = v => v >= 1000 ? (v / 1000).toFixed(2) + ' s' : (v < 10 ? v.toFixed(1) : Math.round(v)) + ' ms';
const pct = v => Math.round(v * 100) + ' %';
export const db = v => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(1) + ' dB';
export const semi = v => (v > 0 ? '+' : v < 0 ? '−' : '') + (Math.round(Math.abs(v) * 10) / 10) + ' st';
export const secs = v => v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';

const P = (k, n, min, max, def, fmt, o = {}) => ({ k, n, min, max, def, fmt, ...o });
// where a setting sits on its scale (0 to 1), and back; curves are stored that way
export const toPos = (q, v) => q.log ? Math.log(v / q.min) / Math.log(q.max / q.min) : (v - q.min) / (q.max - q.min);
export const toValue = (q, x) => q.log ? q.min * Math.pow(q.max / q.min, x) : q.min + (q.max - q.min) * x;
const A = { auto: 1 }, L = { log: 1 }, AL = { auto: 1, log: 1 }; // auto: can follow a curve
export const EFFECTS = {
  filter: { name: 'Filter', hint: 'Low cut, high cut, sweeps', params: [
    P('lo', 'Low cut', 20, 8000, 100, v => v <= 21 ? 'Off' : hz(v), AL), P('hi', 'High cut', 100, 20000, 20000, v => v >= 19900 ? 'Off' : hz(v), AL), P('reso', 'Resonance', 0, 1, 0, pct, A)] },
  eq: { name: 'EQ', hint: 'Boost or cut parts of the sound', params: [
    P('g1', 'Bass', -18, 18, 0, db, A), P('f1', 'Bass frequency', 40, 500, 120, hz, AL), P('g2', 'Low mids', -18, 18, 0, db, A), P('f2', 'Low mids frequency', 100, 2000, 400, hz, AL),
    P('g3', 'High mids', -18, 18, 0, db, A), P('f3', 'High mids frequency', 800, 12000, 3000, hz, AL), P('g4', 'Treble', -18, 18, 0, db, A), P('f4', 'Treble frequency', 2000, 16000, 8000, hz, AL), P('q', 'Focus of the mids', 0.4, 8, 1, v => v.toFixed(1), AL)] },
  distortion: { name: 'Distortion', hint: 'Grit, clipping, 8-bit crush', choice: { k: 'type', def: 'warm', opts: { warm: 'Warm', hard: 'Hard', crush: 'Crush' } }, params: [
    P('drive', 'Drive', 0, 1, 0.4, pct, A), P('tone', 'Tone', 500, 20000, 12000, hz, AL), P('mix', 'Mix', 0, 1, 1, pct, A)] },
  compressor: { name: 'Compressor', hint: 'Even out, add punch', params: [
    P('threshold', 'Threshold', -48, 0, -20, db, A), P('ratio', 'Ratio', 1, 20, 4, v => v.toFixed(1) + ' : 1', AL),
    P('attack', 'Attack', 0.1, 100, 8, ms, L), P('release', 'Release', 10, 800, 120, ms, L), P('makeup', 'Boost', 0, 24, 6, db, A)] },
  phaser: { name: 'Phaser', hint: 'Swirling, sci-fi movement', params: [
    P('rate', 'Speed', 0.05, 8, 0.6, v => v.toFixed(2) + ' Hz', AL), P('depth', 'Depth', 0, 1, 0.7, pct, A), P('feedback', 'Feedback', 0, 0.92, 0.4, pct, A), P('mix', 'Mix', 0, 1, 1, pct, A)] },
  echo: { name: 'Echo', hint: 'Repeats that fade away', flag: { k: 'pingpong', n: 'Bounce left and right' }, params: [
    P('time', 'Time', 20, 1000, 180, ms, L), P('feedback', 'Repeats', 0, 0.9, 0.35, pct, A), P('tone', 'Tone', 500, 20000, 5000, hz, AL), P('mix', 'Mix', 0, 1, 0.35, pct, A)] },
  reverb: { name: 'Reverb', hint: 'Put it in a room', params: [
    P('size', 'Room size', 0, 1, 0.4, pct), P('decay', 'Length', 0.1, 8, 1.2, v => v.toFixed(1) + ' s', L), P('tone', 'Tone', 500, 20000, 6000, hz, AL),
    P('predelay', 'Pre-delay', 0, 150, 8, ms), P('mix', 'Mix', 0, 1, 0.3, pct, A)] }
};
const newFx = () => Object.entries(EFFECTS).map(([type, e]) => {
  const p = {}; for (const q of e.params) p[q.k] = q.def;
  if (e.choice) p[e.choice.k] = e.choice.def; if (e.flag) p[e.flag.k] = false;
  return { type, on: false, p, auto: {} };
});
const base = () => ({ gain: 0, semis: 0, pitch: flatCurve(0), vol: flatCurve(1), fx: newFx() });
export const newLayer = (clip, dur, o = {}) => ({ id: uid(), clip, dur, name: 'Layer', color: 0, start: 0, in: 0, out: dur, fadeIn: 0, fadeOut: 0, pan: 0, clean: 0, reverse: false, mute: false, solo: false, ...base(), ...o });
export const newVariant = () => ({ id: uid(), layers: [], master: { ...base(), pan: 0, fadeIn: 0, fadeOut: 0, normalize: false } });
export const newSound = name => ({ id: uid(), name, created: Date.now(), updated: Date.now(), variants: [newVariant()] });
export function upgrade(s) { // sounds saved by an older version get the effects and settings added since
  for (const v of s.variants) for (const t of [v.master, ...v.layers]) {
    t.pan ??= 0; if (t !== v.master) t.clean ??= 0; const fresh = newFx();
    for (const f of t.fx) { const n = fresh.find(x => x.type === f.type); if (n) f.p = { ...n.p, ...f.p }; f.auto ??= {}; }
    fresh.forEach((n, i) => { if (t.fx.some(f => f.type === n.type)) return; const before = i ? t.fx.findIndex(f => f.type === fresh[i - 1].type) : -1; t.fx.splice(before + 1, 0, n); });
  }
  return s;
}
export function copyVariant(v) { const c = clone(v); c.id = uid(); for (const l of c.layers) l.id = uid(); return c; }

export const VARY = { subtle: { n: 'Subtle', st: 0.7, db: 1, ms: 6 }, medium: { n: 'Medium', st: 2, db: 2, ms: 15 }, wild: { n: 'Wild', st: 6, db: 5, ms: 60 } };
export function vary(v, amount) { // random pitch, volume and timing for each layer
  const a = VARY[amount], c = copyVariant(v), r = m => (Math.random() * 2 - 1) * m;
  const all = r(a.st * 0.7); // the layers move together, plus a little each
  for (const l of c.layers) {
    l.semis = Math.max(-24, Math.min(24, Math.round((l.semis + all + r(a.st * 0.4)) * 10) / 10));
    l.gain = Math.max(-40, Math.min(36, Math.round((l.gain + r(a.db)) * 10) / 10));
    l.start = Math.max(0, l.start + r(a.ms / 1000));
  }
  const m = Math.min(...c.layers.map(l => l.start)); // keep the attack where it was
  const m0 = Math.min(...v.layers.map(l => l.start));
  if (c.layers.length) for (const l of c.layers) l.start += m0 - m;
  return c;
}
export const slug = s => s.normalize('NFKD').replace(/[ßẞ]/g, 'ss').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'sound';
export const fileName = (s, i) => `${slug(s.name)}_${String(i + 1).padStart(2, '0')}`;

// curves for effect settings: y is the position on the setting's scale
export const paramCurve = q => ({ min: 0, max: 1, flat: null, step: 0, fmt: y => q.fmt(toValue(q, y)), presets: {
  Rise: [[0, 0.1], [1, 0.9]], Fall: [[0, 0.9], [1, 0.1]], Peak: [[0, 0.15], [0.4, 0.9], [1, 0.15]], Dip: [[0, 0.9], [0.4, 0.15], [1, 0.9]], Snap: [[0, 0.95], [0.15, 0.3], [1, 0.1]], Wobble: Array.from({ length: 13 }, (_, i) => [i / 12, i % 2 ? 0.75 : 0.35]) } });
export const CURVES = {
  pitch: { min: -24, max: 24, flat: 0, step: 0.5, fmt: semi, presets: {
    Flat: [[0, 0], [1, 0]], Rise: [[0, 0], [1, 12]], Fall: [[0, 0], [1, -12]], Drop: [[0, 12], [0.12, 0], [1, -5]], Zap: [[0, 24], [0.3, 2], [1, -20]],
    Bounce: [[0, -7], [0.25, 7], [1, 0]], Wobble: Array.from({ length: 13 }, (_, i) => [i / 12, i % 2 ? 2 : -2]) } },
  vol: { min: 0, max: 1, flat: 1, step: 0.01, fmt: pct, presets: {
    Flat: [[0, 1], [1, 1]], Pluck: [[0, 1], [0.15, 0.4], [1, 0]], 'Fade out': [[0, 1], [1, 0]], Swell: [[0, 0], [0.75, 1], [1, 0]], Rise: [[0, 0], [1, 1]],
    Gate: [[0, 1], [0.3, 1], [0.33, 0], [1, 0]], Tremble: Array.from({ length: 17 }, (_, i) => [i / 16, i % 2 ? 0.25 : 1]) } }
};
