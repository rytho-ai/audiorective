# DAW Studio development

[Back to DAW Studio](./README.md)

## Run

From the repository root:

```sh
pnpm -r build
pnpm --filter @audiorective/daw-studio dev
```

The dev server listens on `127.0.0.1:5380` (`--strictPort`). To use another port, pass it through: `pnpm --filter @audiorective/daw-studio exec vite --host 127.0.0.1 --port 5390`.

## Skins

Use the five buttons above the transport to change the palette and arrangement waveform together. Midnight shows filled waveforms, Canvas traces both edges, Slate groups peaks into bars, Orchid draws a single peak envelope, and Gold traces both edges over a solid fill. An agent changes the skin with `set_skin`; the person gets a message with an Undo button, because a skin is a browser preference and not part of the song. Switching keeps the same song, scroll position, track heights and zoom. Settings > General also offers Follow system, which selects Canvas in light mode and Midnight in dark mode. The browser remembers the choice.

## Smoke checks

```sh
pnpm --filter @audiorective/daw-studio smoke
```

Each smoke starts its own Vite server on a free port and drives the real UI in Chromium (Playwright). Together they cover:

- `tokens`: no literal colour (hex, rgb(), hsl(), named) in `src/**/*.css` or `.ts` outside `theme.css` and `colors.ts` (track identity palette); no browser.
- `boot`: the demo song loads, plays and the master level rises above silence.
- `projects`: the start screen, several stored projects, rename/duplicate/delete, `.dawproject` import, autosave migration.
- `start`: the start grid, filter chips, recipes, covers, previews and the phone layout.
- `reference`: a song built from an empty project with a virtual MIDI input and fake microphone, the bundled Oxo Synth2, edits, undo/redo, save/reopen in a fresh context, mix and stem export with audible output.
- `recovery`: a recording checkpoint reopened after a renderer crash.
- `session`: quantized scene launch, one-shot clips, return to the arrangement, capture to the arrangement; the agent's `session_*`, `transport` and `set_skin` tools next to a person's clicks.
- `timeline-scenes` (one part: `node smoke/timeline-scenes.mjs demo|sound|midi|tempo|frames|agent`): sections, blocks of bars, the loop region and the whole song become scenes. The scene of a small song is compared sample by sample with a render of its section, and its notes with the ones the Arrangement plays.
- `mixer`: sends and bus routing changed with the mouse, checked with offline renders and Undo.
- `settings`: the settings panel, MIDI hot-plug, channel filter, routing and MIDI Learn, export defaults, autosave.
- `themes`, `i18n`: theme and language switching, label overflow and clipping in both languages.
- `listen`, `pitch` (each also in English): range audition and looping, per-pitch mute and solo.
- `samples`: import with content de-duplication, preview off the transport, place on a track, a pad's sample lease.
- `fades`: clip fades, clip gain, clip gain automation and clip / range audition, in the UI and as offline renders.
- `rhythm`: the Pads tab as a track's saved sampler: kit creation, assigning a sample and a choke group (one Undo step each), pattern notes in a clip, pads by click / key / MIDI, choke live and in an offline render, save and reopen.
- `export`: the sharing notes dialog, the stems export's progress bar and Cancel, the audio-fallback ZIP (entries, CRCs, cancellation, effect and WebCLAP audio, many-track omission).
- `editor`: the plug-in's own editor, parameter read-back, a changed patch saved and reopened, pause, file-backed playback.
- `plugin-window`: the floating windows of the plug-ins' own editors: size, drag, front and back, a small page, Undo, another song.
- `catalogue`: the browser's Plug-ins tab: every plug-in has a picture, a group and a text in both languages; adding by button and by drag, swapping an instrument, Undo, search, the licence page, save and reopen. Adding needs the files of `mno`, `tapa` and `signalsmith-basics` and prints a SKIP line without them. `node smoke/catalogue.mjs all 1/4` adds every installed plug-in once (here the first quarter) and checks its window at 1440 x 900 and 1280 x 720; `SHOTS_DIR` keeps screenshots.
- `dock` (also in English): the dock's resize handle (mouse, keys, limits, remembered) and the status line / activity log.
- `warp-auto` (run in Chinese and English): a rendered 100 BPM loop is analysed and the clip becomes warped on the song's bars, a tempo edit from the transport's tempo field keeps it warped on the same beats while the transport plays, the Warp toggle and its Stretch or Repitch mode go off and on, a marker dragged in the Waveform tab moves as one undo step, in both themes (`SHOTS_DIR` keeps screenshots; without the model file the clip is warped with the toggle and the analysis step is skipped).
- `warp`: warp markers and clip stretch on the built-in Signalsmith engine, no setup: markers added and dragged by pointer, clicks in an offline render land within 5 ms of their anchors, undo / redo, save and reopen, a sine's pitch through a ratio stretch and an Alt-drag.
- `stretch` (needs `DAW_STRETCH_WASM`, the optional Rubber Band engine) and `webclap` (needs `DAW_WEBCLAP_EFFECT_WASM`): print a SKIP line and pass when the file is not given.

A single check runs with `pnpm --filter @audiorective/daw-studio smoke:<name>`.

## Fonts

Inter (variable) and JetBrains Mono (Regular, Bold) ship in `src/assets/fonts/` (SIL OFL, licences and version/sha256 in `NOTICES.md` there), loaded by `@font-face` in `theme.css`, so the look is the same offline and inside a hosted page. Traditional Chinese is not bundled (Noto Sans TC is several MB): the font stack falls back to the system's PingFang TC, Microsoft JhengHei or Noto Sans CJK TC.

## Features

- Arrangement with MIDI and audio tracks, clip split/trim/move, loop region, overview mini-map, sections, undo and redo.
- Piano roll and step grid, MIDI input and microphone recording, recording recovery checkpoints.
- Pads tab: a MIDI track's saved sampler as pads. Each pad is one zone (one key, a sample, a choke group such as the hats' shared `hat`), saved in the project; the pattern is notes in a clip of that track (the step grid over the clip). Hit by click, the letter on the pad or the pad's MIDI note; the studio no longer uses the library's `PadBank`.
- A dock whose height you drag (or set with the keys) and an activity log with a status line: every toast is also listed with its time.
- Session view (clip launcher) with scene capture into the arrangement, and scenes made from the arrangement (the button next to Follow).
- Mixer with groups, effect returns, sends and track effects; WebCLAP devices.
- Audio clip editor: gain, fades, automation, Warp (the clip follows the song's tempo in real time, with a Stretch or Repitch mode and draggable markers on the song's beats), and offline time stretch with anchor markers for a clip that stays in seconds. The pitch-preserving stretcher is the library's Signalsmith engine (`signalsmith-stretch`, installed with the app, nothing to load); a Rubber Band `.wasm` of your own can replace it from the Waveform tab. Stretching renders offline (about 0.6 s per 30 s of audio) and does not limit its output: a stretched clip can peak up to about +2.5 dB, so the tab shows a warning when it does.
- Sample library, project storage in IndexedDB, `.dawproject` save/open, mix and stem export.
- MIDI device settings with MIDI Learn, themes, Traditional Chinese and English UI.

## Comments

Time-anchored comments (`src/views/comments/`). **C** (or the 評語 tool in the 段落 corner) enters comment mode: a click on a lane places a point comment on that track, a drag a range; on the ruler it is a whole-song comment. Placement snaps to the arrangement snap (Alt = free), the card takes text (Ctrl+Enter sends, Esc cancels) and comment mode ends after one comment. Lane comments are badges with the track's open count in its header; ruler comments are pins; threads open in a popover (reply, resolve / reopen, jump, delete with a confirmation), and the collapsible list on the right (filters 全部 / 未解決 / 助理 / 我) scrolls the timeline to a comment and opens its thread.

- **Storage.** The `studio.comments` extension of the song (saved in the .dawproject, undoable: every change is one `project.edit` under the writer's id; its `summary` shows the conversation to an MCP agent). A comment is `{ id, author, start, end?, trackId?, text, resolved, createdAt, replies[] }`.
- **Anchoring.** To song time in quarter-note beats, not to clips: moving a clip leaves the comment on its bar, a tempo change keeps it on the same bar. Deleting a track writes nothing: a comment whose track is gone is drawn on the ruler as a song-wide one, and undoing the deletion puts it back on its lane.
- **Assistant.** The assistant panel's 留一則評語 is a scripted step (like its other tasks) that reads the song and leaves a range comment under the writer id 助理, shown in the agent colour. Nothing replies on its own.

**`analyze_beats` for an external agent.** The MCP bridge also serves `analyze_beats { clipId, save? }` (`src/views/mcp/tools.ts`, shared detection in `src/views/wave/clip-beats.ts`, the same code the tab runs, including the worker and the cache). It returns `bpm`, `tempoCandidates`, `beatCount`, `downbeatCount`, `beatsPerBar`, `confidence` (`confident`, or `weak` with `weakness` `few`, `short` or `irregular`: the studio's own rule, so a weak tempo is a guess), `firstBeats` (first 8, in recording seconds), `cached`, `existingGrid` and `saved`. Saving is one Undo step under the writer id 助理 and only the beat grid: the song's tempo and the clip are untouched. `save` omitted saves only when the clip has no grid yet (a person's edited grid is not overwritten), `true` replaces it, `false` only reports. Errors name the cause: unknown clip, a clip that is not audio, a missing or unreachable model, or a large non-default model the person has not yet approved in the tab. The `mcp` smoke renders a 100 BPM drum loop, calls it and checks the tempo within 1% (it skips that check, with a note, when the model file is missing).

## Session tools for an agent

`src/views/mcp/session-tools.ts` lets an agent play the Session next to a person. `session_launch` and `session_stop` act on a boundary (`quantize`; `none` is at once), because an agent answers in seconds and cannot hit a moment. They go through `src/views/session/play.ts`, the code behind the grid. `session_status` says what plays, what waits and how far the next boundaries are, and can wait for a bar line or for anything to differ from what the agent saw last. A launch onto a track that already has a waiting change answers `conflict` with that queue. `transport` plays, pauses and stops at once. When the browser still blocks sound, the tools ask for a click on the page. Playing is not in the Undo history and leaves the person's view, selection and launch settings alone.

`timeline_to_scenes` is the button next to Follow (`src/views/session/from-timeline.ts`). Every slot lasts exactly its section. A track that rests gets a silent clip, because an empty slot hands the track back to the arrangement. Audio stays a window of its recording when one plain clip fills the section; anything else (several clips, a late start, a loop, a cut fade, uneven warp markers) is rendered without the track's effects, volume and pan, which the slot plays through again. Track automation stays on the timeline. One known difference: on a track without inserts that mixes mono and stereo clips and is panned to a side, the mono clips are up to 3 dB louder in the scene.

## Bundled WebCLAP plug-in

The studio ships a locally bundled MIT-licensed Oxo Synth2 WebCLAP instrument based on [open-webclap](https://github.com/andremichelle/open-webclap). The trial binary came from a fork build with uncommitted changes, documented in `public/plugin/oxo-synth2.wclap/NOTICES.md`; it is not an upstream release artifact. The bundle includes its `LICENSE` and `NOTICES.md`.

The studio also ships the MIT-licensed [Signalsmith Basics](https://github.com/Signalsmith-Audio/basics) WebCLAP effects (Chorus, Frequency Shifter, ...; copyright Signalsmith Audio / Geraint Luff) as an unmodified `module.wasm` from the [WebCLAP examples](https://github.com/WebCLAP/examples/tree/main/signalsmith-basics) build, in `public/plugin/signalsmith-basics.wclap/` with its `LICENSE` and `NOTICES.md` (source, sha256, what was omitted). It is not in the device picker; the `webclap` smoke loads it by URL (`/plugin/signalsmith-basics.wclap`, CLAP ID `uk.co.signalsmith.basics.freq-shifter`), and `DAW_WEBCLAP_EFFECT_WASM` can point the smoke at another `module.wasm`. The host worklet in `packages/host/` is an adapted copy of the open-webclap MIT test host.

The `.dawproject` file stores CLAP identity, device state and a bundle URL; it does not embed the WebCLAP bundle. A project that names another bundle loads it only after the person approves that URL in the settings.

## Plug-in catalogue

The browser's **Plug-ins** tab offers 48 WebCLAP plug-ins from 42 bundles. The files are not in Git (358 MB). One command downloads them to `public/plugin-catalogue/`:

```sh
pnpm --filter @audiorective/daw-studio plugins            # all, about 200 MB to download
pnpm --filter @audiorective/daw-studio plugins mno dexed  # only these, next to the ones already there
```

Without the files the tab says how to get them, and the rest of the studio works as before. The deploy workflow downloads all of them. A pull request's preview gets all of them when it changes the catalogue or the way it is delivered, and five small bundles otherwise.

- `plugins/catalog.json` pins each bundle by address and sha256 and names its author, licence and source. `plugins/fetch.mjs` checks the hash, refuses a file over 25 MiB (Cloudflare serves no larger static file) and writes `licences.html` with every licence, notice and source.
- `plugins/shots/` holds a picture of each plug-in's own window. The texts are in `src/i18n/*/plugins.ts`.
- To add a plug-in: add its bundle and its entry to `catalog.json`, a picture and the text in both languages, then run `plugins` and the `catalogue` smoke.
- An effect goes onto an audio track, a bus, or a MIDI track that a plug-in instrument plays. On a MIDI track with a built-in instrument it is refused: as soon as a MIDI track has a plug-in, the engine plays the notes into the first one and leaves the built-in instrument out, so the track would be silent.
- A listed plug-in loads its files from the studio's own address, so a saved song opens again without asking.

**Licences.** The plug-ins are not covered by this repository's MIT licence. Most are GPL or AGPL, and most are unofficial ports. Whoever serves the files also has to offer their licence texts and exact source; the licence page links to them. Read [the licences](./plugins/catalog.json) before using the catalogue in a product of your own.

Still open: the files and their source stay on their publishers' GitHub pages, and we keep no copy. When a source link stops working, take the plug-in out of the catalogue until we host its source ourselves.

## Beat analysis

The Waveform tab's **Analyze beats** runs Beat This! (`@audiorective/analysis/beats`) with onnxruntime-web in a Worker, shows a beat ruler (x2, /2, tap tempo, "bar 1 here", tempo candidates) and **warps the clip to the song** (`warpFromBeats` from `@audiorective/daw`): a trusted analysis puts the clip on the song's bars in the same undo step and it follows the tempo from then on; a weak one leaves it alone and says why. **Re-warp from beats** does it again from the saved grid, and the Warp toggle turns it off and on. The grid is saved in the song (`studio.beats` extension). Settings → Beat analysis lists the beats analyzers of the package catalog (`catalog("beats")`, default `defaultAnalyzerId("beats")`, name and download size each) and stores the chosen catalog id (`analysisModel`); the model file field below it stays: the default path means the copy beside the app for the small model and the pinned download for another, and a URL ending in `#sha256=<64 hex digits>` runs the chosen analyzer on your own file. The small model is not in git: copy `beat_this_small0.onnx` to `public/models/` (see `public/models/NOTICES.md`); the `beats` smoke prints SKIP without it. onnxruntime-web's wasm and loader are emitted as hashed assets with relative URLs, so a build with `--base ./` works under any subpath.

## Transient markers

The Waveform tab's **Find transients** runs DDC (`@audiorective/analysis/onsets`, `ddcOnsetsAnalyzer`) with onnxruntime-web in a Worker and draws where sounds start: a strip of triangles above the waveform and faint lines through it. They are a suggestion layer for slicing: finding them writes nothing to the song. **Show markers** hides or shows them (the `showOnsets` setting), a click on the strip (or the left and right arrow keys, with the strip focused) selects a marker, and **Split at selected marker** cuts the clip there with the arrangement's own split (`splitAt`, one undo step). Settings > Audio analysis has the **Transient threshold** (`onsetThreshold`, 0.05 to 0.90, default 0.20: lower finds more, fainter hits). Results are cached in IndexedDB per audio content hash and threshold (`studio-onset-cache`), so the same audio is never analysed twice, and the session remembers them per recording, so a clip cut from an analysed file-backed recording shows its share of the markers without a new run. **Split at selected marker** also hands each piece the markers inside it (`carryOnsets`, inside the same undo step), so the tab that opens for the pieces shows them at once even for audio held in memory, whose pieces do not share a recording; a marker exactly at the cut belongs to the right piece. Cutting a clip any other way (the arrangement's split key) still starts the pieces without markers, and a project that is saved and reopened forgets the markers of the session until Find transients runs again. The model (1.3 MB) and its front-end table (0.3 MB) download from a pinned Hugging Face revision on the first run and are verified by SHA-256 before use; that is far below the 30 MB the beat analysis asks about, so there is no approval step (see `public/models/NOTICES.md`). The `onsets` smoke renders a 100 BPM drum loop and checks the markers, the toggle, the cache, the split and its undo; it answers the model downloads from local files and prints SKIP without `DDC_MODEL=/abs/path/ddc.onnx`. The `onsets-split` smoke (part of `smoke:onsets`) imports a WAV through the Samples browser (or the file in `SPLIT_AUDIO`, for example an mp3), splits at a marker chosen with the arrow keys and checks that both pieces start and end at the marker (project seconds and source frames, the right piece playing the source from the cut), that Undo gives one clip back, that each piece shows its markers without a new run, that the pieces survive autosave and a reload, and that a piece of a saved `.dawproject` (backed by its media, `startFrame` and `frameCount`) splits the same way; `SPLIT_SHOTS=/abs/dir` writes the before and after screenshots.

## Chords

The Waveform tab's **Find chords** runs LV-Chordia (`@audiorective/analysis/chords`, `lvChordiaAnalyzer`) with onnxruntime-web in a Worker and draws which chord sounds when: a lane of named blocks above the waveform (`C`, `Am7`, `D/F#`, `N.C.` for no chord, in the display form of `chordLabel`; hover a block for its Harte label) and faint dashed lines through the waveform where the chord changes. It is a suggestion layer: finding chords writes nothing to the song and nothing in the lane is editable. **Show chords** hides or shows the lane (the `showChords` setting). Results are cached in IndexedDB per audio content hash (`studio-chord-cache`), so the same audio is never analysed twice, and the session remembers them per recording, so a clip cut from an analysed file-backed recording shows its share of the chords without a new run. The model (9.6 MB, with two small tables and one tuning plan: 9.8 MB) downloads from a pinned Hugging Face revision on the first run and is verified by SHA-256 before use; the Soxr resampler it needs is the 99 KB wasm the analysis package ships, which the build emits as a hashed asset next to the worker (it is LGPL-2.1-or-later: see `public/models/NOTICES.md`). The `chords` smoke renders a C - Am - F - G progression and checks the lane, the toggle, the cache and that the song is untouched; it answers the model downloads from local files and prints SKIP without `LV_MODEL=/abs/path/lv_chordia.onnx`.
