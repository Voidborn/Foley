# Foley

Record, layer and shape sound effects on an iPhone. A web app with no build step and no server: everything, recordings included, stays on the device.

## Install on the iPhone

1. Open the page in Safari.
2. Tap Share, then **Add to Home Screen**. Do this before recording: the Home Screen app has its own storage.
3. Open Foley from the Home Screen and allow the microphone.

iOS can delete website data if the Home Screen app is removed. Use **Back up everything** in the ••• menu now and then.

## Sound on the iPhone

Safari mutes web apps in silent mode unless they act like a music player, and then iOS shows its music controls. Foley opens the sound connection only while something plays. The ••• menu has a switch for people who would rather follow silent mode.

## Publish

Settings → Pages → Deploy from a branch → `main`, folder `/ (root)`.

With every release, raise `VERSION` in `sw.js`. Phones then offer the new version the next time the app is opened.

## Code

| File | What it does |
| --- | --- |
| `js/dsp.js` | All sound processing, used by the preview, the export and the tests |
| `js/worker.js` | Runs it off the main thread and caches finished layers |
| `js/clean.js` | Noise removal |
| `js/vendor/` | OGG Vorbis encoder, [wasm-media-encoders](https://github.com/arseneyr/wasm-media-encoders) 0.7.0 |
| `js/hits.js` | Finds the separate hits in one take |
| `js/audio.js`, `js/rec-worklet.js` | Playback, microphone, file import |
| `js/model.js` | What a sound consists of, effect settings, presets, file names |
| `js/timeline.js`, `js/curve.js`, `js/eq.js`, `js/ui.js` | Layer view, curves, EQ graph, controls |
| `js/store.js`, `js/zip.js` | Storage on the device, backups |
| `js/main.js` | Screens and everything that connects them |

Run it locally with `python3 -m http.server` and test the sound processing with `npm test`.

The font is Barlow Semi Condensed under the SIL Open Font License, see `fonts/LICENSE.txt`.
