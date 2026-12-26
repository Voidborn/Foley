import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanClip } from '../js/clean.js';
import { trimSilence } from '../js/dsp.js';
import '../js/vendor/ogg-encoder.js';
const sr = 48000, rms = (d, a, b) => { let s = 0; for (let i = a; i < b; i++) s += d[i] * d[i]; return Math.sqrt(s / (b - a)); }, dB = x => 20 * Math.log10(x);
let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 * 2 - 1;
const hits = Float32Array.from({ length: sr * 2 }, (_, i) => { let v = 0; for (const [t, f] of [[0.5, 220], [1.2, 1500]]) { const k = i - t * sr; if (k >= 0) v += 0.4 * Math.exp(-k / sr / 0.08) * Math.sin(2 * Math.PI * f * k / sr); } return v; });
let z = 0; const noise = Float32Array.from({ length: sr * 2 }, () => (z += 0.3 * (rnd() - z)) * 0.03);
test('noise removal quiets the gaps and keeps the hits', () => {
  const mix = hits.map((v, i) => v + noise[i]), t = performance.now(), [o] = cleanClip({ sr, ch: [mix] }); console.log(`   ${Math.round(performance.now() - t)} ms for 2 s`);
  assert.equal(o.length, mix.length); const gap = dB(rms(o, 4800, 21600) / rms(mix, 4800, 21600)); assert.ok(gap < -24, `gap ${gap} dB`);
  for (const t of [0.5, 1.2]) { const a = t * sr, b = a + 4800, err = o.map((v, i) => v - hits[i]); assert.ok(dB(rms(err, a, b) / rms(hits, a, b)) < -20, 'the hit changed'); assert.ok(Math.abs(dB(rms(o, a, a + 480) / rms(mix, a, a + 480))) < 0.5, 'the attack changed'); }
});
test('stereo stays in place, clean takes and silence pass', () => {
  const L = hits.map((v, i) => v + noise[i]), R = hits.map((v, i) => v * 0.25 + noise[sr * 2 - 1 - i]), [a, b] = cleanClip({ sr, ch: [L, R] });
  assert.ok(Math.abs(dB(rms(b, 24000, 28800) / rms(a, 24000, 28800)) + 12) < 0.6);
  assert.ok(cleanClip({ sr, ch: [new Float32Array(5000)] })[0].every(v => v === 0)); assert.equal(cleanClip({ sr, ch: [new Float32Array(100).fill(0.1)] })[0].length, 100);
});
test('export starts at the attack', () => {
  const d = new Float32Array(sr); for (let i = 9600; i < 19200; i++) d[i] = 0.5 * Math.sin((i - 9600) / 10); const [o] = trimSilence([d, d]);
  assert.ok(o.length < 9600 + 600 && o.length > 9600); assert.ok(o.findIndex(v => Math.abs(v) > 0.1) < 60); assert.equal(trimSilence([new Float32Array(50)])[0].length, 50);
});
test('OGG files are real Vorbis', async () => {
  const e = await WasmMediaEncoder.createEncoder('audio/ogg', readFileSync(new URL('../js/vendor/ogg.wasm', import.meta.url))); e.configure({ sampleRate: sr, channels: 1, vbrQuality: 5 });
  const b = Buffer.concat([Buffer.from(e.encode([hits])), Buffer.from(e.finalize())]); assert.equal(b.subarray(0, 4).toString(), 'OggS'); assert.equal(b.subarray(29, 35).toString(), 'vorbis'); assert.ok(b.length < hits.length * 2 / 5);
});
