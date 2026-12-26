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
