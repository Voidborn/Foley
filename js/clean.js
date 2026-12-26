// Noise removal: learns the steady room noise from the quietest moments of a take
// and turns every frequency down while nothing but that noise is there.
function fft(re, im, cs, sn, rev) {
  const N = re.length;
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let h = 1, st = N >> 1; h < N; h <<= 1, st >>= 1) for (let i = 0; i < N; i += h << 1) for (let k = 0, w = 0; k < h; k++, w += st) {
    const a = i + k, b = a + h, xr = re[b] * cs[w] - im[b] * sn[w], xi = re[b] * sn[w] + im[b] * cs[w]; re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
  }
}
export function cleanClip({ sr, ch }) { // the same clip with as little noise as possible
  const N = sr > 32000 ? 1024 : 512, hop = N >> 2, n = ch[0].length, K = N >> 1, bits = Math.log2(N), [A, B = null] = ch;
  const win = Float64Array.from({ length: N }, (_, i) => Math.sin(Math.PI * (i + 0.5) / N)), cs = new Float64Array(K), sn = new Float64Array(K), rev = new Uint32Array(N);
  for (let i = 0; i < K; i++) { cs[i] = Math.cos(2 * Math.PI * i / N); sn[i] = -Math.sin(2 * Math.PI * i / N); }
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= (i >> b & 1) << (bits - 1 - b); rev[i] = r; }
  const re = new Float64Array(N), im = new Float64Array(N), P = new Float64Array(K + 1), Q = new Float64Array(K + 1);
  const load = s => { for (let i = 0; i < N; i++) { const j = s + i, ok = j >= 0 && j < n; re[i] = ok ? A[j] * win[i] : 0; im[i] = ok && B ? B[j] * win[i] : 0; } fft(re, im, cs, sn, rev); };
  const power = () => { // both channels together, averaged over neighbouring frequencies to steady it
    for (let k = 0; k <= K; k++) { const m = (N - k) % N; Q[k] = (re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m]) / 2; }
    for (let k = 0; k <= K; k++) { let s = 0, c = 0; for (let j = Math.max(0, k - 2); j <= k + 2 && j <= K; j++) { s += Q[j]; c++; } P[k] = s / c; }
  };
  const loud = []; // which moments are quiet?
  for (let s = 0; s + N <= n; s += hop) { let e = 0; for (let i = s; i < s + N; i += 2) e += A[i] * A[i] + (B ? B[i] * B[i] : 0); if (e > 1e-12 * N) loud.push([e, s]); }
  if (loud.length < 4) return ch.map(d => d.slice());
  loud.sort((x, y) => x[0] - y[0]); const quiet = loud.slice(0, Math.min(240, Math.max(4, Math.round(loud.length * 0.12)))), noise = new Float64Array(K + 1);
  for (const [, s] of quiet) { load(s); power(); for (let k = 0; k <= K; k++) noise[k] += P[k] / quiet.length; }
  const out = ch.map(() => new Float32Array(n)), G = new Float64Array(K + 1), FLOOR = 0.03, BETA = 3.2;
  for (let s = -N + hop; s < n; s += hop) {
    load(s); power();
    for (let k = 0; k <= K; k++) { const x = 1 - BETA * noise[k] / (P[k] + 1e-20), g = x > 0 ? Math.sqrt(x) : 0; G[k] = Math.max(FLOOR, g, G[k] * 0.72); } // opens at once, closes softly
    for (let k = 0; k < N; k++) { const g = G[k <= K ? k : N - k]; re[k] *= g; im[k] *= -g; } // conjugate: the same transform then runs backwards
    fft(re, im, cs, sn, rev);
    for (let i = Math.max(0, -s); i < N && s + i < n; i++) { const w = win[i] / (2 * N); out[0][s + i] += re[i] * w; if (B) out[1][s + i] -= im[i] * w; }
  }
  return out;
}
