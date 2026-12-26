// Renders sounds off the main thread. Layers are cached, so moving one or
// changing the mix doesn't process the others again.
import { SR, renderLayer, mixdown, peaks, resample, trimSilence, wav } from './dsp.js';
import { cleanClip } from './clean.js';
import './vendor/ogg-encoder.js';
const clips = new Map(), cache = new Map(); let cached = 0;
const full = pk => { let m = 0; for (const v of pk) m = Math.max(m, Math.abs(v)); if (m) for (let i = 0; i < pk.length; i++) pk[i] /= m; return pk; }; // quiet takes stay readable behind the curves
const LIMIT = 48e6; // samples kept, about 190 MB

const cleaned = new Map(); // clip id -> channels without noise, the slider only blends
function denoised(id, c, amount) {
  let d = cleaned.get(id); if (!d) { d = cleanClip(c); cleaned.set(id, d); if (cleaned.size > 8) cleaned.delete(cleaned.keys().next().value); }
  return { sr: c.sr, ch: c.ch.map((x, k) => { const y = d[k], o = new Float32Array(x.length); for (let i = 0; i < o.length; i++) o[i] = x[i] + (y[i] - x[i]) * amount; return o; }) };
}
let ogg;
async function vorbis(chs, sr) {
  ogg ??= fetch(new URL('./vendor/ogg.wasm', import.meta.url)).then(r => r.arrayBuffer()).then(b => WasmMediaEncoder.createEncoder('audio/ogg', b));
  let e; try { e = await ogg; } catch (x) { ogg = null; throw new Error('The OGG encoder could not be loaded.'); }
  e.configure({ sampleRate: sr, channels: chs.length, vbrQuality: 5 }); const parts = [], n = chs[0].length;
  for (let i = 0; i < n; i += 16384) parts.push(e.encode(chs.map(d => d.subarray(i, i + 16384))).slice());
  parts.push(e.finalize().slice()); return new Blob(parts).arrayBuffer();
}

function layer(l) {
  const { id, start, name, mute, solo, color, dur, ...k } = l, key = JSON.stringify(k); let r = cache.get(key);
  if (r) { cache.delete(key); cache.set(key, r); return r; }
  const c = clips.get(l.clip); if (!c) return null;
  r = renderLayer(l.clean > 0 ? denoised(l.clip, c, l.clean) : c, l);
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
onmessage = async ({ data: q }) => {
  try {
    if (q.do === 'clip') { clips.set(q.id, { sr: q.sr, ch: q.ch }); return; }
    if (q.do === 'reset') { clips.clear(); cache.clear(); cleaned.clear(); cached = 0; return; }
    if (q.do === 'render') {
      const { info, m } = render(q.v), n = m.chs[0].length;
      const out = { n: q.n, L: m.chs[0], R: m.chs[1], info, dry: m.dry / n, reduced: m.reduced, peak: m.peak, pk: peaks(m.chs, Math.min(4000, Math.max(200, Math.ceil(n / SR * 400)))), src: full(peaks(m.pre, 360)) };
      postMessage(out, [out.L.buffer, out.R.buffer]); return;
    }
    if (q.do === 'export') {
      let c = render({ ...q.v, layers: q.v.layers.map(l => ({ ...l, solo: false })) }).m.chs; if (q.trim) c = trimSilence(c);
      if (q.mono) c = [c[0].map((x, i) => (x + c[1][i]) / 2)];
      c = resample(c, SR, q.sr); const b = q.format === 'ogg' ? await vorbis(c, q.sr) : wav(c, q.sr, q.format === 'wav24' ? 24 : 16); postMessage({ n: q.n, data: b }, [b]);
    }
  } catch (e) { postMessage({ n: q.n, error: String(e && e.message || e) }); }
};
