// Finds the separate hits in one take, e.g. five knocks in a row.
// sens: 0 (only the loudest) to 1 (every little click). Times are in seconds.
export function findHits(ch, sr, from, to, sens = 0.5) {
  const w = Math.max(1, Math.round(sr * 0.002)), a = Math.round(from * sr), b = Math.min(ch[0].length, Math.round(to * sr)), n = Math.floor((b - a) / w), lv = new Float32Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) { let m = 0; for (const d of ch) for (let k = a + i * w; k < a + (i + 1) * w; k++) { const v = Math.abs(d[k]); if (v > m) m = v; } lv[i] = m; if (m > peak) peak = m; }
  if (n < 5 || peak < 1e-4) return [];
  const step = w / sr, floor = Float32Array.from(lv).sort()[Math.floor(n * 0.1)], at = s => Math.round(s / step);
  const thr = Math.max(peak * Math.pow(10, -(8 + 32 * sens) / 20), Math.min(floor * 3, peak * 0.4)), gap = at(0.22 - 0.16 * sens), rise = 3.4 - 1.6 * sens;
  const on = [], held = new Float32Array(n), rel = Math.exp(-step / 0.03);
  for (let i = 0; i < n; i++) held[i] = Math.max(lv[i], i ? held[i - 1] * rel : 0); // smooth outline without the ripple of the wave itself
  for (let i = 0; i < n; i++) {
    if (lv[i] < thr || (on.length && i - on[on.length - 1].i < gap)) continue;
    let quiet = i ? Infinity : 0; for (let k = Math.max(0, i - at(0.03)); k < i; k++) if (held[k] < quiet) quiet = held[k];
    if (lv[i] < quiet * rise) continue; // still the ringing of the last hit
    let s = i; while (s > 0 && i - s < at(0.02) && lv[s - 1] < lv[s] && lv[s - 1] > floor * 2) s--;
    on.push({ i, s });
  }
  return on.map((o, k) => {
    const end = k + 1 < on.length ? on[k + 1].s - at(0.008) : n; let top = 0; for (let i = o.i; i < end; i++) if (lv[i] > top) top = lv[i];
    const off = Math.max(top * 0.012, Math.min(floor * 1.8, top * 0.3)); let e = end; while (e > o.i + 1 && lv[e - 1] < off) e--;
    const start = Math.max(from, from + o.s * step - 0.005); return { in: start, out: Math.min(from + end * step, to, Math.max(from + e * step + 0.04, start + 0.02)), peak: top };
  });
}
