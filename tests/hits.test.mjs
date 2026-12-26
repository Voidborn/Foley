import test from 'node:test';
import assert from 'node:assert/strict';
import { findHits } from '../js/hits.js';
const sr = 48000;
let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 * 2 - 1;
const take = (len, hits, noise) => { // hits: [time, level, ring time, frequency]
  const d = new Float32Array(len * sr); for (let i = 0; i < d.length; i++) d[i] = rnd() * noise;
  for (const [t, a, r, f] of hits) for (let i = Math.round(t * sr), k = 0; i < d.length && k < r * 8 * sr; i++, k++) d[i] += a * Math.exp(-k / sr / r) * Math.sin(2 * Math.PI * f * k / sr + 1);
  return d;
};
const check = (name, len, hits, noise, sens) => test(name, () => {
  const h = findHits([take(len, hits, noise)], sr, 0, len, sens);
  assert.equal(h.length, hits.length, JSON.stringify(h));
  h.forEach((x, i) => { assert.ok(x.in <= hits[i][0] + 0.001 && x.in > hits[i][0] - 0.03, `hit ${i} starts at ${x.in}`); if (i) assert.ok(x.in >= h[i - 1].out - 1e-6); assert.ok(x.out > hits[i][0] + 0.02); });
});
const five = l => l.map((a, i) => [0.4 + i * 0.7, a, 0.05, 180]);
check('five even knocks', 4, five([0.5, 0.5, 0.5, 0.5, 0.5]), 0.001);
check('uneven knocks in a noisy room', 4, five([0.5, 0.2, 0.35, 0.15, 0.5]), 0.012);
check('quiet phone recording', 4, five([0.05, 0.03, 0.04, 0.05, 0.03]), 0.0008);
check('long ringing metal, overlapping', 4, [[0.3, 0.5, 0.4, 900], [1.1, 0.5, 0.4, 900], [1.9, 0.45, 0.4, 900], [2.7, 0.5, 0.4, 900]], 0.001);
check('low thuds are not cut into waves', 3, [[0.3, 0.6, 0.2, 45], [1.5, 0.6, 0.2, 45]], 0.001);
check('quick footsteps', 2, [[0.2, 0.4, 0.02, 300], [0.42, 0.35, 0.02, 300], [0.64, 0.4, 0.02, 300], [0.86, 0.38, 0.02, 300]], 0.002);
check('a single hit stays one', 2, [[0.5, 0.5, 0.3, 250]], 0.002);
test('silence and pure noise give no split', () => {
  assert.equal(findHits([new Float32Array(sr)], sr, 0, 1).length, 0);
  assert.ok(findHits([take(2, [], 0.01)], sr, 0, 2).length <= 1);
});
test('sensitivity decides about quiet ones', () => {
  const d = [take(3, [[0.3, 0.6, 0.05, 200], [1, 0.03, 0.05, 200], [1.8, 0.6, 0.05, 200]], 0.0005)];
  assert.equal(findHits(d, sr, 0, 3, 0.1).length, 2); assert.equal(findHits(d, sr, 0, 3, 1).length, 3);
});
