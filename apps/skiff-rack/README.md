# skiff-rack: a modular synthesizer on audiorective

An Eurorack-style rack (the app calls itself RACK) in the browser: modules with jacks, patch cables you drag from jack to jack while the sound plays.
Built as an exam of the `@audiorective/*` packages (see the friction log of the probe that owns this app).

```
pnpm --filter @audiorective/skiff-rack dev     # http://127.0.0.1:5394
```

## Signal convention (one for the whole rack)

Every cable carries plain sample values; every module reads and writes them the same way. Constants live in `src/engine/signal.ts`.

| Kind          | Level                    | In samples     |
| ------------- | ------------------------ | -------------- |
| audio         | +-5 V                    | +-1.0          |
| pitch         | 1 V per octave, 0 V = C4 | 0.2 per octave |
| gate, trigger | 0 V low, 10 V high       | 0 / 2.0        |
| envelope, CV  | 0..10 V                  | 0..2.0         |

One volt is `V = 0.2` sample units. A gate reads high above 1 V and low below 0.5 V (Schmitt trigger), so any source that
crosses those levels triggers ENV or SEQ, not only the app's own sequencer.

## Layout

- `src/patch/`: the patch is one plain object (`PatchData`); every edit is a named command on `PatchStore`.
- `src/modules/specs.ts`: one declaration per module type (knobs and jacks). The processors, the panels and the patch share its ids.
- `src/engine/`: one `AudioProcessor` per module (`modules.ts`), worklets in `worklets/`, `rack-engine.ts` builds the graph from the patch.
- `src/ui/`: panels copied from the design canvas, the cable layer, the toolbar, the seven skins.

## Editing the rack while it plays (P2)

- **Add**: `+ Module`, `Enter`, or right-click empty rack space opens the browser (search, category chips, arrows and `Enter`). The module goes into the first row with room; a full rack refuses with a reason.
- **Move**: drag a panel by its face; neighbours are pushed aside, within a row or across the two rows (what overflows row 1 moves to the start of row 2). The lock button stops dragging.
- **Delete, copy, paste**: hover a module and press `Delete`, `Ctrl C`, `Ctrl V` (settings travel with the copy, cables do not); right-click a panel for the same as a menu.
- **Cables**: drag from an output to an input; drag a plugged end to move it, drop it on empty space to unplug; `Ctrl` + drag from a jack starts a further cable (an output can feed many). Click a cable for its colour and Unplug. Jacks that cannot take the cable are greyed and the reason shows beside the pointer.
- **Feedback rule**: a cable that would close a loop with no ECHO in it is refused (`loopThrough` in `patch/patch.ts`).
- **Cables menu** (toolbar): opacity, tension, signal level on or off, Clear all cables. Cables glow with the level of the signal they carry.
- `window.rack.capture` records the OUT module (package `AudioRecorder`); `measure/` has the scripts behind the live-edit numbers.

## Controls, modules and time (P3)

- **Knobs**: drag up or down (160 px is the whole travel); `Ctrl` drag is fine (a tenth), `Shift` drag coarse (four times); double-click resets; mouse wheel and arrow keys move one notch (2 % of the travel, `Ctrl` a tenth, `Shift` five times; stepped knobs move one step). Right-click opens the knob menu: type a number, a sum such as `440*2`, a frequency suffix (`1.2k`), a time in `s` or `ms`, or a note name (`C4`) on a pitch knob; `Enter` sets it, out-of-range values are clamped with a note. MIDI learn: see P4 below.
- **CV ring**: a knob whose CV jack has a cable shows an arc from the lowest to the highest position the cable moved it to over the last ~21 ms, computed with the same arithmetic as the DSP (`ParamDef.cv.apply` in `modules/specs.ts`). Hover shows the one tooltip of the design.
- **Enter**: opens the module browser, unless a button, link or field has the keyboard focus (then it presses that, as usual). A mouse click on a button lets go of its focus.
- **Global clock**: the settings hold one `tempo` and `clockRun`. The CLOCK module's Tempo and Run, and the toolbar readout (drag, wheel, double-click or right-click to type; the `BPM` label toggles run), are all views of them. CLOCK outputs x1 (a beat), x2 (an eighth, one SEQ step), /2 and /4 as 50 % pulses; Run and Reset are signals too. SEQ follows a clock when its Clock jack has a cable, otherwise its own Clock knob; LFO follows it with the switch on Sync and a cable on Clock, otherwise it runs free. The toolbar Start/Stop suspends the whole audio engine.
- **Modules** (13): CLOCK, MIDI·CV (voices and playing: P4), LFO, NOISE, MIXER, SCOPE join the original seven. VCO saw, pulse and triangle are computed at 4x and decimated (aliasing 63 to 98 dB below the fundamental at C6).
- **Measurements** (offline renders of the real processors): `src/measure/` (`offline.ts` renders a patch, `p3.ts` has the checks, run in the page with `import('/src/measure/p3.ts')` then `window.p3.<name>()`); `measure/setup-clocked.js` patches a clocked demo into the running app.

## Voices and playing (P4)

### Polyphony: how it is built

- **One cable, many channels.** MIDI·CV's **Voices** knob (1 to 8) sets the width of its V/Oct, Gate, Vel and Trig cables. A polyphonic cable is one multichannel Web Audio connection; channel _v_ is voice _v_. It is drawn thicker (the design's `.cable.polyc`), and the four MIDI·CV outputs wear the design's double ring. Bend, Mod, CC A and CC B are mono.
- **One worklet per module, all voices inside.** VCO, VCF, ENV and VCA (now a worklet too: a built-in gain cannot give each voice its own envelope) compute every voice in one `process()` with per-voice state. A module has as many voices as the widest cable on its polyphonic inputs (VCO V/Oct, FM, PWM; VCF In, Cutoff, Reso; ENV Gate, Retrig; VCA In, CV). `engine/voices.ts` works that out from the patch; a patch with Voices 1 behaves exactly as before.
- **The two coupling rules** (chosen here; measured in `measure/p4.ts`):
  - a **mono source into a polyphonic input feeds every voice** (a mono oscillator into a VCA whose envelope has four voices gives four copies, each with its own envelope);
  - a **polyphonic source into a mono-only input is summed** (ECHO, SEQ, CLOCK, LFO, SCOPE inputs, and the sums below).
  - A mono and a polyphonic cable on the same jack both work: each polyphonic input jack has a mono port (added to every voice) and a polyphonic port; the engine ends a cable on the one that fits.
- **MIXER and OUT sum the voices** (a small `rack-sum` worklet). This replaces the P3 mixer, whose down-mix only summed 2, 4 and 6 channels: 1 to 8 voices now all arrive (`p4.mixerSum()`).
- **Allocation** (MIDI·CV, main thread): a note takes the lowest voice whose gate is low; when all are gated the oldest note is stolen and its gate drops for 4 ms so ENV restarts. Striking a note that already sounds re-strikes its own voice. With one voice the notes stack (last note priority, Glide applies). The voice LEDs show the gated voices.

### Playing

- **Computer keyboard** (the key map of the strip): `A S D F G H J K L ;` white keys, `W E T Y U O P` black keys, `Z`/`X` octave down/up, `C`/`V` velocity down/up (steps of 10). The lowest key starts at C3 (the readout of the design); MIDI note 60 is 0 V. Keys are off while the focus is in a text field and with Ctrl, Alt or Meta held.
- **On-screen keyboard**: toolbar **Keys** shows the strip of AppEdit.dc.html (the rack area shrinks to make room). Held keys light up (also from the computer keyboard and MIDI); click plays at the strip's velocity, dragging across keys slides.
- **Web MIDI**: the `@audiorective/midi` `MidiKeyboard` decodes notes and the sustain pedal and re-emits every other message, which the player reads. Pitch bend goes to **Bend** (the Bend knob is the range in semitones, 1 V per octave scale), the mod wheel (CC 1) to **Mod** (0 to 10 V), the two controller numbers on **CC A** and **CC B** (defaults 74 and 71; right-click the jack to type a number or learn it) to those jacks (0 to 10 V). The toolbar **MIDI** light is lit while a device is connected; click `MIDI` to ask the browser for access (it connects by itself when the browser already granted it).
- **MIDI learn**: right-click any knob, **MIDI learn**, move a control on the device; the knob follows that CC across its whole range and carries a small dot. **Forget MIDI mapping** removes it. Bindings are saved in the patch (`midiMap`, one command `setMidiBinding`). Learn only takes CCs, and the first message binds without moving the knob.
- **No hardware here**: every MIDI check ran against a synthetic `MIDIAccess` injected in the page (`measure/fake-midi.js`, the shape documented in `midi.md`), not a real device or the browser's own Web MIDI.

### Measurements (P4)

All offline renders go through the real processors (`src/measure/p4.ts`; run `await import('/src/measure/p4.ts')`, then `await window.p4.polyphony()`).

- 8 held notes: 8 spectral peaks, each within 0.04 cent of its note; releasing one leaves 7 (the released pitch falls from -0.4 dB to -122.8 dB). The same with the real keyboard (CDP key events) and the OUT capture: `measure/live-poly.sh`.
- Voice stealing: nine notes into eight voices, the ninth goes to voice 0 (the oldest); its gate shows a 4 ms low gap, the others are untouched.
- CPU, 20 s offline render of keyboard -> saw VCO -> VCF -> ENV/VCA: 1 voice 0.035 x real time, 8 voices 0.12 x (3.4x the work of one voice), 8 separate mono chains 0.29 x (8.5x).
- Key-down to gate (`measure/latency.js`, 20 real key presses): the handler runs a median 0.2 ms after the event (max 2.2 ms); the gate's first high sample is 0 to 2.7 ms of audio clock after the handler (one render quantum at most); to the audio device including the browser's reported output latency (40 ms here) a median 43 ms.

## Patches: undo, files, autosave, factory (P5)

### Undo and redo

`Ctrl Z`, `Ctrl Shift Z` (or `Ctrl Y`) and the two toolbar buttons (their tooltips name the step). `src/patch/history.ts`: a step is the whole patch as it was before a command (a clone of a few KB); undo loads that snapshot through the one `loadPatch` command (`keep: true`), and the engine changes only what differs, so the sound goes on (`RackEngine.reconcile`).

- **Undoable**: add, delete, move, connect, disconnect, move a cable, clear cables, cable colour, every knob, the MIDI map (learn, forget), tempo and clock Run (they are `setSetting` commands), and loads: New, Open, Import, Revert, a factory patch (so a wrong Open is one `Ctrl Z` from undone).
- **Not undoable**, because they are not patch commands: Start/Stop of the engine, notes played, the skin, cable style, lock, the keys strip, MIDI device connection. The patch name is not a step either: undo keeps the current name, a load brings back its own.
- A change that goes on is one step: a knob or tempo drag (from pointer-down to pointer-up, however long it rests), and wheel, arrow-key or MIDI-controller changes of one knob less than 0.9 s apart. A command that changes nothing leaves no step.
- A module that comes back after Undo starts from zero: the patch holds knobs and cables, not the DSP state (SEQ step, LFO phase, ECHO buffer).

### Files

The patch menu opens from the patch name (design: `AppCables.dc.html`); the name shows the **edited** tag whenever the patch differs from how it was opened or last saved (a comparison, so undoing back to the saved state clears it). The browser tab title carries a `*` too.

- **New** starts from the template (a keyboard voice, or the patch saved with _Use this patch as the template_; _Built-in template again_ removes it). **Open** lists the patches saved in this browser (with Delete). **Save** (`Ctrl S`), **Save as** (`Ctrl Shift S`, a name that is already taken gets a number), **Revert to saved**. **Factory patches** (5). Every load says what happened and that `Ctrl Z` undoes it.
- **Autosave**: `localStorage` `rack:autosave`, written 250 ms after any change and when the page hides. At start the last state comes back, with a notice, with its edited tag and which saved patch it belongs to. The very first start shows the first factory patch.
- **Export / Import**: a patch file is the `PatchData` object as JSON, `format: "audiorective-rack"`, `version: 1` (`*.rack.json`). `src/patch/validate.ts` guards every way a patch comes in; it refuses, with the reason, a file that is not JSON, has another format, has no or a newer version (this RACK reads up to 1), an unknown module or knob, a value out of range, a cable to a jack that does not exist or one that closes a loop without ECHO, a bad MIDI map, a duplicate id, a tempo out of range.
- Storage keys: `rack:library` (saved patches), `rack:autosave`, `rack:template`. Nothing here depends on a package: none offers storage or processor state.

### Factory patches (judged by measurement: `measure/p5.ts`, `p5.audit()`)

| Patch          | What                                                                                                         | Peak                                   | RMS   | Check                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ----- | ------------------------------------------------------------------------------- |
| Bass line      | CLOCK x2 steps SEQ, two VCOs through MIXER, resonant VCF opened by ENV, ECHO                                 | -3.0 dBFS                              | -22.1 | fundamental 55.7 Hz (A1), median step 275 ms (108 BPM: 277.8), DC 4e-5          |
| Pad chords     | stacked fifths follow a slow SEQ, ENV swells each chord, LFO on the filter                                   | -8.0                                   | -23.0 | chord level swells -19 to -37 dB, no gap, DC 1e-3                               |
| Drone loop     | MIXER, ECHO, VCF, back into MIXER: the loop runs through the delay; an LFO wobbles the echo time             | -6.6 (40 s: -2.1 at most)              | -19.7 | 40 s of render: level moves between -24 and -8 dB, never runs away, DC 3e-3     |
| Clocked bleeps | CLOCK x2 steps a 7-step SEQ in a high octave, short ENV on a low-passed pulse, dotted echo                   | -4.4                                   | -21.1 | lines at 879 and 1317 Hz (notes 440+12, 440+19 semitones)                       |
| Keys           | MIDI·CV 8 voices, two saw VCOs, ENV on the gate, mod wheel opens the filter, CC 21 echo mix, CC 22 resonance | one key -12.3 / four -3.0 / eight +2.7 |       | silent until a key; three real key presses (A D G) gave -19.5 dBFS, release -86 |

Press `A S D F ...` and the Keys patch sounds at once (no limiter before P6: eight keys together reach +4.2 dBFS).

### Measurements (P5), all in the page: `await import('/src/measure/p5.ts')`, then `await window.p5.<name>()`

- **Round trip** (`beforeReload`, reload, `afterReload`): each factory patch is rendered offline for 10 s through the real processors, saved in the browser, exported to text; the page is reloaded; the patch is opened from the browser (and, separately, the export is imported) and rendered again. Difference against the first render: bass, drone, bleeps and keys 0 on all 480 000 samples; pad -146.9 dB (open) and -145.5 dB (import), the largest single-sample difference 6e-8 (float32 rounding). The data is deep equal. Keys is rendered with a four-note chord held from time 0 (a patch holds no notes).
- **NOISE**: the noise buffer is seeded by the module id (it was `Math.random`), so a patch with NOISE cancels too: -138.5 dB.
- **Undo**: 30 mixed commands on Clocked bleeps (add, remove, move, connect, disconnect, move a cable, colour, knobs, tempo, run, MIDI map, a four-voice MIDI·CV): every state on the way back is deep equal to the one before it, the start is deep equal, redo gives the end state deep equal. Rendered: undone equals the start render exactly, redone equals the end state exactly (fresh engine and direct), and the start and end sound different (+7.1 dB), so the check can fail.
- **Live undo**: during play (Drone loop, recorded at OUT), set, undo, redo, add a module, undo, feedback, undo: the largest sample jump near each is 0.090 to 0.101 against 0.112 in an untouched stretch, no silent run.
- **Autosave**: edit without saving, open the page in a new tab and close the old one: same patch (text-equal), same tempo, the unsaved edits and the edited tag.
- **What does not survive a reload**: SEQ step (2 before, starting again after), LFO phase, ECHO buffer, notes held, the running state of the audio context (the browser needs a click again). MIDI map and cable colours do survive; CC 21 still moves the echo mix after the reload.

## Seeing and output (P6)

### Seeing

- **Tooltips** (`ui/tooltips.ts`, the one `.tip` style of `App.dc.html`): a knob shows its name, value with unit, range, how far a CV cable moves it, its MIDI controller and its default; a jack shows name and direction, what it is connected to, how many voices the cable carries and the signal peak now (voices summed on a polyphonic cable); a light says what it stands for and whether it is lit (the OUT lights say which dBFS each one stands for, the peak now and what the limiter does); a module title shows the module's CPU. Native `title` tooltips are removed so there is only one. Switch them off in **Cables > Tooltips** (kept in the browser).
- **Level meters**: the eight OUT lights read the output after the limiter (what is heard); each cable carries a bright core with the level of its signal; MIXER channel lights; knob rings for CV.
- **SCOPE** with a polyphonic cable: the worklet sums the channels of a mono-only input, so **A shows the sum of all voices of a polyphonic cable** (an idle voice counts: a VCO with no gate still sounds). Checked live: MIDI·CV, 4 voices, 4 notes held, VCO sine into A: four lines at 130, 196, 261 and 392 Hz, peak 3.15 (four unit sines add); one voice: one line, peak 1.0. There is no voice selector (a SCOPE that shows one voice would need a channel pick on the jack).
- **CPU**: the toolbar number is the **worklet share of the render thread**: every rack worklet times its own `process()` (a prelude wrapper in `engine/signal.ts`, `Date.now()` summed over 188 calls, because the worklet scope has no `performance`), and the number is the sum of the mean times over the 2.67 ms a 128-sample block lasts. It leaves out everything the page cannot time: built-in nodes (ECHO delay, the jack gains, the analysers), the package Limiter's worklet and the browser's mixing. Measured against truth it is within about +-50 % per module (`p6.cpuCheck`), and for the whole graph it reads **a quarter to a half** of the real cost (Bass line: worklets 3.7 %, whole graph 15 % of real time by offline render; 40/80 load patch at 8 voices: 71 % against 120 %). Click it for the list per module, the browser's **underrun count** (`AudioContext.playbackStats`, the one health signal for the whole graph; present in this Chrome, absent in browsers without it), the output latency and **Measure the whole graph** (a 5 s offline render of the patch, wall time per second of audio; it blocks the main thread for about 6 s and can glitch the live sound). `AudioRenderCapacity` does not exist in this browser.

### Output

- **Limiter**: the package `Limiter` (`@audiorective/effects`) sits after OUT's master gain; speakers, PHONES, the meter lights and the recorder all read after it. Ceiling **-2 dBFS** (`LIMIT_DB` in `engine/modules.ts`). The package guarantees the _sample_ peak at the ceiling, not the true peak; the true peak of what it limits came out up to 0.43 dB above it (measured at -1.5), so -2 keeps the true peak under -1 dBFS with room (measured -1.86 and -1.89 on the two stress patches).
- **Record** (toolbar button of the design): streams OUT (after the limiter) into a 24-bit stereo WAV in pieces (`engine/capture.ts` `WavRecording`: the package `AudioRecorder` with `onChunk`, `encodeWavData` per chunk, `encodeWavHeader` in front). While recording the button shows the elapsed audio-clock time ("0:12 recording"); click again to stop and download `<patch>-<date>.wav`. Changing the sample rate saves the take first.
- **Sample rate** (CPU menu): 44.1, 48 or 96 kHz. An AudioContext's rate is fixed at construction, so the engine closes the context, makes a new one and builds the same patch on it (`RackEngine.reopen`, about 60 to 130 ms). The patch is untouched; SEQ step, LFO phase, ECHO tails and held notes start over. The choice is remembered in the browser (`rack:engine`), not in the patch.
- **Output device** (CPU menu): `AudioContext.setSinkId` where the browser has it (system default plus the devices `enumerateDevices` lists, and "Choose another device" through `selectAudioOutput` where it exists); a refused device or a browser without `setSinkId` shows the reason in text and the choice is not kept.

### Measurements (P6), in the page: `await import('/src/measure/p6.ts')`, then `await window.p6.<name>()`

| What                                                             | How                                                                                                                                                                                                                                                                             | Result                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Limiter, Keys with 8 keys                                        | `p6.limiter()`, offline, limiter bypassed against on                                                                                                                                                                                                                            | off +3.99 dBFS sample / +4.06 true; on -2.00 / -1.86                                                                                                                                                                                                                                                                                                                        |
| Limiter, runaway ECHO loop (Drone loop with every gain up, 20 s) | same                                                                                                                                                                                                                                                                            | off +26.3; on -2.00 / -1.89                                                                                                                                                                                                                                                                                                                                                 |
| Level of the default patch                                       | `p6.pumping()`: five factory patches rendered with the limiter off and on, aligned by lookahead (found to be 0)                                                                                                                                                                 | Bass line, Drone loop, Clocked bleeps: identical (0, 0, 0); Pad chords 6e-8 (-144 dB); Keys with four keys: -40.8 dB at its attack (its first 100 ms peaks at -1.47 dBFS, over the ceiling, by 0.5 dB)                                                                                                                                                                      |
| Gain reduction while the default patch plays                     | live, OUT's `reduction()` read every 20 ms for 10 s                                                                                                                                                                                                                             | 0.0 dB throughout; peak -2.95 dBFS                                                                                                                                                                                                                                                                                                                                          |
| Keys live, real key events                                       | `p6.liveKeys()`: 8 keys A..K (velocity 100) and the eight-note chord at velocity 127 through the player                                                                                                                                                                         | peaks without limiter -2.50 and -0.66 dBFS (free-running oscillators: the phase decides), with limiter -2.75 and -2.00                                                                                                                                                                                                                                                      |
| Recording, 30.5 s                                                | real clicks on Record, `agent-browser download` of the file, a parallel buffered `AudioRecorder` on the same node (`p6.parallelStart/Finish`)                                                                                                                                   | 1 465 344 frames = 30.528 s, equal to the audio-clock time between the two clicks (0 samples off, one quantum is 128); size 44 + frames x 6 bytes; Chrome's `decodeAudioData` and Python's `wave` open it (2 ch, 24 bit, 48 kHz); largest difference to the parallel capture 1.2e-7 (one 24-bit step), -127 dB; no dropouts; the file's SHA-256 equals the blob in the page |
| Sample rate, A4                                                  | `p6.liveA4()` after each real click on 44.1, 96, 48 kHz                                                                                                                                                                                                                         | 440.0000 Hz, 0.000 cent at each (770 cycles per capture); patch JSON string-equal after each switch                                                                                                                                                                                                                                                                         |
| Sample rate, Bass line                                           | `p6.liveOnsets()`                                                                                                                                                                                                                                                               | median step 275 ms at every rate (32 to 34 onsets in 8 s), level within 0.4 dB                                                                                                                                                                                                                                                                                              |
| Load 40 modules, 80 cables                                       | `p6.load40(voices)` (not placeable in the two-row case, which holds at most 22 modules of the narrowest kind: the engine plays it, the case cannot show it), `p6.liveLoad()` live 20 s with notes held, underruns from `playbackStats`, an idle context as baseline (0 in 20 s) | 1 voice: 0 underruns, worklets 14.5 %; 2 voices: 1 underrun (10.7 ms), 23 %; 4 voices: 424 underruns (4.5 s lost), 39 %; 8 voices: 2 719 underruns (29 s lost in 30 s), 71 %. Offline: Bass line 0.12 x real time, Keys with 8 keys 0.31 x, load patch at 8 voices 1.20 x                                                                                                   |
| What limits the count                                            | `cpuReport()` of the 8-voice run                                                                                                                                                                                                                                                | the polyphonic VCOs: 8 to 9 % of a render quantum each (4x oversampling, 8 voices), six of them are half the worklet time; the whole Web Audio graph runs on one render thread, so the sum of everything must stay under one core                                                                                                                                           |
