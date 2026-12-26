import { h, icon, btn, ibtn, slider, toggle, segment, sheet, menu, ask, toast, wave, fitCanvas, LEADER } from './ui.js';
import { EFFECTS, CURVES, VARY, paramCurve, toPos, upgrade, clone, uid, newLayer, newVariant, newSound, copyVariant, vary, slug, fileName, db, semi, secs } from './model.js';
import * as store from './store.js';
import { player, record, measure, decode, example, output, pad, prime } from './audio.js';
import { Timeline } from './timeline.js';
import { curveEditor } from './curve.js';
import { eqGraph } from './eq.js';
import { zip, unzip } from './zip.js';
import { wav, peaks, trimSilence } from './dsp.js';
import { findHits } from './hits.js';

const app = document.getElementById('app');
const S = { sounds: [], cur: null, vi: 0, sel: 'mix', tab: 'main', loop: false, cursor: 0, undo: [], redo: [] };
const conf = (() => { let c = {}; try { c = JSON.parse(localStorage.foley || '{}'); } catch {} return { sr: 48000, format: c.depth === 24 ? 'wav24' : 'wav16', trim: true, mono: false, all: true, amount: 'medium', monitor: false, quiet: false, folder: '', folders: [], backupAt: 0, snooze: 0, padPitch: 0, padGap: 400, ...c }; })();
output.obeySwitch = conf.quiet;
const keep = () => { try { localStorage.foley = JSON.stringify(conf); } catch {} };
const fail = e => { console.error(e); toast(e?.message || String(e)); };
const V = () => S.cur.variants[S.vi], T = () => S.sel === 'mix' ? V().master : V().layers.find(l => l.id === S.sel);

/* ---------- rendering ---------- */
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
const sent = new Set(), jobs = new Map(); let seq = 0;
worker.onmessage = ({ data }) => { const j = jobs.get(data.n); jobs.delete(data.n); if (j) data.error ? j.no(new Error(data.error)) : j.ok(data); };
worker.onerror = e => { for (const j of jobs.values()) j.no(new Error('Sound processing failed. ' + (e.message || ''))); jobs.clear(); };
async function job(q) {
  for (const l of q.v.layers) if (!sent.has(l.clip)) { const c = await store.getClip(l.clip); sent.add(l.clip); if (c) worker.postMessage({ do: 'clip', ...c }); }
  return new Promise((ok, no) => { q.n = ++seq; jobs.set(q.n, { ok, no }); worker.postMessage(q); });
}
let out = null, info = new Map(), busy = false, want = false, waiting = [];
async function render() {
  if (busy) { want = true; return; } busy = true;
  try {
    do {
      want = false; const v = clone(V()), snd = S.cur, r = await job({ do: 'render', v });
      if (S.cur !== snd || V()?.id !== v.id) { if (S.cur) want = true; continue; }
      info = new Map(r.info.map(i => { const l = v.layers.find(x => x.id === i.id); return [i.id, { ...i, span: l.out - l.in }]; }));
      out = { L: r.L, R: r.R, len: v.layers.length ? r.L.length / 48000 : 0, pk: r.pk, src: r.src, reduced: r.reduced, peak: r.peak, dry: r.dry };
      snd.thumb = Array.from({ length: 64 }, (_, i) => { let m = 0; const n = r.pk.length, a = Math.floor(i * n / 64); for (let k = a; k < Math.max(a + 2, (i + 1) * n / 64); k++) m = Math.max(m, Math.abs(r.pk[k] || 0)); return +m.toFixed(3); }); snd.len = out.len;
      if (player.playing) player.swap(out);
      tl?.draw(); insp?.draw?.();
    } while (want && S.cur);
  } catch (e) { fail(e); } finally { busy = false; for (const f of waiting.splice(0)) f(); }
}
const settled = () => busy ? new Promise(r => waiting.push(r)) : Promise.resolve();

/* ---------- editing, undo, saving ---------- */
const snap = () => JSON.stringify({ name: S.cur.name, variants: S.cur.variants });
let before = null, saveT;
let dirty = false; // only real changes move a sound up the list and count for the backup reminder
const flush = () => { clearTimeout(saveT); saveT = 0; if (S.cur) { if (dirty) S.cur.updated = Date.now(); dirty = false; return store.putSound(S.cur).catch(e => fail(new Error('Saving failed: ' + (e.message || 'storage is full')))); } };
const g = {
  begin() { before ??= snap(); }, touch() { render(); tl?.draw(); },
  end() { if (before && before !== snap()) { S.undo.push(before); if (S.undo.length > 100) S.undo.shift(); S.redo = []; dirty = true; clearTimeout(saveT); saveT = setTimeout(flush, 400); bar(); } before = null; }
};
const change = fn => { g.begin(); fn(); g.end(); fixSel(); parts(); render(); };
const fixSel = () => { S.vi = Math.min(S.vi, S.cur.variants.length - 1); if (S.sel !== 'mix' && !V().layers.some(l => l.id === S.sel)) S.sel = V().layers[0]?.id || 'mix'; };
function step(a, b) { if (!a.length) return; b.push(snap()); Object.assign(S.cur, JSON.parse(a.pop())); dirty = true; fixSel(); flush(); parts(); render(); }
addEventListener('visibilitychange', () => { if (document.hidden) { if (saveT) flush(); } });
addEventListener('pagehide', () => { if (saveT) flush(); });

const undoHere = () => { const s = S.cur; return () => { if (S.cur === s) { player.stop(); step(S.undo, S.redo); } }; }; // for messages: never undo in another sound

/* ---------- playing ---------- */
let raf = 0;
const at = () => player.playing ? player.pos : S.cursor;
function tick() { cancelAnimationFrame(raf); tl?.place(at()); if (player.playing) raf = requestAnimationFrame(tick); }
async function play(from = S.cursor) {
  if (!V().layers.length) { toast('Record or import a layer first.'); return; }
  prime(); await settled(); if (!out) return; if (from >= out.len - 0.01) from = 0;
  const p = player.play(out, from, S.loop).catch(fail); for (let i = 0; i < 90 && !player.playing; i++) await new Promise(q => setTimeout(q, 15)); transport(); tick(); await p; transport(); tick();
}
player.onstuck = () => toast('iOS is holding the sound back. Tap play once more.');
player.onend = () => { transport(); tick(); listPlaying(null); };

/* ---------- list of sounds ---------- */
let tl = null, insp = null, listNow = null;
function listPlaying(id) { listNow = id; for (const b of app.querySelectorAll('.snd .pl')) { const on = b.dataset.id === id; b.replaceChildren(icon(on ? 'stop' : 'play')); } }
const turn = new Map();
async function preview(s) {
  if (listNow === s.id) { player.stop(); return; }
  const full = s.variants.filter(v => v.layers.length); if (!full.length) { toast('This sound has no layers yet.'); return; }
  const k = (turn.get(s.id) ?? -1) + 1; turn.set(s.id, k); listPlaying(s.id); prime();
  try { const r = await job({ do: 'render', v: full[k % full.length] }); if (listNow === s.id) await player.play(r); } catch (e) { listPlaying(null); fail(e); }
}
const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches, iOS = /iPhone|iPad/.test(navigator.userAgent);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const folders = () => [...new Set([...conf.folders, ...S.sounds.map(s => s.folder).filter(Boolean)])].sort((a, b) => a.localeCompare(b));
const addFolder = n => { if (!conf.folders.includes(n)) conf.folders.push(n); keep(); };
const inFolder = () => S.sounds.filter(s => !conf.folder || s.folder === conf.folder);
const unsaved = () => S.sounds.filter(s => s.updated > conf.backupAt && s.variants.some(v => v.layers.length)).length;
S.q = '';
function list() {
  S.cur = null; tl = insp = null; out = null; S.sounds.sort((a, b) => b.updated - a.updated); if (conf.folder && !folders().includes(conf.folder)) conf.folder = '';
  app.className = 'list'; const n = unsaved(), left = app.querySelector('.fold .vs')?.scrollLeft || 0, any = S.sounds.length > 0;
  const chip = (v, label) => h('button', { type: 'button', class: conf.folder === v ? 'on' : '', 'aria-pressed': String(conf.folder === v), onclick: () => { conf.folder = v; keep(); player.stop(); list(); } }, label);
  if (S.sounds.length <= 8) S.q = '';
  app.replaceChildren(
    h('header', {}, h('h1', {}, 'Foley'), ibtn('more', 'More', () => menu('Foley', [
      any && ['Export all sounds', () => exportSheet(S.sounds)], any && ['Back up everything', backup], ['Restore a backup', () => pick('.zip,application/zip', false, f => restore(f[0]))], ['Add the example sound', addExample], ['Silent switch and player controls', soundSheet]]))),
    ...(standalone || !iOS ? [] : [h('aside', {}, h('b', {}, 'Add Foley to your Home Screen before you record.'), ' Tap Share in Safari, then “Add to Home Screen”. The Home Screen app has its own storage, so sounds made here in Safari won’t show up there.')]),
    ...(n >= 5 && Date.now() - conf.snooze > 3 * 864e5 ? [h('aside', { class: 'remind' }, h('p', {}, h('b', {}, `${n} sounds have no backup yet.`), ' They exist only on this phone.'), h('div', { class: 'two' }, btn('Back up now', backup, 'pri'), btn('Remind me later', () => { conf.snooze = Date.now(); keep(); list(); })))] : []),
    ...(any ? [h('nav', { class: 'fold', 'aria-label': 'Folders' }, h('div', { class: 'vs' }, chip('', 'All'), folders().map(f => chip(f, f))), ibtn('folder', 'New folder', newFolder), conf.folder && ibtn('more', `Options for ${conf.folder}`, folderMenu))] : []),
    ...(S.sounds.length > 8 ? [h('input', { type: 'search', class: 'find', placeholder: 'Search', 'aria-label': 'Search sounds', value: S.q, autocomplete: 'off', enterkeyhint: 'search', oninput: e => { S.q = e.target.value; rows(); } })] : []),
    any ? h('ul', { class: 'snds' }) : h('div', { class: 'empty' }, h('p', {}, 'Make a sound effect from layers: record a few noises, line them up, bend them into shape.'), btn('Try the example sound', addExample)),
    h('footer', {}, btn('New sound', () => ask('New sound', '', 'Create', n => { const s = newSound(n); s.folder = conf.folder; S.sounds.push(s); store.putSound(s).catch(fail); store.persist(); openSound(s); }, `Sound ${S.sounds.length + 1}`), 'pri wide', 'plus')));
  if (any) { app.querySelector('.fold .vs').scrollLeft = left; app.querySelector('.fold .on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); rows(); }
}
function rows() {
  const q = S.q.trim().toLowerCase(), l = (q ? S.sounds : inFolder()).filter(s => !q || s.name.toLowerCase().includes(q)); // a search looks in every folder
  app.querySelector('.snds').replaceChildren(...(l.length ? l.map(row) : [h('li', { class: 'none' }, q ? `No sound called “${S.q.trim()}”.` : 'This folder is empty. New sounds land here, or choose existing ones.', !q && btn('Choose sounds', chooseSounds))]));
}
const newFolder = () => ask('New folder', '', 'Create', n => { addFolder(n); conf.folder = n; keep(); list(); if (S.sounds.length) chooseSounds(); }, 'My game');
const chooseSounds = () => { const f = conf.folder; sheet(`Sounds in ${f}`, () => [h('div', { class: 'pickl' }, S.sounds.map(s => toggle(s.name + (s.folder && s.folder !== f ? ` (now in ${s.folder})` : ''), () => s.folder === f, v => { s.folder = v ? f : ''; store.putSound(s).catch(fail); }))) ], { onclose: list }); };
function folderMenu() {
  const f = conf.folder, l = inFolder(), full = l.some(s => s.variants.some(v => v.layers.length));
  const move = to => { for (const s of S.sounds) if (s.folder === f) { s.folder = to; store.putSound(s).catch(fail); } conf.folders = conf.folders.filter(x => x !== f); if (to) addFolder(to); conf.folder = to; keep(); list(); };
  menu(f, [['Choose sounds', chooseSounds], full && ['Export this folder', () => exportSheet(l)], ['Rename', () => ask('Rename folder', f, 'Rename', move)], ['Delete folder, keep the sounds', () => { move(''); toast(`Deleted the folder ${f}`, 'Undo', () => { addFolder(f); for (const s of l) { s.folder = f; store.putSound(s).catch(fail); } conf.folder = f; keep(); list(); }); }, 'danger']]);
}
const moveSheet = s => menu(`Move ${s.name}`, [...folders().filter(f => f !== s.folder).map(f => [f, () => put(s, f)]), s.folder && ['No folder', () => put(s, '')], ['New folder…', () => ask('New folder', '', 'Create', n => { addFolder(n); put(s, n); }, 'My game')]]);
const put = (s, f) => { s.folder = f; store.putSound(s).catch(fail); list(); toast(f ? `Moved to ${f}` : 'Moved out of the folder'); };
const soundSheet = () => sheet('Silent switch', () => [segment('Silent switch', { false: 'Always play', true: 'Follow the switch' }, () => conf.quiet, v => { conf.quiet = output.obeySwitch = v === 'true'; keep(); player.stop(); }),
  h('p', {}, h('b', {}, 'Always play: '), 'sounds are audible in silent mode. iOS shows its music controls while a sound plays.'), h('p', {}, h('b', {}, 'Follow the switch: '), 'no music controls, but silent mode mutes Foley.')]);
function row(s) {
  const c = LEADER[(s.variants[0].layers[0]?.color ?? 0) % 8], cv = h('canvas'), n = s.variants.length;
  requestAnimationFrame(() => { const w = cv.parentNode.clientWidth, x = fitCanvas(cv, w, 34); x.fillStyle = '#16201d'; const t = s.thumb || []; wave(x, Float32Array.from(t.flatMap(v => [-v, v])), 12, w - 12, 17, 13); });
  return h('li', { class: 'snd' }, h('button', { type: 'button', class: 'pl', 'data-id': s.id, 'aria-label': `Play ${s.name}`, onclick: () => preview(s) }, icon('play')),
    h('button', { type: 'button', class: 'op', onclick: () => openSound(s) }, h('span', { class: 'nm' }, s.name), h('span', { class: 'mt' }, s.len ? `${plural(n, 'variant')}, ${secs(s.len)}` : 'Empty'), h('span', { class: 'tape', style: `background:${s.len ? c : 'var(--line)'}` }, cv)),
    ibtn('more', `More for ${s.name}`, () => soundMenu(s)));
}
const soundMenu = s => menu(s.name, [
  ['Rename', () => ask('Rename sound', s.name, 'Rename', n => { s.name = n; s.updated = Date.now(); store.putSound(s); list(); })],
  s.variants.some(v => v.layers.length) && ['Try it like in a game', () => padSheet(s)], ['Move to a folder', () => moveSheet(s)],
  ['Duplicate', () => { const c = clone(s); c.id = uid(); c.name = s.name + ' copy'; c.created = c.updated = Date.now(); c.variants = c.variants.map(copyVariant); S.sounds.push(c); store.putSound(c).catch(fail); list(); }],
  ['Export', () => exportSheet([s])],
  ['Delete', () => { S.sounds = S.sounds.filter(x => x !== s); store.delSound(s.id); list(); toast(`Deleted ${s.name}`, 'Undo', () => { S.sounds.push(s); store.putSound(s); list(); }); }, 'danger']]);

/* ---------- editor ---------- */
let el = {};
function openSound(s) {
  player.stop(); listNow = null; dirty = false; Object.assign(S, { cur: s, vi: 0, undo: [], redo: [], cursor: 0, tab: 'main', sel: s.variants[0].layers[0]?.id || 'mix' }); info = new Map(); out = null;
  tl = new Timeline({ hint: 'Tap the red button to record your first layer, or import a file.', variant: V, info: id => info.get(id), mix: () => out, sel: () => S.sel, cursor: at,
    select: (id, tap) => { if (S.sel === id) { if (tap) clipMenu(); return; } S.sel = id; inspector(); tl.draw(); },
    seek: t => { S.cursor = Math.min(t, tl.end()); if (player.playing) play(S.cursor); else tl.place(S.cursor); },
    begin: g.begin, touch: g.touch, end: () => { g.end(); },
    muteButton: l => ibtn(l.mute ? 'off' : 'on', (l.mute ? 'Unmute ' : 'Mute ') + l.name, () => change(() => { l.mute = !l.mute; }), l.mute ? 'dim' : '') });
  el = { bar: h('header'), vars: h('nav', { 'aria-label': 'Variants' }), insp: h('section', { class: 'insp', 'aria-label': 'Settings' }), foot: h('footer') };
  app.className = 'edit'; app.replaceChildren(el.bar, el.vars, tl.el, el.insp, el.foot); parts(); transport(); render();
}
function parts() { if (!S.cur) return; bar(); variants(); inspector(); tl.draw(); }
function bar() {
  if (!S.cur || !el.bar) return; const u = ibtn('undo', 'Undo', () => step(S.undo, S.redo)), r = ibtn('redo', 'Redo', () => step(S.redo, S.undo)); u.disabled = !S.undo.length; r.disabled = !S.redo.length;
  el.bar.replaceChildren(ibtn('back', 'All sounds', async () => { player.stop(); await settled(); await flush(); list(); }), h('button', { type: 'button', class: 'title', 'aria-label': `Rename ${S.cur.name}`, onclick: () => ask('Rename sound', S.cur.name, 'Rename', n => change(() => { S.cur.name = n; })) }, S.cur.name), u, r, ibtn('pad', 'Try it like in a game', () => padSheet(S.cur)), ibtn('share', 'Export', () => { flush(); exportSheet([S.cur], V()); }));
}
function goVar(i, sound = true) { if (sound && S.cur.variants[i]?.layers.length) prime(); const k = V()?.layers.findIndex(l => l.id === S.sel) ?? -1; S.vi = i; if (V().layers[k]) S.sel = V().layers[k].id; fixSel(); S.cursor = 0; out = null; parts(); render().then(() => sound && V().layers.length && play(0)); }
function variants() {
  const many = S.cur.variants.length > 3, left = el.vars.firstChild?.scrollLeft || 0;
  el.vars.replaceChildren(h('div', { class: 'vs' }, S.cur.variants.map((v, i) => h('button', { type: 'button', class: i === S.vi ? 'on' : '', 'aria-pressed': String(i === S.vi), 'aria-label': `Variant ${i + 1}`, onclick: () => goVar(i) }, String(i + 1)))),
    h('button', { type: 'button', class: 'add', 'aria-label': many && 'Add variants', onclick: varSheet }, icon('plus'), !many && 'Variant'), h('button', { type: 'button', class: 'add', 'aria-label': 'Variant options', onclick: () => menu(`Variant ${S.vi + 1}`, [
      ['Export this variant', () => exportSheet([S.cur], V(), true)], S.vi > 0 && ['Move left', () => { change(() => { const a = S.cur.variants; [a[S.vi - 1], a[S.vi]] = [a[S.vi], a[S.vi - 1]]; S.vi--; }); }],
      ['Clear this variant', () => change(() => { S.cur.variants[S.vi] = newVariant(); })], S.cur.variants.length > 1 && ['Delete this variant', () => { player.stop(); change(() => { S.cur.variants.splice(S.vi, 1); }); toast('Variant deleted', 'Undo', undoHere()); }, 'danger']]) }, icon('more')));
  el.vars.firstChild.scrollLeft = left; el.vars.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
const varSheet = () => sheet('Add variants', close => {
  const has = V().layers.length > 0, add = l => { change(() => { S.cur.variants.push(...l); }); goVar(S.cur.variants.length - l.length); close(); };
  return [has && h('h3', {}, 'Random variations'), has && h('p', {}, 'Copies of this variant with small changes to pitch, volume and timing.'), has && segment('Amount', Object.fromEntries(Object.entries(VARY).map(([k, v]) => [k, v.n])), () => conf.amount, v => { conf.amount = v; keep(); }),
    has && btn('Make 5 variations', () => { const v = V(); add(Array.from({ length: 5 }, () => vary(v, conf.amount))); }, 'pri wide'), h('div', { class: 'two' }, has && btn('Copy this variant', () => add([copyVariant(V())])), btn('Empty variant', () => add([newVariant()])))];
});

function inspector() {
  const t = T(), mix = S.sel === 'mix'; if (!t) return; insp = null;
  const p = (n, k, min, max, def, fmt, o = {}) => slider({ n, min, max, def, fmt, ...o }, () => t[k], v => { t[k] = v; }, g);
  const flip = (n, k) => toggle(n, () => t[k], v => { g.begin(); t[k] = v; g.end(); render(); tl.draw(); });
  const tabs = { main: mix ? 'Level' : 'Clip', pitch: 'Pitch', vol: 'Volume', fx: 'Effects' }, src = () => mix ? out?.src : info.get(t.id)?.src, col = mix ? '#8a948f' : LEADER[t.color % 8];
  let body;
  if (S.tab === 'main') {
    if (mix) { const note = h('p', { class: 'note' }); insp = { draw() { note.textContent = !out || !out.len ? 'No layers yet.' : `Length ${secs(out.len)}, peak ${out.peak < -90 ? 'silent' : db(out.peak)}.` + (out.reduced > 0.1 ? ` The limiter takes off up to ${out.reduced.toFixed(1)} dB.` : ''); } }; insp.draw();
      body = [p('Volume', 'gain', -40, 24, 0, db), p('Pan', 'pan', -1, 1, 0, panText), flip('Bring the peak to −1 dB', 'normalize'), h('div', { class: 'two' }, p('Fade in', 'fadeIn', 0, 2, 0, secs), p('Fade out', 'fadeOut', 0, 2, 0, secs)), note]; }
    else {
      const nudge = d => { g.begin(); t.start = Math.max(0, t.start + d); g.touch(); g.end(); pos.textContent = 'Starts at ' + secs(t.start); }, pos = h('span', { class: 'pos' }, 'Starts at ' + secs(t.start)); insp = { draw() { pos.textContent = 'Starts at ' + secs(t.start); } };
      body = [p('Volume', 'gain', -40, 36, 0, db), p('Pan', 'pan', -1, 1, 0, panText), p('Noise removal', 'clean', 0, 1, 0, v => v ? Math.round(v * 100) + ' %' : 'Off'), h('div', { class: 'two' }, p('Fade in', 'fadeIn', 0, 2, 0, secs), p('Fade out', 'fadeOut', 0, 2, 0, secs)),
        h('div', { class: 'two' }, flip('Reverse', 'reverse'), flip('Solo', 'solo')), h('div', { class: 'nudge' }, btn('−10 ms', () => nudge(-0.01)), pos, btn('+10 ms', () => nudge(0.01))),
        h('div', { class: 'acts' }, btn('Record again', () => recordSheet(t)), btn('Split at hits', () => splitSheet(t)), btn('Copy', () => copyLayers([t])), btn('Cut', () => cutLayers([t])), btn('Duplicate', () => duplicate(t)),
          btn('Rename', () => ask('Rename layer', t.name, 'Rename', n => change(() => { T().name = n; }))), btn('Delete', () => removeLayer(t), 'danger'))];
    }
  } else if (S.tab === 'pitch') { insp = curveEditor(CURVES.pitch, 'Pitch', () => t.pitch, v => { t.pitch = v; }, src, g, col); body = [p('Pitch', 'semis', -24, 24, 0, semi, { step: 0.1 }), insp.el, h('p', { class: 'note' }, 'Works like tape: higher is also shorter.')]; }
  else if (S.tab === 'vol') { insp = curveEditor(CURVES.vol, 'Volume', () => t.vol, v => { t.vol = v; }, src, g, col); body = [insp.el]; }
  else body = effects(t, col);
  const old = el.insp.querySelector('.panel'), key = S.sel + S.tab, top = old && old.dataset.key === key ? old.scrollTop : 0;
  const active = { pitch: t.semis || t.pitch.some(q => q.y), vol: t.vol.some(q => q.y !== 1), fx: t.fx.some(f => f.on) };
  el.insp.replaceChildren(h('div', { class: 'tabs', role: 'tablist', 'aria-label': mix ? 'Mix' : t.name }, h('span', { class: 'who', style: `background:${mix ? 'var(--ink)' : col}` }), Object.entries(tabs).map(([k, n]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(S.tab === k), class: active[k] ? 'used' : '', onclick: () => { S.tab = k; opened = null; inspector(); } }, n))), h('div', { class: 'panel', role: 'tabpanel', 'data-key': key }, body));
  const now = el.insp.querySelector('.panel'); now.scrollTop = top; now.querySelector('.fxb')?.parentNode.scrollIntoView({ block: 'nearest' });
}
const panText = v => Math.abs(v) < 0.01 ? 'Centre' : `${Math.round(Math.abs(v) * 100)} % ${v < 0 ? 'left' : 'right'}`;
let opened = null;
const loudOnly = (pk, part) => { const c = pk.slice(0, Math.max(2, Math.round(pk.length / 2 * part) * 2)), m = c.reduce((a, v) => Math.max(a, Math.abs(v)), 1e-6); return c.map(v => v / m); };
function effects(t, col) {
  const redraw = [], bars = []; insp = { draw() { for (const f of redraw) f(); } };
  const heard = () => { if (S.sel === 'mix') return out && loudOnly(out.pk, out.dry); const i = info.get(t.id); return i && loudOnly(i.pk, i.dry / i.len); }; // the sound as the effect gets it, in real time
  const setting = (f, q) => { // a slider, or a curve once it is automated
    const c = f.auto[q.k], flip = () => change(() => { if (c) delete f.auto[q.k]; else { const y = Math.min(1, Math.max(0, toPos(q, f.p[q.k]))); f.auto[q.k] = [{ x: 0, y }, { x: 1, y }]; } });
    if (c) { const e = curveEditor(paramCurve(q), q.n, () => f.auto[q.k], v => { f.auto[q.k] = v; }, heard, g, col); redraw.push(e.draw); return h('div', { class: 'auto' }, h('div', { class: 'ahead' }, h('b', {}, q.n), btn('Remove curve', flip, 'small')), e.el); }
    const b = slider(q, () => f.p[q.k], v => { f.p[q.k] = v; }, g); bars.push(b); return q.auto ? h('div', { class: 'prm' }, b, ibtn('curve', `Automate ${q.n}`, flip)) : b;
  };
  return t.fx.map((f, i) => {
    const E = EFFECTS[f.type], open = opened === f.type;
    const flip = v => { change(() => { f.on = v; if (v) opened = f.type; else if (opened === f.type) opened = null; }); };
    return h('div', { class: 'fx' + (f.on ? ' on' : '') }, h('div', { class: 'fxh' }, h('button', { type: 'button', class: 'nm', 'aria-expanded': String(open), onclick: () => { if (!f.on) flip(true); else { opened = open ? null : f.type; inspector(); } } }, h('b', {}, E.name), h('span', {}, E.hint)), h('button', { type: 'button', class: 'tg', role: 'switch', 'aria-label': E.name, 'aria-checked': String(f.on), onclick: () => flip(!f.on) }, h('i'))),
      open && f.on && h('div', { class: 'fxb' }, E.choice && segment('Type', E.choice.opts, () => f.p[E.choice.k], v => { g.begin(); f.p[E.choice.k] = v; g.end(); render(); }), f.type === 'eq' && (() => { const e = eqGraph(f, g, col, () => { for (const b of bars) b.refresh(); }); redraw.push(e.draw); return e.el; })(), E.params.map(q => setting(f, q)),
        E.flag && toggle(E.flag.n, () => f.p[E.flag.k], v => { g.begin(); f.p[E.flag.k] = v; g.end(); render(); }),
        h('div', { class: 'two' }, i > 0 && btn(`Move before ${EFFECTS[t.fx[i - 1].type].name}`, () => change(() => { [t.fx[i - 1], t.fx[i]] = [t.fx[i], t.fx[i - 1]]; }), 'small'), i < t.fx.length - 1 && btn(`Move after ${EFFECTS[t.fx[i + 1].type].name}`, () => change(() => { [t.fx[i + 1], t.fx[i]] = [t.fx[i], t.fx[i + 1]]; }), 'small'))));
  });
}
function transport() {
  if (!S.cur) return; const p = player.playing;
  el.foot.replaceChildren(ibtn('import', 'Import audio files', () => pick('audio/*,.wav,.mp3,.m4a,.aac,.aif,.aiff,.caf,.flac', true, importFiles)), ibtn('loop', 'Loop', () => { S.loop = !S.loop; player.setLoop(S.loop); transport(); }, S.loop ? 'act' : ''),
    ibtn(p ? 'stop' : 'play', p ? 'Stop' : 'Play', () => p ? player.stop() : play(), 'main'), h('button', { type: 'button', class: 'recb', 'aria-label': 'Record a layer', onclick: () => recordSheet() }, h('i'), 'Record'));
  if (board.length) el.foot.insertBefore(h('button', { type: 'button', class: 'ib paste', 'aria-label': `Paste ${boardName()}`, onclick: pasteLayers }, icon('paste'), h('span', {}, 'Paste')), el.foot.children[2]);
  el.foot.classList.toggle('four', board.length > 0);
}

/* ---------- copy, cut, paste: works across variants and sounds, and survives closing the app ---------- */
let board = (() => { try { const v = newVariant(); v.layers = JSON.parse(localStorage.foley_clipboard || '[]'); return upgrade({ variants: [v] }).variants[0].layers; } catch { return []; } })();
const setBoard = l => { board = l; try { localStorage.foley_clipboard = JSON.stringify(l); } catch {} transport(); };
const boardName = () => board.length === 1 ? board[0].name : plural(board.length, 'layer');
const listed = l => l.length === 1 ? l[0].name : plural(l.length, 'layer');
function copyLayers(l, word = 'Copied') { if (!l.length) return; setBoard(clone(l)); toast(`${word} ${listed(l)}. Open another variant or sound and tap Paste.`, word === 'Cut' ? 'Undo' : null, undoHere()); }
function cutLayers(l) { if (!l.length) return; const ids = l.map(x => x.id), copy = clone(l); change(() => { V().layers = V().layers.filter(x => !ids.includes(x.id)); S.sel = V().layers.at(-1)?.id || 'mix'; }); if (!V().layers.length) player.stop(); copyLayers(copy, 'Cut'); }
async function pasteLayers() {
  const v = V(), have = new Set(await store.clipIds()), good = board.filter(l => have.has(l.clip)); if (!S.cur || V() !== v) return;
  if (!good.length) { setBoard([]); toast('The copied recording no longer exists.'); return; }
  change(() => { for (const l of good) { const c = { ...clone(l), id: uid(), solo: false }; if (v.layers.some(x => x.color === c.color)) c.color = nextColor(); v.layers.push(c); S.sel = c.id; } S.tab = 'main'; });
  tl.scroll.scrollTop = 1e6; toast(`Pasted ${listed(good)}`, 'Undo', undoHere());
}
const duplicate = t => change(() => { const c = clone(t); c.id = uid(); c.color = nextColor(); V().layers.splice(V().layers.indexOf(t) + 1, 0, c); S.sel = c.id; });
const removeLayer = t => { change(() => { const a = V().layers; a.splice(a.indexOf(t), 1); S.sel = a.at(-1)?.id || 'mix'; }); toast(`Deleted ${t.name}`, 'Undo', undoHere()); };
function clipMenu() { // tapping the selected strip once more
  const t = T(), all = V().layers, paste = board.length > 0 && [`Paste ${boardName()}`, pasteLayers];
  if (S.sel === 'mix') { if (all.length || paste) menu('All layers', [all.length > 0 && ['Copy all layers', () => copyLayers(all)], all.length > 0 && ['Cut all layers', () => cutLayers(all)], paste]); return; }
  menu(t.name, [['Copy', () => copyLayers([t])], ['Cut', () => cutLayers([t])], paste, ['Duplicate', () => duplicate(t)], ['Split at hits', () => splitSheet(t)], ['Delete', () => removeLayer(t), 'danger']]);
}
addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey) || !S.cur || e.target.closest('input') || document.querySelector('dialog[open]')) return; const k = e.key.toLowerCase(), l = S.sel === 'mix' ? V().layers : [T()];
  if (k === 'c') copyLayers(l); else if (k === 'x') cutLayers(l); else if (k === 'v') { if (board.length) pasteLayers(); } else if (k === 'z') e.shiftKey ? step(S.redo, S.undo) : step(S.undo, S.redo); else return; e.preventDefault();
});
addEventListener('keydown', e => { if (e.code === 'Space' && S.cur && !e.target.closest('input,button,dialog')) { e.preventDefault(); player.playing ? player.stop() : play(); } });
addEventListener('recolor', () => { tl?.draw(); insp?.draw?.(); });

/* ---------- new layers ---------- */
const nextColor = () => { const u = V().layers.map(l => l.color); for (let i = 0; i < 8; i++) if (!u.includes(i)) return i; return V().layers.length % 8; };
async function addClip({ sr, ch }, name, { redo, start = 0 } = {}) {
  const m = measure(ch, sr), dur = ch[0].length / sr, clip = { id: uid(), sr, ch }; await store.putClip(clip);
  const gain = m.peak > 1e-4 ? Math.max(-12, Math.min(36, Math.round((-3 - 20 * Math.log10(m.peak)) * 10) / 10)) : 0;
  change(() => {
    if (redo) Object.assign(V().layers.find(l => l.id === redo.id), { clip: clip.id, dur, in: m.in, out: m.out, gain });
    else { const l = newLayer(clip.id, dur, { name, color: nextColor(), in: m.in, out: m.out, gain, start }); V().layers.push(l); S.sel = l.id; if (S.tab === 'fx' || S.tab === 'main') S.tab = 'main'; }
  });
  tl.scroll.scrollTop = 1e6; if (m.peak <= 1e-4) toast('That take is silent. Check the microphone.');
}
const nLayer = () => { let i = V().layers.length + 1; while (V().layers.some(l => l.name === 'Layer ' + i)) i++; return 'Layer ' + i; };
function recordSheet(redo) {
  player.stop(); let rec = null, off = false, turnNo = 0, lv = [];
  const time = h('output', { class: 'time' }, '0.0 s'), cv = h('canvas'), msg = h('p', { role: 'status' }), others = V().layers.filter(l => l.id !== redo?.id);
  const stop = h('button', { type: 'button', class: 'stopb', onclick: () => done(true) }, h('i'), 'Stop');
  const draw = () => { const w = cv.parentNode?.clientWidth; if (!w) return; const c = fitCanvas(cv, w, 96), n = Math.floor(w / 4); c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--rec'); lv.slice(-n).forEach((a, i) => { const q = Math.max(1, Math.min(1, a * 1.6) ** 0.6 * 45); c.fillRect(i * 4, 48 - q, 2.6, q * 2); }); };
  const d = sheet(redo ? `Record ${redo.name} again` : 'Recording', () => [h('div', { class: 'meter' }, cv), time, msg, stop, btn('Discard', () => done(false)),
    others.length > 0 && toggle('Hear the other layers (needs headphones)', () => conf.monitor, v => { conf.monitor = v; keep(); start(); })], { locked: true });
  async function done(save) {
    if (off) return; off = true; const r = rec?.stop(); d.close(); if (!save || !r || r.ch[0].length < 480) return; prime();
    const m = r.offset ? measure(r.ch, r.sr) : null;
    try { await addClip(r, nLayer(), { redo, start: m ? Math.max(0, r.offset + m.in) : 0 }); play(0); const l = redo ? T() : V().layers.at(-1), k = findHits(r.ch, r.sr, l.in, l.out).length; if (k > 1) toast(`${k} hits in this take.`, 'Split', () => { player.stop(); const q = V()?.layers.find(x => x.id === l.id); if (q) splitSheet(q); }, 9000); } catch (e) { fail(new Error('This take could not be saved: ' + (e.message || 'storage is full'))); }
  }
  async function start() { // also restarts the take when the headphone switch changes
    const me = ++turnNo; rec?.stop(); rec = null; stop.disabled = true; lv = []; draw(); time.textContent = '0.0 s'; msg.textContent = 'Starting the microphone…';
    try {
      const monitor = conf.monitor && others.length ? await job({ do: 'render', v: { ...clone(V()), layers: clone(others) } }) : null; if (off || me !== turnNo) return;
      const r = await record({ monitor, onLevel(p, t, lost) { if (off || me !== turnNo) return; lv.push(p); time.textContent = t.toFixed(1) + ' s'; draw(); if (lost || t > 120) done(true); } });
      if (off || me !== turnNo) { r.stop(); return; } rec = r; stop.disabled = false; msg.textContent = 'Make some noise. Silence at both ends is trimmed for you.';
    } catch (e) { if (me !== turnNo) return; off = true; d.close(); fail(e); }
  }
  start();
}
async function splitSheet(l) { // one take with several hits -> one variant per hit
  player.stop(); const clip = await store.getClip(l.clip); if (!clip) { toast('This recording is missing.'); return; }
  const pk = peaks(clip.ch.map(d => d.subarray(Math.round(l.in * clip.sr), Math.round(l.out * clip.sr))), 700), top = pk.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-6), shape = pk.map(v => v / top), span = l.out - l.in;
  let sens = 0.5, even = true, hits = [], act = null, heard = [], round = 0, frame = 0; const cv = h('canvas', { role: 'img', 'aria-label': 'Hits in this take' }), st = h('p', { role: 'status' }), H = 116, n = () => hits.filter(x => x.on).length;
  const X = (t, w) => (t - l.in) / span * w;
  const draw = () => {
    const w = cv.parentNode?.clientWidth; if (!w) return; const c = fitCanvas(cv, w, H), css = getComputedStyle(document.documentElement); let k = 0; c.font = '700 15px Barlow, system-ui'; c.textAlign = 'center';
    for (const x of hits) { const a = X(x.in, w), b = Math.max(a + 3, X(x.out, w)); c.fillStyle = x.on ? LEADER[l.color % 8] : css.getPropertyValue('--line'); c.fillRect(a, 24, b - a, H - 24); c.fillStyle = css.getPropertyValue(x.on ? '--ink' : '--mute'); if (x.on) c.fillText(String(++k), Math.min(w - 8, Math.max(8, (a + b) / 2)), 17);
      if (x === act) { c.strokeStyle = css.getPropertyValue('--ink'); c.lineWidth = 3; c.strokeRect(a + 1.5, 25.5, Math.max(1, b - a - 3), H - 27); } }
    c.fillStyle = css.getPropertyValue('--ink'); wave(c, shape, 0, w, 24 + (H - 24) / 2, (H - 24) / 2 - 6);
    st.textContent = !hits.length ? 'No hits found. Raise the sensitivity.' : hits.length === 1 ? 'Only one hit found. Raise the sensitivity to find quieter ones.' : !act ? 'Tap a hit to listen to it.' : act.on ? `Hit ${hits.filter(x => x.on).indexOf(act) + 1} of ${n()}` : 'This hit is left out.';
    skip.lastChild.textContent = act && !act.on ? 'Use this hit' : 'Leave out this hit'; skip.disabled = !act; const p = player.playing || heard.length > 0; all.replaceChildren(icon(p ? 'stop' : 'play'), p ? 'Stop' : 'Play all'); all.disabled = !p && !n();
    go.lastChild.textContent = n() > 1 ? `Make ${n()} variants` : 'Make variants'; go.disabled = n() < 2;
  };
  const level = x => even ? 20 * Math.log10(Math.max(x.peak, ...hits.filter(y => y.on).map(y => y.peak)) / x.peak) : 0;
  const cut = (q, x) => Object.assign(q, { in: x.in, out: x.out, gain: Math.min(36, Math.round((q.gain + level(x)) * 10) / 10) });
  const hush = () => { round++; heard = []; cancelAnimationFrame(frame); player.stop(); };
  async function listen(list) { // the hits as they will sound: this layer's settings and effects, without the other layers
    hush(); const me = round; if (!list.length) return; heard = list.map(hit => ({ hit, at: Infinity })); prime(); draw();
    try {
      const got = []; let len = 0;
      for (const hit of list) { const q = cut(clone(l), hit); Object.assign(q, { start: 0, mute: false, solo: false }); const b = await job({ do: 'render', v: { ...clone(V()), layers: [q] } }); if (me !== round) return; got.push({ hit, b, at: len }); len += Math.min(b.L.length, Math.round((hit.out - hit.in + 0.6) * 48000)) + 7200; }
      const total = Math.max(...got.map(x => x.at + x.b.L.length)), mix = { L: new Float32Array(total), R: new Float32Array(total) };
      for (const x of got) for (const c of 'LR') { const w = mix[c], d = x.b[c]; for (let i = 0; i < d.length; i++) w[x.at + i] += d[i]; }
      heard = got.map(x => ({ hit: x.hit, at: x.at / 48000 })); let on = false;
      const follow = () => { if (me !== round) return; if (player.playing) { on = true; const x = heard.findLast(y => y.at <= player.pos + 0.01); if (x && x.hit !== act) { act = x.hit; draw(); } } else if (on) { heard = []; draw(); return; } frame = requestAnimationFrame(follow); };
      follow(); await player.play(mix); if (me === round && !player.playing) { heard = []; cancelAnimationFrame(frame); draw(); }
    } catch (e) { if (me === round) { hush(); draw(); fail(e); } }
  }
  const all = btn('Play all', () => { if (player.playing || heard.length) { hush(); draw(); } else listen(hits.filter(x => x.on)); }, '', 'play');
  const skip = btn('Leave out this hit', () => { if (!act) return; hush(); act.on = !act.on; draw(); });
  const find = () => { hush(); act = null; hits = findHits(clip.ch, clip.sr, l.in, l.out, sens).map(x => ({ ...x, on: true })); draw(); };
  cv.addEventListener('click', e => { const b = cv.getBoundingClientRect(), t = l.in + (e.clientX - b.left) / b.width * span; const x = hits.find((q, i) => t >= q.in && t < (hits[i + 1]?.in ?? Infinity)); if (x) { act = x; listen([x]); } });
  const go = btn('Make variants', () => {
    hush(); const use = hits.filter(x => x.on), v = V(), id = l.id, from = S.vi;
    const made = use.map((x, i) => { const c = i ? copyVariant(v) : clone(v), q = c.layers[v.layers.findIndex(y => y.id === id)]; cut(q, x); return c; });
    d.close(); change(() => { S.cur.variants.splice(from, 1, ...made); }); goVar(from); toast(`Made ${made.length} variants.`, 'Undo', undoHere());
  }, 'pri wide');
  const g0 = { begin() {}, touch: () => find(), end() {} };
  const d = sheet(`Split ${l.name}`, () => [h('p', {}, V().layers.length > 1 ? 'Every hit becomes its own variant. The other layers and all effects are copied along.' : 'Every hit becomes its own variant, with the same effects.'), h('div', { class: 'split' }, cv), st, h('div', { class: 'two' }, all, skip),
    slider({ n: 'Sensitivity', min: 0, max: 1, def: 0.5, fmt: v => Math.round(v * 100) + ' %' }, () => sens, v => { sens = v; }, g0), toggle('Make all hits equally loud', () => even, v => { even = v; if (player.playing || heard.length) { hush(); draw(); } }), go], { onclose: () => { hush(); } });
  find();
}
function pick(accept, multiple, done) { const i = h('input', { type: 'file', accept, multiple, style: 'display:none' }); i.addEventListener('change', () => { if (i.files.length) done([...i.files]); i.remove(); }); document.body.append(i); i.click(); }
async function importFiles(files) { for (const f of files) try { const r = await decode(f); if (r.ch[0].length > r.sr * 300) throw new Error(`${f.name} is longer than 5 minutes.`); await addClip(r, f.name.replace(/\.[^.]+$/, '').slice(0, 40)); } catch (e) { fail(e); } }
async function addExample() {
  try {
    const x = example(), s = Object.assign(newSound('Sword hit'), { folder: conf.folder }), v = s.variants[0], add = async (c, o) => { const id = uid(); await store.putClip({ id, ...c }); const l = newLayer(id, c.ch[0].length / c.sr, o); v.layers.push(l); return l; };
    await add(x.swish, { name: 'Swish', color: 0, gain: 2 }); const c = await add(x.clang, { name: 'Clang', color: 1, start: 0.2, gain: -4 }); await add(x.thud, { name: 'Thud', color: 2, start: 0.2 });
    const r = c.fx.find(f => f.type === 'reverb'); r.on = true; r.p.decay = 0.9; c.pitch = [{ x: 0, y: 2 }, { x: 0.1, y: 0 }, { x: 1, y: 0 }];
    S.sounds.push(s); await store.putSound(s); store.persist(); openSound(s);
  } catch (e) { fail(e); }
}

/* ---------- game preview ---------- */
async function padSheet(s) { // random variants, overlapping, as an engine plays them
  const vs = s.variants.map((v, i) => ({ v, i })).filter(x => x.v.layers.length); if (!vs.length) { toast('Record or import a layer first.'); return; }
  player.stop(); prime(); let open = true, last = -1, timer = 0, on = false; const bank = [];
  const num = h('b', {}, '…'), big = h('button', { type: 'button', class: 'pad', style: `background:${LEADER[(vs[0].v.layers[0].color) % 8]}`, disabled: true, 'aria-label': 'Play a random variant' }, num, h('span', {}, 'Preparing…'));
  const hit = () => {
    if (!bank.length) return; let k = Math.floor(Math.random() * bank.length); if (bank.length > 1 && k === last) k = (k + 1 + Math.floor(Math.random() * (bank.length - 1))) % bank.length; last = k; // never the same one twice in a row
    pad.hit(bank[k], Math.pow(2, (Math.random() * 2 - 1) * conf.padPitch / 12)); num.textContent = bank[k].i + 1; big.classList.remove('hit'); void big.offsetWidth; big.classList.add('hit');
  };
  big.addEventListener('pointerdown', e => { e.preventDefault(); hit(); }); big.addEventListener('pointerup', () => pad.wake()); big.addEventListener('click', e => { pad.wake(); if (e.detail === 0) hit(); }); // detail 0: keyboard
  const loop = () => { clearTimeout(timer); if (!on || !open) return; hit(); timer = setTimeout(loop, conf.padGap); }, g0 = { begin() {}, touch() {}, end: keep };
  sheet(`${s.name} in the game`, () => [big,
    slider({ n: 'Random pitch', min: 0, max: 4, def: 0, step: 0.1, fmt: v => v ? '±' + v.toFixed(1) + ' st' : 'Off' }, () => conf.padPitch, v => { conf.padPitch = v; }, g0),
    toggle('Keep repeating', () => on, v => { on = v; loop(); }), slider({ n: 'Every', min: 60, max: 2000, def: 400, log: 1, fmt: v => Math.round(v) + ' ms' }, () => conf.padGap, v => { conf.padGap = v; }, g0),
    vs.length === 1 && h('p', { class: 'note' }, 'There is only one variant, so every tap sounds the same. Add variants or some random pitch.')], { onclose: () => { open = false; clearTimeout(timer); pad.close(); } });
  try { for (const x of vs) { const r = await job({ do: 'render', v: { ...x.v, layers: x.v.layers.map(l => ({ ...l, solo: false })) } }); if (!open) return; const [L, R] = trimSilence([r.L, r.R]); bank.push({ L, R, i: x.i }); if (bank.length === 1) { big.disabled = false; num.textContent = 'Tap'; } big.lastChild.textContent = plural(bank.length, 'variant') + ', in random order'; } } catch (e) { fail(e); }
}

/* ---------- export and backup ---------- */
const mb = n => n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : (n / 1e6).toFixed(1) + ' MB';
async function send(files, title) { // share sheet if there is one, otherwise a download
  if (navigator.canShare?.({ files })) { try { await navigator.share({ files }); return true; } catch (e) { if (e.name === 'AbortError') return false; if (e.name !== 'NotAllowedError') console.warn(e); else { toast('Tap Share once more.'); return false; } } }
  for (const f of files) { const u = URL.createObjectURL(f), a = h('a', { href: u, download: f.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); if (files.length > 1) await new Promise(r => setTimeout(r, 250)); } return true;
}
function exportSheet(list, one, onlyOne) {
  player.stop(); if (one) conf.all = !onlyOne; let run = 0, files = [], packed = null;
  sheet(list.length > 1 ? `Export ${list.length} sounds` : `Export ${list[0].name}`, () => {
    const st = h('p', { role: 'status' }), names = h('ul', { class: 'files' }), go = btn('Share', () => send(files), 'pri wide', 'share'), z = btn('Share as one ZIP', () => send([packed]), 'wide');
    async function make() {
      const me = ++run; files = []; go.disabled = z.disabled = true; names.replaceChildren(); keep();
      const ext = conf.format === 'ogg' ? '.ogg' : '.wav', mime = conf.format === 'ogg' ? 'audio/ogg' : 'audio/wav', todo = [], used = new Set(), split = new Set(list.map(s => s.folder || '')).size > 1; for (const s of list) { let base = s, k = 2; while (used.has(slug(base.name))) base = { ...s, name: `${s.name} ${k++}` }; used.add(slug(base.name)); s.variants.forEach((v, i) => { if (v.layers.length && (conf.all || !one || v === one)) todo.push([v, fileName(base, i) + ext, split && s.folder ? slug(s.folder) + '/' : '']); }); }
      if (!todo.length) { st.textContent = 'There is nothing to export yet. Record or import a layer first.'; return; }
      const res = [], raw = [];
      try { for (const [v, name, dir] of todo) { st.textContent = `Preparing ${res.length + 1} of ${todo.length}…`; const r = await job({ do: 'export', v, sr: conf.sr, format: conf.format, trim: conf.trim, mono: conf.mono }); if (me !== run) return; raw.push({ name: dir + name, data: r.data }); res.push(new File([r.data], name, { type: mime })); names.append(h('li', {}, h('span', {}, name), mb(r.data.byteLength))); } } catch (e) { fail(e); return; }
      files = res; if (raw.length > 1) packed = new File([zip(raw)], `${list.length > 1 ? 'foley_sounds' : slug(list[0].name)}.zip`, { type: 'application/zip' }); st.textContent = `${plural(res.length, 'file')} ready, ${mb(res.reduce((a, f) => a + f.size, 0))}.`; go.lastChild.textContent = `Share ${plural(res.length, 'file')}`; go.disabled = z.disabled = false; z.hidden = res.length < 2;
    }
    const set = (k, f = x => x) => [() => conf[k], v => { conf[k] = f(v); make(); }]; const bool = v => v === 'true'; setTimeout(make);
    return [one && one && list[0].variants.length > 1 && segment('Variants', { true: `All ${list[0].variants.length} variants`, false: `Only variant ${list[0].variants.indexOf(one) + 1}` }, ...set('all', bool)),
      segment('Format', { wav16: 'WAV 16 bit', wav24: 'WAV 24 bit', ogg: 'OGG (small)' }, ...set('format')), h('div', { class: 'two' }, segment('Sample rate', { 48000: '48 kHz', 44100: '44.1 kHz' }, ...set('sr', Number)), segment('Channels', { false: 'Stereo', true: 'Mono' }, ...set('mono', bool))),
      toggle('Cut silence at start and end', () => conf.trim, v => { conf.trim = v; make(); }), names, st, go, z];
  }, { onclose: () => { run++; } });
}
async function backup() {
  let file = null; const began = Date.now(), st = h('p', { role: 'status' }, 'Collecting your sounds and recordings…'), go = btn('Share backup', async () => { if (await send([file])) { conf.backupAt = began; conf.snooze = 0; keep(); if (!S.cur) list(); } }, 'pri wide', 'share'); go.disabled = true;
  sheet('Back up everything', () => [h('p', {}, 'One ZIP with every sound, all settings and the original recordings. Keep it on Drive or your PC.'), st, go]);
  try {
    const ids = [...new Set(S.sounds.flatMap(s => s.variants.flatMap(v => v.layers.map(l => l.clip))))], files = [{ name: 'foley.json', data: new TextEncoder().encode(JSON.stringify({ app: 'foley', version: 1, folders: folders(), sounds: S.sounds })) }];
    for (const id of ids) { const c = await store.getClip(id); if (c) files.push({ name: `recordings/${id}.wav`, data: wav(c.ch, c.sr, 32) }); }
    const n = new Date(), day = [n.getFullYear(), n.getMonth() + 1, n.getDate()].map(x => String(x).padStart(2, '0')).join('-'); file = new File([zip(files)], `foley_backup_${day}.zip`, { type: 'application/zip' }); st.textContent = `${plural(S.sounds.length, 'sound')} and ${plural(files.length - 1, 'recording')}, ${mb(file.size)}.`; go.disabled = false;
  } catch (e) { st.textContent = 'The backup failed: ' + e.message; }
}
function readWav(b) { const v = new DataView(b), c = v.getUint16(22, true), sr = v.getUint32(24, true), d = new Float32Array(b.slice(44)), n = d.length / c; return { sr, ch: Array.from({ length: c }, (_, k) => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = d[i * c + k]; return o; }) }; }
async function restore(f) {
  try {
    const z = await unzip(f), j = z.get('foley.json'); if (!j) throw new Error('This ZIP is not a Foley backup.');
    const data = JSON.parse(new TextDecoder().decode(j)), have = new Set(await store.clipIds()); let n = 0, same = 0;
    for (const [name, b] of z) { const m = name.match(/^recordings\/(.+)\.wav$/); if (m && !have.has(m[1])) await store.putClip({ id: m[1], ...readWav(b) }); }
    for (const s of data.sounds) { upgrade(s); const old = S.sounds.find(x => x.id === s.id); if (old && old.updated === s.updated) { same++; continue; } if (old) { s.id = uid(); s.name += ' (backup)'; } await store.putSound(s); S.sounds.push(s); n++; }
    for (const f of data.folders || []) addFolder(f); list(); toast(`Restored ${plural(n, 'sound')}.` + (same ? ` ${same} already here.` : ''));
  } catch (e) { fail(e); }
}

/* ---------- start ---------- */
(async () => {
  try { S.sounds = (await store.sounds()).map(upgrade); store.sweep(S.sounds, board).catch(() => {}); } catch (e) { fail(new Error('This browser does not let Foley store sounds. Private mode is a common reason.')); }
  list();
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller, reg = await navigator.serviceWorker.register('./sw.js').catch(() => null);
    reg?.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed' && had) toast('A new version is ready.', 'Reload', async () => { await flush(); navigator.serviceWorker.addEventListener('controllerchange', () => location.reload()); w.postMessage('go'); }, 0); }); });
  }
})();
if (/^(localhost|127\.)/.test(location.hostname)) window.__foley = { S, conf, list, player, addClip, get out() { return out; }, get tl() { return tl; } }; // for the tests
