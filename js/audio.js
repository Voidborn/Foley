// Playback, microphone and file import.
const wait = ms => new Promise(r => setTimeout(r, ms));
function session(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {} }

// iOS treats a page with a running AudioContext and a "playback" session as a music player: it shows
// controls in the Dynamic Island and may pause the context whenever it likes. "playback" is also what
// makes sound audible with the silent switch on. So the connection exists only while something plays:
// opened inside the tap, closed shortly after the sound ends, never reused once iOS has touched it.
let ctx = null, cur = null, idle = 0, opened = 0;
export const output = { obeySwitch: false }; // true: no player controls, but the silent switch mutes the app
function closeOut() { clearTimeout(idle); const c = ctx; ctx = null; if (c && c.state !== 'closed') { c.onstatechange = null; c.close().catch(() => {}); } session('auto'); }
function openOut() {
  clearTimeout(idle); session(output.obeySwitch ? 'ambient' : 'playback');
  const c = ctx = new AudioContext(); opened = performance.now(); c.resume().catch(() => {});
  let ran = c.state === 'running';
  c.onstatechange = () => { if (c.state === 'running') ran = true; else if (ran && ctx === c) { player.stop(); closeOut(); } }; // paused from outside, by a call, Siri or the player controls
  return c;
}
export function prime() { clearTimeout(idle); if (ctx && (ctx.state === 'running' || performance.now() - opened < 500)) return; closeOut(); openOut(); } // call directly in the tap: iOS only allows sound that starts there
async function running(c, ms) { for (const end = performance.now() + ms; c.state !== 'running' && performance.now() < end;) await wait(15); return c.state === 'running'; }
function source(c, b, offset, loop, when = 0) {
  const buf = c.createBuffer(2, b.L.length, 48000); buf.copyToChannel(b.L, 0); buf.copyToChannel(b.R, 1);
  const s = c.createBufferSource(), g = c.createGain(); s.buffer = buf; s.loop = loop; s.connect(g).connect(c.destination);
  s.start(when, Math.min(offset, buf.duration)); return { s, g, dur: buf.duration };
}
function drop(p) { if (!p) return; p.s.onended = null; const t = p.c.currentTime; try { p.g.gain.setValueAtTime(1, t); p.g.gain.linearRampToValueAtTime(0, t + 0.012); p.s.stop(t + 0.015); } catch {} }
const rest = () => { clearTimeout(idle); idle = setTimeout(() => { if (!cur) closeOut(); }, 1200); };
let turn = 0;
export const player = {
  onend: null, onstuck: null,
  get playing() { return !!cur; },
  get pos() { if (!cur) return 0; const t = Math.max(cur.at, cur.at + cur.c.currentTime - cur.t0); return cur.loop ? t % cur.dur : Math.min(t, cur.dur); },
  async play(b, from = 0, loop = false, again = false) {
    const me = ++turn; prime(); let c = ctx;
    if (!await running(c, 600)) { if (me !== turn) return; closeOut(); c = openOut(); await running(c, 600); }
    if (me !== turn || ctx !== c) return; this.stop(true); clearTimeout(idle);
    this._start(c, b, from, loop, c.currentTime + 0.04); // a little room, so the attack isn't lost while the speaker wakes up
    const mine = cur; await wait(300); // iOS sometimes says "running" while the clock stands still
    if (cur !== mine || c.currentTime > mine.t0) return;
    this.stop(true); closeOut(); if (!again) return this.play(b, from, loop, true); this.onend?.(); this.onstuck?.();
  },
  _start(c, b, at, loop, when = 0) {
    const n = source(c, b, at, loop, when); cur = { c, ...n, at, t0: Math.max(when, c.currentTime), loop };
    const me = cur; n.s.onended = () => { if (cur === me) { cur = null; rest(); this.onend?.(); } };
  },
  swap(b) { // new settings while playing: carry on from the same spot
    if (!cur) return; const { c, loop } = cur, p = this.pos, d = b.L.length / 48000, old = cur;
    if (p >= d && !loop) return; this._start(c, b, loop ? p % d : p, loop); drop(old);
  },
  setLoop(v) { if (cur) { const p = this.pos; cur.at = p; cur.t0 = cur.c.currentTime; cur.loop = cur.s.loop = v; } },
  stop(quiet) { if (!quiet) turn++; if (!cur) return; const o = cur; cur = null; drop(o); if (!quiet) { rest(); this.onend?.(); } }
};
export const pad = { // many short sounds on top of each other, as a game would play them
  hit(b, rate = 1) {
    const warm = ctx?.state === 'running'; prime(); const c = ctx, s = c.createBufferSource(), g = c.createGain();
    if (!b.buf) { b.buf = c.createBuffer(2, b.L.length, 48000); b.buf.copyToChannel(b.L, 0); b.buf.copyToChannel(b.R, 1); }
    s.buffer = b.buf; s.playbackRate.value = rate; g.gain.value = 0.9; s.connect(g).connect(c.destination); s.start(warm ? 0 : c.currentTime + 0.03);
    clearTimeout(idle); idle = setTimeout(() => { if (!cur) closeOut(); }, 60000);
  },
  wake() { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); }, // iOS allows sound on lifting the finger, not on touching
  close() { player.stop(); closeOut(); }
};
document.addEventListener('visibilitychange', () => { if (document.hidden && ctx) { player.stop(); closeOut(); } });

const MIC = { NotAllowedError: 'The microphone is blocked. Allow it for this site in the iPhone settings under Apps, Safari, Microphone, then try again.', NotFoundError: 'No microphone found.', NotReadableError: 'Another app is using the microphone. Close it and try again.' };
export async function record({ monitor, onLevel }) {
  player.stop(); closeOut();
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Recording needs a secure (https) page.');
  session('play-and-record');
  let stream, c;
  const end = () => { stream?.getTracks().forEach(t => t.stop()); c?.close().catch(() => {}); session('auto'); };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    c = new AudioContext(); c.resume().catch(() => {}); await running(c, 600); await c.audioWorklet.addModule(new URL('./rec-worklet.js', import.meta.url));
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
