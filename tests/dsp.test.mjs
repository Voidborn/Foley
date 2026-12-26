// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { SR, FX, renderSource, renderLayer, mixdown, limit, resample, wav } from '../js/dsp.js';

const sine = (f, s, a = 0.5, sr = SR) => Float32Array.from({ length: Math.round(s * sr) }, (_, i) => a * Math.sin(2 * Math.PI * f * i / sr));
const rms = (d, a = 0, b = d.length) => { let s = 0; for (let i = a; i < b; i++) s += d[i] * d[i]; return Math.sqrt(s / (b - a)); };
const peak = d => d.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const freq = (d, a, b) => { let c = 0; for (let i = a + 1; i < b; i++) if (d[i - 1] < 0 && d[i] >= 0) c++; return c / ((b - a) / SR); };
const tone = (d, f) => { let c = 0, s = 0; for (let i = 0; i < d.length; i++) { c += d[i] * Math.cos(2 * Math.PI * f * i / SR); s += d[i] * Math.sin(2 * Math.PI * f * i / SR); } return 2 * Math.hypot(c, s) / d.length; };
const clean = chs => chs.every(d => d.every(Number.isFinite));
const flat = { pitch: [{ x: 0, y: 0 }, { x: 1, y: 0 }], vol: [{ x: 0, y: 1 }, { x: 1, y: 1 }] };
const clip = d => ({ sr: SR, ch: [d] });

test('an untouched layer keeps its samples', () => {
  const s = sine(440, 0.5), [L, R] = renderSource(clip(s), flat);
  assert.equal(L.length, s.length);
  for (let i = 100; i < s.length - 100; i++) { assert.ok(Math.abs(L[i] - s[i]) < 1e-6); assert.ok(Math.abs(R[i] - s[i]) < 1e-6); }
});
test('pitch up an octave halves the length and doubles the frequency', () => {
  const [L] = renderSource(clip(sine(440, 1)), { ...flat, semis: 12 });
  assert.ok(Math.abs(L.length - SR / 2) < 20); assert.ok(Math.abs(freq(L, 1000, 23000) - 880) < 4);
  assert.ok(Math.abs(rms(L, 1000, 23000) - 0.3535) < 0.005);
});
test('pitching up does not alias', () => {
  const [L] = renderSource(clip(sine(18000, 1)), { ...flat, semis: 12 }); // would land at 36 kHz
  assert.ok(rms(L, 1000, 23000) < 0.01);
});
test('a pitch curve bends the sound over time', () => {
  const [L] = renderSource(clip(sine(440, 1)), { ...flat, pitch: [{ x: 0, y: 0 }, { x: 1, y: -12 }] });
  assert.ok(freq(L, 200, 4000) > 400); assert.ok(freq(L, L.length - 5000, L.length - 200) < 250); assert.ok(L.length > SR);
});
test('volume curve, fades, reverse and trim', () => {
  const ones = new Float32Array(SR).fill(0.5);
  let [L] = renderSource(clip(ones), { ...flat, vol: [{ x: 0, y: 1 }, { x: 1, y: 0 }] });
  assert.ok(Math.abs(L[SR / 2] - 0.25) < 0.001);
  [L] = renderSource(clip(ones), { ...flat, fadeIn: 0.5 }); assert.ok(L[100] < 0.01 && L[SR - 200] > 0.49);
  const ramp = Float32Array.from({ length: SR }, (_, i) => i / SR);
  [L] = renderSource(clip(ramp), { ...flat, reverse: true }); assert.ok(L[200] > 0.98 && L[SR - 200] < 0.02);
  [L] = renderSource(clip(ramp), { ...flat, in: 0.5, out: 0.75 }); assert.equal(L.length, SR / 4); assert.ok(Math.abs(L[SR / 8] - 0.625) < 0.001);
});
test('44.1 kHz recordings play at the right pitch', () => {
  const [L] = renderSource({ sr: 44100, ch: [sine(440, 1, 0.5, 44100)] }, flat);
  assert.ok(Math.abs(L.length - SR) < 20); assert.ok(Math.abs(freq(L, 1000, 47000) - 440) < 2);
});
test('filter cuts what it should', () => {
  const lo = [sine(50, 1), sine(50, 1)], hi = [sine(1000, 1), sine(1000, 1)];
  FX.filter(lo, { lo: 200, hi: 20000 }); FX.filter(hi, { lo: 200, hi: 20000 });
  assert.ok(rms(lo[0], 10000) < 0.01); assert.ok(rms(hi[0], 10000) > 0.34);
});
test('distortion adds harmonics, keeps the peak and does not alias', () => {
  for (const type of ['warm', 'hard']) {
    const d = [sine(5000, 1), sine(5000, 1)]; FX.distortion(d, { type, drive: 0.6, tone: 20000, mix: 1 });
    assert.ok(tone(d[0], 15000) > 0.03, type); assert.ok(Math.abs(peak(d[0]) - 0.5) < 0.01);
    assert.ok(tone(d[0], 13000) < 0.006, type + ' alias ' + tone(d[0], 13000)); // 7th harmonic folded: 48-35
  }
  const c = [sine(300, 1), sine(300, 1)]; FX.distortion(c, { type: 'crush', drive: 0.7, tone: 20000, mix: 1 });
  assert.ok(new Set(c[0]).size < 40); assert.ok(clean(c));
});
test('compressor narrows loud and quiet', () => {
  const d = [sine(200, 1, 0.8), sine(200, 1, 0.8)]; FX.compressor(d, { threshold: -20, ratio: 4, attack: 1, release: 100, makeup: 0 });
  const down = 20 * Math.log10(rms(d[0], 24000) / (0.8 * Math.SQRT1_2)); assert.ok(down < -10 && down > -15, String(down));
  const q = [sine(200, 1, 0.05), sine(200, 1, 0.05)]; FX.compressor(q, { threshold: -20, ratio: 4, attack: 1, release: 100, makeup: 0 });
  assert.ok(Math.abs(rms(q[0]) - 0.05 * Math.SQRT1_2) < 0.001);
});
test('echo repeats after its time', () => {
  const d = [new Float32Array(SR), new Float32Array(SR)]; d[0][0] = d[1][0] = 1;
  FX.echo(d, { time: 250, feedback: 0.5, tone: 20000, mix: 0.5, pingpong: false });
  assert.equal(d[0][12000], 0.5); assert.ok(peak(d[0].subarray(23990, 24020)) > 0.1); assert.equal(d[0][6000], 0);
});
test('reverb rings for about its decay time and stays stable', () => {
  for (const decay of [0.3, 2, 8]) for (const size of [0, 1]) {
    const n = Math.round(SR * decay * 1.5), d = [new Float32Array(n), new Float32Array(n)]; d[0][0] = d[1][0] = 1;
    FX.reverb(d, { size, decay, tone: 18000, predelay: 0, mix: 1 }); assert.ok(clean(d));
    const w = 2400, a = Math.round(SR * 0.15 * (decay > 1 ? 1 : 0.6)), b = a + Math.round(SR * decay / 2);
    const drop = 20 * Math.log10(rms(d[0], b, b + w) / rms(d[0], a, a + w)); assert.ok(drop < -20 && drop > -48, `${decay}s size ${size}: ${drop} dB over half the decay`);
  }
});
test('reverb and phaser keep a sensible level', () => {
  const noise = () => Float32Array.from({ length: SR }, () => Math.random() * 0.4 - 0.2);
  for (const [k, p] of [['reverb', { size: 0.5, decay: 1.5, tone: 8000, predelay: 10, mix: 0.4 }], ['reverb', { size: 0.5, decay: 6, tone: 8000, predelay: 10, mix: 1 }], ['phaser', { rate: 0.5, depth: 0.7, feedback: 0.9, mix: 1 }]]) {
    const d = [noise(), noise()], a = rms(d[0]); FX[k](d, p); const c = 20 * Math.log10(rms(d[0]) / a); assert.ok(c > -8 && c < 6, `${k} ${c} dB`); assert.ok(clean(d));
  }
});
test('the limiter holds the ceiling', () => {
  const d = [sine(100, 1, 3), sine(3000, 1, 2)]; d[0][20000] = 9; limit(d, -1);
  const c = Math.pow(10, -1 / 20); assert.ok(peak(d[0]) <= c + 1e-6 && peak(d[1]) <= c + 1e-6);
});
test('mix places layers in time and applies the whole-sound settings', () => {
  const l = renderLayer(clip(sine(440, 0.1)), { ...flat, fx: [] });
  const m = mixdown([{ chs: l.chs, start: 0 }, { chs: l.chs, start: 0.5 }], { ...flat, fx: [] });
  assert.ok(Math.abs(m.chs[0].length - 0.6 * SR) < 3); assert.ok(peak(m.chs[0].subarray(8000, 20000)) === 0); assert.ok(rms(m.chs[0], 25000, 28000) > 0.3);
  assert.ok(Math.abs(mixdown([{ chs: l.chs, start: 0 }], { ...flat, fx: [], normalize: true }).peak + 1) < 0.05);
  assert.ok(clean(mixdown([], { ...flat, fx: [] }).chs));
});
test('wav files are well formed', () => {
  const s = resample([sine(440, 1)], SR, 44100); assert.equal(s[0].length, 44100);
  for (const depth of [16, 24, 32]) {
    const b = wav([s[0], s[0]], 44100, depth), v = new DataView(b);
    assert.equal(b.byteLength, 44 + 44100 * 2 * depth / 8); assert.equal(v.getUint32(24, true), 44100); assert.equal(v.getUint16(34, true), depth); assert.equal(v.getUint32(4, true), b.byteLength - 8);
  }
});
test('speed: 5 s layer with every effect', () => {
  const t = performance.now(), n = Float32Array.from({ length: SR * 5 }, () => Math.random() - 0.5);
  renderLayer(clip(n), { ...flat, semis: 3, fx: [['filter', { lo: 100, hi: 9000 }], ['distortion', { type: 'warm', drive: 0.5, tone: 9000, mix: 1 }], ['compressor', { threshold: -20, ratio: 4, attack: 5, release: 100 }], ['phaser', { rate: 1, depth: 0.5, feedback: 0.3, mix: 1 }], ['echo', { time: 200, feedback: 0.4, tone: 5000, mix: 0.4 }], ['reverb', { size: 0.5, decay: 2, tone: 6000, mix: 0.4 }]].map(([type, p]) => ({ type, on: true, p })) });
  console.log(`   ${Math.round(performance.now() - t)} ms`);
});

/* ---------- EQ and automation ---------- */
import { eqResponse } from '../js/dsp.js';
import { EFFECTS, toPos, upgrade, newSound, newLayer } from '../js/model.js';
const defs = t => Object.fromEntries(EFFECTS[t].params.map(q => [q.k, q.def]));
const pos = (t, k, v) => toPos(EFFECTS[t].params.find(q => q.k === k), v);
const through = (d, f) => renderLayer(clip(d), { ...flat, fx: [{ on: true, auto: {}, ...f }] }).chs[0];
const dBat = (f, p) => 20 * Math.log10(rms(through(sine(f, 0.5, 0.1), { type: 'eq', p }), 8000, 20000) / (0.1 * Math.SQRT1_2));
test('EQ does what its graph shows', () => {
  const p = { ...defs('eq'), g1: 9, g2: -12, g3: 6, g4: -9, q: 2 };
  for (const f of [50, 120, 400, 1000, 3000, 8000, 15000]) assert.ok(Math.abs(dBat(f, p) - eqResponse(p, f)) < 0.3, `${f} Hz: ${dBat(f, p)} vs ${eqResponse(p, f)}`);
  assert.ok(Math.abs(eqResponse(p, 400) + 12) < 1.5); assert.ok(Math.abs(dBat(1000, defs('eq'))) < 0.01);
});
test('a filter sweep opens over time and stays calm with full resonance', () => {
  const n = Float32Array.from({ length: SR }, () => Math.random() * 0.4 - 0.2), auto = { hi: [{ x: 0, y: pos('filter', 'hi', 200) }, { x: 1, y: 1 }] };
  const o = through(n, { type: 'filter', p: { ...defs('filter'), lo: 20 }, auto }); assert.ok(rms(o, 1000, 6000) < rms(o, 40000, 47000) * 0.3);
  const r = through(n, { type: 'filter', p: { ...defs('filter'), lo: 20, reso: 1 }, auto: { hi: Array.from({ length: 41 }, (_, i) => ({ x: i / 40, y: i % 2 })) } }); assert.ok(clean([r]) && peak(r) < 4, String(peak(r)));
});
test('a flat curve sounds the same as the fixed setting, for every effect', () => {
  const n = Float32Array.from({ length: SR / 2 }, (_, i) => (Math.random() * 0.4 - 0.2) * Math.exp(-i / 9000));
  for (const [type, e] of Object.entries(EFFECTS)) for (const kind of e.choice ? Object.keys(e.choice.opts) : ['']) for (const q of e.params.filter(q => q.auto)) {
    const p = { ...defs(type), ...(type === 'filter' && { hi: 5000 }), ...(kind && { type: kind }) }, y = toPos(q, p[q.k]), a = through(n, { type, p }), b = through(n, { type, p: { ...p, [q.k]: q.min }, auto: { [q.k]: [{ x: 0, y }, { x: 1, y }] } });
    let m = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) m = Math.max(m, Math.abs(a[i] - b[i])); assert.ok(m < 0.004, `${type} ${kind} ${q.k}: ${m}`);
  }
});
test('every curve can swing over its full range without blowing up', () => {
  const n = Float32Array.from({ length: SR / 2 }, () => Math.random() - 0.5);
  for (const [type, e] of Object.entries(EFFECTS)) for (const q of e.params.filter(q => q.auto)) { const o = through(n, { type, p: { ...defs(type), ...(e.choice && { type: 'warm' }) }, auto: { [q.k]: [0, 1, 0, 1].map((y, i) => ({ x: i / 3, y })) } }); assert.ok(clean([o]) && peak(o) < 12, `${type} ${q.k} ${peak(o)}`); }
});
test('sounds from the first version keep their settings and gain the new effects', () => {
  const s = newSound('old'), v = s.variants[0]; v.layers.push(newLayer('c', 1)); for (const t of [v.master, v.layers[0]]) { t.fx = t.fx.filter(f => f.type !== 'eq').reverse(); for (const f of t.fx) { delete f.auto; delete f.p.reso; } } v.layers[0].fx[0].p.mix = 0.77; const first = v.layers[0].fx[0].type;
  upgrade(s); const fx = v.layers[0].fx; assert.equal(fx.length, 7); assert.equal(fx[0].type, first); assert.equal(fx[0].p.mix, 0.77); assert.ok(fx.every(f => f.auto)); assert.equal(fx.find(f => f.type === 'filter').p.reso, 0); assert.equal(JSON.stringify(upgrade(JSON.parse(JSON.stringify(s)))), JSON.stringify(s));
});
