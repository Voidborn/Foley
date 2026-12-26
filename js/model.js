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
export const EFFECTS = {
  filter: { name: 'Filter', hint: 'Remove rumble or hiss', params: [
    P('lo', 'Low cut', 20, 4000, 100, v => v <= 21 ? 'Off' : hz(v), { log: 1 }), P('hi', 'High cut', 200, 20000, 20000, v => v >= 19900 ? 'Off' : hz(v), { log: 1 })] },
  distortion: { name: 'Distortion', hint: 'Grit, clipping, 8-bit crush', choice: { k: 'type', def: 'warm', opts: { warm: 'Warm', hard: 'Hard', crush: 'Crush' } }, params: [
    P('drive', 'Drive', 0, 1, 0.4, pct), P('tone', 'Tone', 500, 20000, 12000, hz, { log: 1 }), P('mix', 'Mix', 0, 1, 1, pct)] },
  compressor: { name: 'Compressor', hint: 'Even out, add punch', params: [
    P('threshold', 'Threshold', -48, 0, -20, db), P('ratio', 'Ratio', 1, 20, 4, v => v.toFixed(1) + ' : 1', { log: 1 }),
    P('attack', 'Attack', 0.1, 100, 8, ms, { log: 1 }), P('release', 'Release', 10, 800, 120, ms, { log: 1 }), P('makeup', 'Boost', 0, 24, 6, db)] },
  phaser: { name: 'Phaser', hint: 'Swirling, sci-fi movement', params: [
    P('rate', 'Speed', 0.05, 8, 0.6, v => v.toFixed(2) + ' Hz', { log: 1 }), P('depth', 'Depth', 0, 1, 0.7, pct), P('feedback', 'Feedback', 0, 0.92, 0.4, pct), P('mix', 'Mix', 0, 1, 1, pct)] },
  echo: { name: 'Echo', hint: 'Repeats that fade away', flag: { k: 'pingpong', n: 'Bounce left and right' }, params: [
    P('time', 'Time', 20, 1000, 180, ms, { log: 1 }), P('feedback', 'Repeats', 0, 0.9, 0.35, pct), P('tone', 'Tone', 500, 20000, 5000, hz, { log: 1 }), P('mix', 'Mix', 0, 1, 0.35, pct)] },
  reverb: { name: 'Reverb', hint: 'Put it in a room', params: [
    P('size', 'Room size', 0, 1, 0.4, pct), P('decay', 'Length', 0.1, 8, 1.2, v => v.toFixed(1) + ' s', { log: 1 }), P('tone', 'Tone', 500, 20000, 6000, hz, { log: 1 }),
    P('predelay', 'Pre-delay', 0, 150, 8, ms), P('mix', 'Mix', 0, 1, 0.3, pct)] }
};
const newFx = () => Object.entries(EFFECTS).map(([type, e]) => {
  const p = {}; for (const q of e.params) p[q.k] = q.def;
  if (e.choice) p[e.choice.k] = e.choice.def; if (e.flag) p[e.flag.k] = false;
  return { type, on: false, p };
});
const base = () => ({ gain: 0, semis: 0, pitch: flatCurve(0), vol: flatCurve(1), fx: newFx() });
export const newLayer = (clip, dur, o = {}) => ({ id: uid(), clip, dur, name: 'Layer', color: 0, start: 0, in: 0, out: dur, fadeIn: 0, fadeOut: 0, pan: 0, reverse: false, mute: false, solo: false, ...base(), ...o });
export const newVariant = () => ({ id: uid(), layers: [], master: { ...base(), pan: 0, fadeIn: 0, fadeOut: 0, normalize: false } });
export const newSound = name => ({ id: uid(), name, created: Date.now(), updated: Date.now(), variants: [newVariant()] });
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

export const CURVES = {
  pitch: { min: -24, max: 24, flat: 0, step: 0.5, fmt: semi, presets: {
    Flat: [[0, 0], [1, 0]], Rise: [[0, 0], [1, 12]], Fall: [[0, 0], [1, -12]], Drop: [[0, 12], [0.12, 0], [1, -5]], Zap: [[0, 24], [0.3, 2], [1, -20]],
    Bounce: [[0, -7], [0.25, 7], [1, 0]], Wobble: Array.from({ length: 13 }, (_, i) => [i / 12, i % 2 ? 2 : -2]) } },
  vol: { min: 0, max: 1, flat: 1, step: 0.01, fmt: pct, presets: {
    Flat: [[0, 1], [1, 1]], Pluck: [[0, 1], [0.15, 0.4], [1, 0]], 'Fade out': [[0, 1], [1, 0]], Swell: [[0, 0], [0.75, 1], [1, 0]], Rise: [[0, 0], [1, 1]],
    Gate: [[0, 1], [0.3, 1], [0.33, 0], [1, 0]], Tremble: Array.from({ length: 17 }, (_, i) => [i / 16, i % 2 ? 0.25 : 1]) } }
};
