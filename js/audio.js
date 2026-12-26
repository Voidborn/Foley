// Playback, microphone and file import.
const wait = ms => new Promise(r => setTimeout(r, ms));
export function session(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {} } // "playback" also plays with the silent switch on
let ctx = null, cur = null;
async function wake(c) { if (c.state !== 'running') await Promise.race([c.resume().catch(() => {}), wait(500)]); return c.state === 'running'; }
async function context() {
  if (!ctx || ctx.state === 'closed') ctx = new AudioContext();
  if (!await wake(ctx)) { ctx.close().catch(() => {}); ctx = new AudioContext(); await wake(ctx); } // after a phone call the old one can stay stuck
  return ctx;
}
function source(c, b, offset, loop) {
  const buf = c.createBuffer(2, b.L.length, 48000); buf.copyToChannel(b.L, 0); buf.copyToChannel(b.R, 1);
  const s = c.createBufferSource(), g = c.createGain(); s.buffer = buf; s.loop = loop; s.connect(g).connect(c.destination);
  s.start(0, Math.min(offset, buf.duration)); return { s, g, dur: buf.duration };
}
function drop(p) { if (!p) return; p.s.onended = null; const t = p.c.currentTime; try { p.g.gain.setValueAtTime(1, t); p.g.gain.linearRampToValueAtTime(0, t + 0.012); p.s.stop(t + 0.015); } catch {} }
export const player = {
  onend: null,
  get playing() { return !!cur; },
  get pos() { if (!cur) return 0; const t = cur.at + cur.c.currentTime - cur.t0; return cur.loop ? t % cur.dur : Math.min(t, cur.dur); },
  async play(b, from = 0, loop = false) {
    session('playback'); const c = await context(); this.stop(true); this._start(c, b, from, loop);
  },
  _start(c, b, at, loop) {
    const n = source(c, b, at, loop); cur = { c, ...n, at, t0: c.currentTime, loop };
    const me = cur; n.s.onended = () => { if (cur === me) { cur = null; this.onend?.(); } };
  },
  swap(b) { // new settings while playing: carry on from the same spot
    if (!cur) return; const { c, loop } = cur, p = this.pos, d = b.L.length / 48000, old = cur;
    if (p >= d && !loop) return; this._start(c, b, loop ? p % d : p, loop); drop(old);
  },
  setLoop(v) { if (cur) { const p = this.pos; cur.at = p; cur.t0 = cur.c.currentTime; cur.loop = cur.s.loop = v; } },
  stop(quiet) { if (!cur) return; const o = cur; cur = null; drop(o); if (!quiet) this.onend?.(); }
};

const MIC = { NotAllowedError: 'The microphone is blocked. Allow it for this site in the iPhone settings under Apps, Safari, Microphone, then try again.', NotFoundError: 'No microphone found.', NotReadableError: 'Another app is using the microphone. Close it and try again.' };
export async function record({ monitor, onLevel }) {
  player.stop(); if (ctx) { ctx.close().catch(() => {}); ctx = null; }
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Recording needs a secure (https) page.');
  session('play-and-record');
  let stream, c;
  const end = () => { stream?.getTracks().forEach(t => t.stop()); c?.close().catch(() => {}); session('playback'); };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    c = new AudioContext(); await wake(c); await c.audioWorklet.addModule(new URL('./rec-worklet.js', import.meta.url));
  } catch (e) { end(); throw new Error(MIC[e.name] || 'The microphone could not be started. ' + (e.message || '')); }
  const node = new AudioWorkletNode(c, 'rec', { numberOfInputs: 1, numberOfOutputs: 1 }), quiet = c.createGain(); quiet.gain.value = 0;
  const parts = []; let n = 0, first = null, t0 = 0, live = true;
  node.port.onmessage = ({ data }) => { if (!live) return; first ??= data.t; parts.push(data.d); n += data.d.length; let p = 0; for (const v of data.d) { const a = Math.abs(v); if (a > p) p = a; } onLevel(p, n / c.sampleRate); };
  const mic = c.createMediaStreamSource(stream); // kept until stop(), Safari drops unreferenced sources
  mic.connect(node).connect(quiet).connect(c.destination);
  if (monitor) { source(c, monitor, 0, false); t0 = c.currentTime; }
  stream.getAudioTracks()[0].onended = () => { if (live) onLevel(0, n / c.sampleRate, true); };
  return { stop() {
    live = false; mic.disconnect(); const sr = c.sampleRate, lag = (c.outputLatency || 0.02) + (c.baseLatency || 0.005) + 0.01; end();
    const d = new Float32Array(n); let o = 0; for (const p of parts) { d.set(p, o); o += p.length; }
    return { sr, ch: [d], offset: monitor && first !== null ? first - t0 - lag : 0 };
  } };
}

// Where the sound starts and ends in a take, and how loud it is
export function measure(ch, sr) {
  const d = ch[0], w = Math.max(1, Math.round(sr * 0.003)), lv = []; let peak = 0;
  for (let i = 0; i < d.length; i += w) { let m = 0; for (const x of ch) for (let k = i; k < i + w && k < d.length; k++) { const a = Math.abs(x[k]); if (a > m) m = a; } lv.push(m); if (m > peak) peak = m; }
  const floor = lv.slice().sort((a, b) => a - b)[Math.floor(lv.length * 0.2)] || 0, dur = d.length / sr;
  if (peak < 1e-4) return { peak, in: 0, out: dur };
  const on = Math.max(peak * 0.06, Math.min(floor * 3, peak * 0.5)), off = Math.max(peak * 0.012, Math.min(floor * 1.6, peak * 0.3));
  const a = lv.findIndex(v => v >= on); let b = lv.length - 1; while (b > a && lv[b] < off) b--;
  return { peak, in: Math.max(0, a * w / sr - 0.006), out: Math.min(dur, (b + 1) * w / sr + 0.05) };
}
export async function decode(file) {
  const c = new OfflineAudioContext(1, 1, 48000);
  let b; try { b = await c.decodeAudioData(await file.arrayBuffer()); } catch { throw new Error(`${file.name} has no sound this iPhone can read.`); }
  return { sr: b.sampleRate, ch: Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, i) => b.getChannelData(i).slice()) };
}

export function example() { // three small synthesised layers for a first look
  const sr = 48000, mk = (s, f) => { const d = new Float32Array(sr * s); for (let i = 0; i < d.length; i++) d[i] = f(i / sr, i); return { sr, ch: [d] }; };
  let a = 0, b = 0, z = 0, ph = 0;
  const swish = mk(0.34, t => { const e = Math.sin(Math.PI * Math.min(1, t / 0.34)) ** 3, f = 0.05 + 0.3 * e; const x = Math.random() * 2 - 1; a += f * (x - a); b += f * (a - b); return (a - b) * e * 1.6; });
  const modes = [[523, 1, 0.5], [1411, 0.8, 0.42], [2683, 0.6, 0.3], [4127, 0.5, 0.2], [6011, 0.35, 0.12], [8233, 0.25, 0.07]];
  const clang = mk(1.1, t => modes.reduce((s, [f, g, d]) => s + g * Math.exp(-t / d * 2.2) * Math.sin(2 * Math.PI * f * t), 0) * 0.28);
  const thud = mk(0.3, t => { ph += 2 * Math.PI * (55 + 150 * Math.exp(-t * 45)) / sr; z += 0.2 * ((Math.random() * 2 - 1) - z); return (Math.sin(ph) * 0.85 + z * Math.exp(-t * 90)) * Math.exp(-t * 14); });
  return { swish, clang, thud };
}
