---
title: Choose an audio capability
---

Find the interaction you want, then open the named guide for the API and its examples. Package names below use the `@audiorective/` scope. See [Installation](./installation.md) for package entry points and [Rules in depth](./rules-in-depth.md#choosing-a-capability-full-notes) for additional examples.

## Notes, recording and loops

<!-- prettier-ignore -->
| Task | Use | Pitfall |
| --- | --- | --- |
| One-shot hits, pads, SFX, a keyboard of one sound; overlapping voices | core `Sampler` (`trigger`/`noteOn`/`noteOff`) over a note name, an `AudioBuffer` (`offset`/`duration` for grains) or a voice factory; `core-playback.md` | `WavePlayer` (one playhead); hand-written oscillator start/stop/cleanup |
| Step patterns, drum machine, humanize, ratchets, choke groups | `clock` + `sequencer` `StepSequencer`; for chokes `onHit` triggers a `PadBank` pad and returns `() => voice?.stop()`; `sequencer.md#standalone-drum-machine`; patterns switched on a bar line: `launcher-advanced.md#pattern-clips` | a hand-rolled `window.own` loop; a forked sequencer; `voice.stop(when)` |
| Fire your own synth, worklet or grain on every step; port a page that plays notes from a timer | `clock`: `clock.attach({ schedule })` with `clock.clicks(window, { pulse: 0.5 })`, position from `clock.beat`; `clock.md#run-your-own-code-on-every-step` | `setInterval` / `setTimeout` that plays notes; `while (next < context.currentTime + 0.1)` with its own step counter |
| A step grid that edits notes of a project MIDI clip (saved pattern, linked clips, Undo) | `widgets` `mountStepGrid(root, { sequencer: stepGridModel(clip.midi, { lanes, edit }) })`; `widgets-advanced.md#step-grid-over-a-midi-clip` | a `StepSequencer` for saved patterns (second note store) |
| Mute or solo one pitch (a drum lane) of a MIDI track | `workspace.setPitchMute(trackId, pitch, on)` / `setPitchSolo`, `filters: { workspace, trackId }` in `stepGridModel`; `daw-arrange.md#mute-and-solo-a-pitch` | dropping notes from the clip, `setTrackMuted` |
| Live notes (on-screen keys, Web MIDI, pads) on a project MIDI track | `workspace.playNote(trackId, { pitch, velocity }).noteOff()`, `releaseNotes`; `daw-arrange.md#play-a-live-note` | a second sampler wired to `workspace.output` |
| Record the microphone on a bar for N bars | `recorder` `MicrophoneInput.open` → `mic.connect(recorder)` → `recorder.record({ quantize, length })`, `clock.attach(recorder)`; `channels: 1` is a mono mix; `recorder.md` | hand-wired `getUserMedia` + `MediaStreamSource`, bar math, `MediaRecorder` |
| A loop station: record a take and loop it in sync | `clock` + `recorder` + `launcher`: `record({ quantize: "1m", length: "2m" })`, copy the take to an `AudioBuffer`, `track.setClip(slot, { buffer, loop: true })`, `clip.launch({ at: take.startBeat + bars })`; `recorder.md` | `offsetBeats` lateness math, a private PCM copy |
| Overdub or punch in/out on a loop | recorder `overdub(loop, take, { loopStartBeat, bpm })` / `punch(...)`, then `clip.configure({ buffer })`; `recorder.md` | summing frames by hand |
| Capture a phrase after playing it | Feed `AudioRecorder` chunks to `RollingAudioBuffer` and read the retained frames. See [Keep recent audio](recorder.md#keep-recent-audio). | Keeping an entire session in memory |
| Resample a bus or the master | a second `AudioRecorder` whose `input` the bus feeds; `clock.attach(recorder)` | `MediaRecorder` on a destination stream |
| A long take (DJ set, podcast) to a WAV file | `record({ onChunk })`, chunks through core `encodeWavData`, then `encodeWavHeader(format, frames)`; `core-pcm.md` "A long recording, written in pieces" | a buffered take into `encodeWav`, a hand-made RIFF header |
| A click, hi-hat lane or pattern as a launcher clip | launcher `{ scheduler }` clip holding a `StepSequencer`; `launcher-advanced.md#pattern-clips` | a second clock or private timer |
| Play a loaded clip starting on the next bar | `WavePlayer`: `clock.attach(player)`, `player.play({ quantize: "1m" })`; `player.md` | `Math.ceil(beat / bar) * bar` |

## MIDI and tuning

<!-- prettier-ignore -->
| Task | Use | Pitfall |
| --- | --- | --- |
| Play MIDI notes in time (clip, file, take), edit while playing | `midi` `MidiClip` (beats, velocity 0..1; `clock.attach(clip)`, `clip.edit(...)`) into a `Sampler`, `WebClapHost` or `{ noteOn, noteOff }`; `midi.md` | a hand-rolled note scheduler; seconds or velocity 0-127 |
| Notes between the semitones (19-EDO, just intonation, bends) | note `detune` (cents) and `expression: { pitch?, gain?, timbre? }`; a scale function returning `{ pitch, detune }`; `midi.md` (Notes beyond twelve tones) | rounding to the nearest semitone |
| A modular synth or drum patch where each note bends, swells or changes tone on its own | `midi/web` `MidiToCv`: `noteOn(note, { detune, expression })`, or a `MidiClip` whose notes have them; per-voice jacks `pitch`, `velocity` and `timbre`; `midi.md` (Shape one note at a time) | the shared `bend`, `mod` and `ccA` jacks, which move every voice |
| MIDI track sounds that travel inside the song file (a drum kit, a sample instrument) | `project.setTrackSampler(trackId, { zones })` with `chokeGroup` per zone; `daw-workspace.md` (Sampler saved in the song) | `WorkspaceOptions.instruments`, base64 samples in an extension |
| A whole song or track in another scale (19-EDO, pelog, Scala) | a `Tuning` table with `project.setTuning` / `setTrackTuning`, `tuningFrequency`; `daw-arrange.md` (Tuning tables) | per-note `detune` maths |
| A MIDI clip fixed in seconds (does not move with tempo) | `project.addMidiClip(trackId, { duration, notes, timeBase: "seconds" }, startSeconds)`; `daw-arrange.md` (MIDI clips in seconds) | beats clips with compensated times |
| Record MIDI notes from a keyboard | `midi/web` `MidiRecorder`: `clock.attach(recorder)`, `await recorder.record({ quantize, length })` → `MidiTake`; `midi.md` | raw `midimessage` listeners, manual note pairing |
| Play a MIDI keyboard live into a synth | `midi/web` `MidiKeyboard.open(context, { instrument })` from a click; `midi.md` | decoding status bytes yourself |
| A staff from MIDI notes: note values, ties, triplets, spelling, keys, meters, drum staves | `score` `layoutStaff(notes, uniformMap([4, 4], bars), spelling)`, `layoutDrumStaff`, `INSTRUMENTS`; `score.md` | writing your own beaming and tie rules, a second note store |
| Marks on notes (articulations, dynamics, slurs, chord symbols) that change the sound, and your own marks | `score` `defineMark`, `builtinRegistry().with(mark)`, `soundOf`, `layerClip`; `score.md` (Marks) | mutating `expression` curves by hand where a mark should own them |
| Repeats, endings, Segno, Coda, D.S. played back in order | `score` `playbackOrder`, `unrollNotes`; `daw/score` `createPlayback(project)` for a second project to play; `daw-score.md` | looping the clip and counting passes yourself |
| Read or write MusicXML | `score/musicxml` `importMusicXml`, `exportMusicXml`; `daw/score` `importScore`, `exportScore` for a Project; `score.md` (MusicXML) | scraping the XML with regular expressions |
| Notation data saved in the song, with undo, authors and agent operations | `daw/score` `partsExt`, `marksExt`, `syncScore`, `setMarkOperation`, `writeRangeOperation`; agent-writable app data goes through `defineOperation`; `daw-score.md` | marks in a side store, an agent writing the extension directly |

## DJ controls and analysis

<!-- prettier-ignore -->
| Task | Use | Pitfall |
| --- | --- | --- |
| A DJ mixer or DJ app: EQ with kill, crossfader curves, timed blend, headphone cue, sends | the DJ mixer recipes in `effects-mixing.md` (three-band isolator with kill; blend by `setTargetAtTime`); `Channel.send()` returns a `Send` | `Equalizer` for a kill, a second `AudioContext` for the cue |
| A DJ controller or MIDI knobs, faders, jog wheels (CC, 14-bit, relative, soft takeover, MIDI learn) | `midi/web` `MidiInputs.open()` re-emits raw messages; the DJ controller recipes in `midi.md` | `MidiKeyboard`, a hand-rolled `requestMIDIAccess` listener |
| Transient markers for slicing or chopping a loop | `ddcOnsetsAnalyzer({ ort })` from `analysis/onsets`: `{ times }`, optional `threshold`; markers are suggestions; `analysis-music.md` (Onsets) | `/beats` as an onset detector, a hand-made energy detector |
| What a track sounds like (instrument, vocal, genre tags) | `efficientAtAnalyzer({ ort })` from `analysis/tags`: scores 0..1, independent; `analysis-music.md` (Tags) | calling a label "the instrument", scores as probabilities |
| Which chord sounds when (chord lane, harmonic hints) | `lvChordiaAnalyzer({ ort })` from `analysis/chords` in a Worker, `chordLabel(harte)` for display; `analysis-music.md` (Chords) | flattening labels to major/minor, parsing Harte by hand |
| A tuner, pitch readout or pitch curve of one voice | `new LivePitch(ctx, { minHz })` from `analysis/live`, `await tuner.ready`, read `cells.reading` (`voiced`, `hz`, `note`, `cents`, `time`; `detectionLatency`; `hold`); offline `dspPitchAnalyzer`; `analysis-signal.md` (Live pitch) | hand-written YIN, an `AnalyserNode` poll, a mix or chord |
| Compare madmom key, onsets, chords or downbeats (non-commercial only) | `madmomKeyAnalyzer` etc. or `createAnalyzer("key/madmom", { ort, acceptNoncommercialLicense: true })`; CC BY-NC-SA, opt-in; `analysis-music.md` (madmom) | a commercial product, making it the default |
| Onsets, beats, key, chords, tags, loudness of one piece on one timeline, a picker per category | `catalog(kind).filter(...)`, `createAnalyzer(id, { ort })` per Worker, `onProgress`; demo `apps/web/src/demos/analysis`; `analysis.md` (Pick an analyzer) | all analyzers on the page thread, a hard-coded model list |
| A queue of tracks analyzed in turn, each with a progress bar | `beatThisAnalyzer(...)` created once, `analyze(audio, { signal, onProgress })` per call; `analysis.md` | progress at creation, a new analyzer per track |
| The musical key of a track (display, harmonic mixing, Camelot) | `skeyAnalyzer({ ort })` from `analysis/key`, or `dspKeyAnalyzer()` with no model; `{ tonic, mode, confidence }`; `analysis-music.md` (Key) | hand-written chroma correlation, flat tonic names |
| Your own analyzer (a method for a category, or your own ONNX model) | `defineAnalyzer(kind, info, run)` / `defineModelAnalyzer(kind, info, { load, run, toResult, release })`; `defineAnalysisKind` for a new kind; `analysis-socket.md` (Write your own analyzer) | a hand-made session + `as any` |
| Another library (Essentia.js, any wasm) as an analyzer | wrap it with `defineModelAnalyzer` and `registerAnalyzer`; mark `license` and `copyleft: true` for AGPL/GPL; run in a Worker; `analysis-socket.md` (Wrap a third-party wasm library) | making it a default, AGPL in a closed-source menu |
| Steadier beats or downbeats from Beat This! | `beatThisAnalyzer({ ort, postprocessing: "dbn" })` (opt-in; default `"peaks"`); `analysis.md` | a hand-made bar counter |
| A beat grid for DJ sync, loops or a metronome | `fitBeatGrid(result.beats, { downbeats })` from `analysis/beats`; `null` = no grid; trust `grid.confidence >= 0.5`; `analysis-music.md` (Beat grid) | a grid from the first two beats, a second beat tracker |

## Timing and playback

<!-- prettier-ignore -->
| Task | Use | Pitfall |
| --- | --- | --- |
| A playhead or deck position that lines up with sound; sync; beat grid | anchors and maths in `ctx.currentTime`; draw at `engine.core.time.heard`; `core-time.md` (Which time base for a position model) | an anchor written from `time.heard`, a playhead drawn at `currentTime` |
| Judge a key press, MIDI note or pointer event against scheduled sound; flash when a sound is heard; calibrate latency | `engine.core.time`: `heardAt(event.timeStamp)`, `atHeard(when, fn)`, `performanceAt(when)`, `watch().stable`; `core-time.md` (Page time and audio time) | `event.timeStamp` minus `currentTime`, a filter over `getOutputTimestamp()` |
| A DJ deck, loop player or scrubbable platter (tempo, keylock, key shift, loop, jog) | `player` `LivePlayer`: `positionAt(contextTime)` for maths, `cells.position` for display, `scrub(rate)` each frame and `scrub(null)`; `player.md` (LivePlayer) | `BufferPlayer` plus a hand-made playhead |
| A tempo-locked loop or stem | core `BufferPlayer` + `clock`; `choosing-playback.md` | `FilePlayer` (media clock) |
| A long track, podcast or stream | core `FilePlayer`; `widgets/player` control bar | `WavePlayer` / waveform selector |
| Load a clip, select a range, audition, loop or stretch | `player` `WavePlayer`; widgets waveform selector for UI; `player.md` | a hand-drawn canvas and range logic |
| Audition a clip or range already in a Project | `workspace.auditionAudioClip` / `auditionRange`; `daw.md` | seeking and starting the arrangement |
| Automate a waveform selection in source seconds | `WavePlayer.attachSourceAutomation(binding)`; `player.md` | an app-owned play token and time mapping |
| A waveform picture from peaks, no audio | `widgets/waveform`; `widgets.md` | the complete selector |
| MIDI file notes: parse, edit, select, piano roll | `midi` `parseMidi` → `MidiClip` + `widgets/piano-roll` (`pianoRollModel(clip)`, `onNoteAdd`, `velocityLane`); `midi.md` | a second note store beside the clip |

## Projects and files

<!-- prettier-ignore -->
| Task | Use | Pitfall |
| --- | --- | --- |
| Start a song while remote recordings download (progressive loading) | `AudioMedia` with a promised PCM blob, `Workspace.create`, `project.cells.pendingClipIds`; `daw.md` (Play while recordings download) | silent placeholder clips, rewriting undo history |
| Ship an instrument as a VST3, AU, CLAP or WebCLAP plugin | `definePlugin` and `openPlugin` of `plugin` (`@audiorective/plugin@next`, experimental); `plugin.md` | rewriting the sound in C++, a second page for the window |
| Play, edit and save a DAWproject with WebCLAP devices | `daw` + `host/webclap`; `workspace.player` to `mountPlayer`; `daw.md`, `host.md` | separate project or player state |
| Faders, mute, solo, pan, routing, effects, macros on a playing song; load another song | `project.setTrackVolume` and the `Project` mixer methods, `workspace.open(file or project)`; `daw.md` | mixer methods on `Workspace`, a second Workspace per song |
| Undoable or agent-driven edits, version conflicts, checking an edit by rendering | `Project.applyEdits` / `edit` / `undo`, `renderMixRange`, `workspace.editStatus`; `daw.md` | hand-written history, `snapshot()` swaps |
| Bounce tracks back into the song as an audio clip | `renderMixRange(workspace, { trackIds, includeMaster: false })`, then `project.addAudioClip`; `daw-editing.md` (Check an edit before handing it back) | the default master, dividing by `masterVolume` |
| WAV export of rendered PCM (bounce, take) | core `encodeWav(pcm, { bitDepth })` returns a `Blob`; `core-pcm.md` (PCM) | a hand-written RIFF header |
| Import a MIDI file or WAV stems; export MIDI or stems | `importMidiFile` / `exportMidiFile` (`daw/project`), `importAudioFiles` / `renderStems` (`daw/runtime`); `daw-files.md` (Exchange with other DAWs) | hand-written SMF parsing |
| Bounce Session scenes or a scene chain offline | `renderSession(workspace, { scenes: [a, a, b] })`; `daw.md` | a second Workspace, recording the live launcher |

## Modules and polyphony

<!-- prettier-ignore -->
| Task | Use | Pitfall |
| --- | --- | --- |
| A synth or effect with several named inputs/outputs, a patch, a catalog, cables that must not click or loop | `defineModule` (params, jacks, `paths`), `createCatalog`, `defineGraph` with `graph.check(edge)`, `fade`, `engine.keyed`; `modules.md` | a hand-built `inJacks` map, your own loop search |
| A modular synth or user-routed graph: patch as JSON, cables edited by user or agent | `rack` `Patch`, `createRack({ engine, catalog, patch })`, `catalogEntry(Type, options)` (e.g. `MidiToCv` `scale`), `patch.app` + `rack.setApp` for cable colours, `rackTools` from `rack/mcp`; `rack.md` | your own module map or `loopByPaths`, a wrapper module or document |
| A stock oscillator, envelope, LFO, VCA or noise (a synth voice, a modulator); a waveform of your own is the next row | `synth` `Vco`, `Env`, `Lfo`, `Vca`, `Noise` with `defineGraph` or a rack, `MidiToCv` in front; `synth.md` | a hand-written oscillator worklet, your own ADSR, a `Vco` for a drawn wave |
| **A waveform of your own: wavetable, drawn waveform, any table a `dsp` kernel reads (impulse response, lookup curve), replaced while it plays** | `tables: { wave: { length } }` in `dsp`, `io.tables.wave.read(phase)` / `.at(i)`; `await module.tables.wave.set(data, { at?, fade? })` crossfades; `modules.md` (Tables) | a hand-written worklet and crossfade, a `Vco`, a table in `prelude` |
| A `dsp` module that must know if a cable is patched, or send state to the page (step LED) | `io.connected.<jack>`, `io.report({ ... })`, `module.state`, `jack.connected`; `modules.md` (Know the inputs, report state) | a timeout guess, an extra counter jack |
| Polyphony in a patch: voices on jacks, per-voice DSP, allocator, voices to stereo | `voices: true` jacks, `{ voices }`, `dsp({ state, sample })`, `VoiceMix`, `MidiToCv` (allocates by each note's `when`; `noteOn(...).cancel()`); `modules.md`, `midi.md` | twin mono/poly jacks, an allocator by hand |
| Notes sent ahead by a look-ahead scheduler, with late edits taking some back | `MidiToCv`: `noteOn(note, { when })` returns a `MidiToCvNote`, `noteOff(note, when + length)` in the same pass, `note.cancel()` retracts one not yet started; `midi.md` (Turn notes into control signals) | holding note-offs back, counting voices yourself, reading `noteOn` as a number |
| LEDs, cable glow, per-voice levels | `engine.meter(target)` or `createMeter(ctx, target)` (peak, rms, hold), `meter.dispose()`; `core-processors.md` (Meters) | an `AnalyserNode` per jack, one worklet per tap |
| Track and master level meters for a DAW | `workspace.cells.levels`; `mountLevelMeter`; `widgets.md` | `AnalyserNode`s on track outputs |

## Arrangement and Session

<!-- prettier-ignore -->
| Task | Use | Pitfall |
| --- | --- | --- |
| Loop a bar or beat range of DAW playback | `workspace.loop` (`setRegion`, `setEnabled`); `daw.md` | a timer that seeks back |
| Which clips, notes or range the user selected, shared by views and agents | `daw/selection` `selectionFor(project)`; `daw.md` | selection in app state or the Project |
| Several people or agents editing one song | `project.edit(label, fn, { author })`, `undo({ author })`, `selectionFor(project, writer)`, `mcpTools(ws, { author })`; `daw.md`, `mcp.md` | one `Project` per writer, a hand-made author log |
| Read, edit or write `.dawproject` in Node (no audio) | `daw/project` + `daw/dawproject` only; `daw.md` | `daw` root or `daw/runtime` |
| A pattern placed several times, editing one edits all (linked clips) | `project.duplicateClip(id, time, { linked: true })`, `sessionFor(project).copyToArrangement(slot, { atBeat, linked: true })`, `linkedClips`, `makeClipUnique`; `daw-arrange.md` (Linked clips) | copying notes into each placement |
| Trim, split or slide which part of a MIDI clip plays | `resizeClip`, `splitClip`, `setClipSourceRange(id, { start, end })`, `pianoRollModel(clip.midi, { window })`; `daw-arrange.md` (MIDI clip windows) | deleting notes outside the clip |
| Session view, clip launcher, scenes, follow actions | `clock` + `launcher` `ClipLauncher`, `clock.attach(launcher)`; `mountClipGrid` draws the grid, `clock.play()` keeps a running transport; `launcher.md#a-session-view-grid-scenes-and-pattern-clips`; a Project session: `sessionFor(project)` and `workspace.cells.session` (`launchScene`, `playChain`); `daw.md` | a hand-rolled launch scheduler |
| App data saved in the song file; named operations for an app or assistant | `daw` `defineExtension` + `project.extension(def)`, `defineOperation` + `project.operations`; `daw-editing.md` (Extensions) | markers or clip names as storage, hand-editing the ZIP |

## Automation and effects

<!-- prettier-ignore -->
| Task | Use | Pitfall |
| --- | --- | --- |
| A repeating automation curve that follows tempo ramps and seeks | `core/automation` `AutomationClip` + `clock.attach(clip)`; `automation.md` | page-owned beat mapping |
| An editable curve driving a parameter, macro or clip gain | `core/automation`; clips: `Project.setAudioClipGainAutomation`; `automation.md` | hand-scheduled ramps |
| Compressor, limiter or reverb on a DAW track or bus | `project.setTrackEffects` with `{ type: "compressor" \| "limiter" \| "reverb", enabled, wet }`; `daw-mixing.md` (Effects) | a custom effect, an IR file |
| Guitar pedals, timed echo, chorus, phaser feedback, vibrato in cents | `FeedbackDelay`, `BitCrusher`, `AutoWah`, `Chorus`, `Phaser`, `Vibrato`; `await effect.ready` before offline render; `effects.md` | a native `DelayNode` feedback loop, hand-written worklets |
| Distortion, saturation or a waveshaper pedal | `Distortion` (`oversample`, `distortion`): the default curve clamps input to +-1 even at `distortion: 0` and lifts quiet signals above that; `effects-builtin.md` (Distortion) | a hand-built `WaveShaperNode` curve |
| My own effect class (tremolo, chorus, worklet effect) in an `EffectChain` | `class X extends Effect<{...}>` with `super(ctx, ({ param, own }) => ({ input, output, params }), opts)`; `own(node)` for disposal; `effects-writing.md` (Writing your own effect) | nodes built before `super()`, a hand `dispose()` or `mix` knob |
| My own effect on a DAW track or bus | `defineEffect` + `WorkspaceOptions.effects` + `definition.slot(...)`, `project.setTrackEffects`; `daw-mixing.md` (Custom effects) | a parallel mixer beside the Workspace |
| A wired patch of modules as a track insert or MIDI instrument | `rackSlot` + `project.setTrackEffects`, `project.setTrackPatch(trackId, { patch, parameters, voices })`, `workspace.patchRack(target)`; `daw-mixing.md` (Patches on tracks) | a second graph beside the Workspace |
| One track's signal steering an insert on another (ducking, keyed compressor) | `project.setEffectSidechain(trackId, slotId, "sidechain", { trackId, tap })`, `sidechainSources`, `workspace.sidechainProblems()`; `daw-mixing.md` (Sidechains) | wiring `ducker.sidechain` by hand |
| One module (filter, LFO amp) as a track insert | `moduleEffect(Type)` in `WorkspaceOptions.effects`, `definition.slot(...)`; `daw-mixing.md` (Patches on tracks) | wrapping the module in your own `Effect` |
| An LFO, envelope or the beat moving a track insert's parameter | `project.addTrackModulator` + `addTrackModulationRoute({ from, to, depth })`, `workspace.modulationRack(trackId)`, `effectModulation(...)`; `daw-mixing.md` (Modulators on a track's effects) | writing the value into the parameter, your own rAF loop |
| A generative part inside a song project (notes made while it plays) | `defineGenerator` + `WorkspaceOptions.generators`, `project.setTrackGenerator`, `workspace.generatedNotes(trackId, range)`; `daw-mixing.md` (Generated tracks) | polling `workspace.position` and writing clips ahead |
| Automate a filter, delay, EQ, plug-in parameter, pan or send; keep a slider move as automation | `project.setParameterAutomation(deviceId, parameterId, points)` with `effectDeviceId` / `mixerDeviceId`; volume: `setVolumeAutomation`; `workspace.suspendAutomation`; `daw-mixing.md` (Parameter automation) | hand-scheduled `AudioParam` ramps |
| A user-editable effect chain: add, remove, reorder, bypass, save, load | `EffectChain` (`add`/`remove`/`move`, `toJSON`/`restore`); `params.bypass`; `effects.md` | hand-wired `connect`/`disconnect` |
| Duck music under a voice or a kick | `Ducker` (`voice.connect(ducker.sidechain)`, `cells.reduction`); `effects.md` | a hand-written envelope follower |
| A level meter on a strip; a send to a shared reverb | `Channel` `cells.level`; `channel.send(bus, name)`; `effects.md` | splitter + analyser + rAF loop |

## Custom processing

<!-- prettier-ignore -->
| Task | Use | Pitfall |
| --- | --- | --- |
| A custom AudioWorklet inside a processor (steered by `port.postMessage`, rendered offline) | `processor.worklet(name, opts, { settles: true })`, `await processor.settled()`, `watchWorklet(node)`, `processor.workletError`; the `audio-processor-authoring` skill (Messages and offline render) | a silent offline render, a swallowed `process()` error |
| A synth, custom effect, grains, anything else | your own `AudioProcessor` on core; the `audio-processor-authoring` skill | forcing a capability to fit |

## Easy to miss

- **A drawn or custom waveform, a wavetable, any table a `dsp` kernel reads, replaced while the sound plays** is `dsp({ tables })`, not `Vco` and not a hand-written worklet: `modules.md` (Tables).
- **Page time vs audio time** (a key press, a MIDI timestamp, a playhead, a flash when a sound is heard) is `engine.core.time` (`heard`, `heardAt(event.timeStamp)`): `core-time.md` (Page time and audio time).
- **Notes scheduled ahead and taken back**: `MidiToCv.noteOn(note, { when })` returns a `MidiToCvNote`; `cancel()` retracts it if it has not started: `midi.md`.
- **Your own AudioWorklet in a processor**: `processor.settled()`, `watchWorklet`, `workletError`; the `audio-processor-authoring` skill (Messages and offline render).
- **A tuner or pitch curve**: `LivePitch` (`reading.time`, `detectionLatency`, `hold`): `analysis.md` (Live pitch).
- **`Distortion` clamps input to +-1** even at `distortion: 0`; level lift is in `effects.md` (Distortion).
