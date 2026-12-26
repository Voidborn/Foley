// Renders sounds off the main thread. Layers are cached, so moving one or
// changing the mix doesn't process the others again.
import { SR, renderLayer, mixdown, peaks, resample, wav } from './dsp.js';
const clips = new Map(), cache = new Map(); let cached = 0;
const full = pk => { let m = 0; for (const v of pk) m = Math.max(m, Math.abs(v)); if (m) for (let i = 0; i < pk.length; i++) pk[i] /= m; return pk; }; // quiet takes stay readable behind the curves
const LIMIT = 48e6; // samples kept, about 190 MB

function layer(l) {
  const { id, start, name, mute, solo, color, dur, ...k } = l, key = JSON.stringify(k); let r = cache.get(key);
  if (r) { cache.delete(key); cache.set(key, r); return r; }
  const c = clips.get(l.clip); if (!c) return null;
  r = renderLayer(c, l);
  const n = r.chs[0].length, a = Math.round(l.in * c.sr), b = Math.max(a + 1, Math.round(l.out * c.sr));
  r.pk = peaks(r.chs, Math.min(4000, Math.max(200, Math.ceil(n / SR * 400))));
  r.src = full(peaks(c.ch.map(d => { const s = d.subarray(a, b); return l.reverse ? s.slice().reverse() : s; }), 360));
  cache.set(key, r); cached += n * 2;
  for (const [q, v] of cache) { if (cached <= LIMIT || q === key) break; cache.delete(q); cached -= v.chs[0].length * 2; }
  return r;
}
function render(v) {
  const solo = v.layers.some(l => l.solo), info = [], parts = [];
  for (const l of v.layers) {
    const r = layer(l); if (!r) continue;
    info.push({ id: l.id, len: r.chs[0].length / SR, dry: r.dry / SR, pk: r.pk, src: r.src });
    if (solo ? l.solo : !l.mute) parts.push({ chs: r.chs, start: l.start });
  }
  return { info, m: mixdown(parts, v.master) };
}
onmessage = ({ data: q }) => {
  try {
    if (q.do === 'clip') { clips.set(q.id, { sr: q.sr, ch: q.ch }); return; }
    if (q.do === 'reset') { clips.clear(); cache.clear(); cached = 0; return; }
    if (q.do === 'render') {
      const { info, m } = render(q.v), n = m.chs[0].length;
      const out = { n: q.n, L: m.chs[0], R: m.chs[1], info, dry: m.dry / n, reduced: m.reduced, peak: m.peak, pk: peaks(m.chs, Math.min(4000, Math.max(200, Math.ceil(n / SR * 400)))), src: full(peaks(m.pre, 360)) };
      postMessage(out, [out.L.buffer, out.R.buffer]); return;
    }
    if (q.do === 'export') {
      let c = render({ ...q.v, layers: q.v.layers.map(l => ({ ...l, solo: false })) }).m.chs;
      if (q.mono) c = [c[0].map((x, i) => (x + c[1][i]) / 2)];
      const b = wav(resample(c, SR, q.sr), q.sr, q.depth); postMessage({ n: q.n, wav: b }, [b]);
    }
  } catch (e) { postMessage({ n: q.n, error: String(e && e.message || e) }); }
};
