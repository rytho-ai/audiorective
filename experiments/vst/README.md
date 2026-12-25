# VST3 probe

Two instruments: a plain test synth (`src/`) and **Mochi** (`mochi/`), a granular synth whose window is a web page. Mochi comes first here; the rest of the page is about the test synth and the machinery both share.

## Mochi

A jelly rabbit that eats sounds and sings them back in grains. Keys -> grains (8 voices, up to 16 grains each) -> room.

| Part of the rabbit    | What it is                                                                    |
| --------------------- | ----------------------------------------------------------------------------- |
| Marks round the edge  | the peaks of the sound itself; the lit ones are where grains are taken from   |
| Drag on the body      | position in the sound; towards the middle, grains come from everywhere        |
| Left and right ear    | length and number of grains                                                   |
| Bubbles and stars     | the grains the engine really started; stars are the ones an octave up         |
| Mouth and inner light | the output level                                                              |
| Snacks                | the four sounds, made by formulas, so no audio file ships; the fifth is yours |

The same page plays alone in a browser (`build/mochi/index.html`, sound by audiorective) and as the plugin window (sound by the generated C). In the plugin the page runs in a process of its own and talks to the plugin over a socket; the audio thread only touches lock-free queues. A drag in the page reaches the DAW as a parameter gesture, and the DAW's automation moves the page.

The lettering is [Fredoka](https://github.com/hafontia/Fredoka-One) (SIL Open Font License, `mochi/ui/fredoka-LICENSE.txt`), built into the page.

**Your own sound.** Click the fifth snack to pick a file, or drop one on the page in a browser. The page decodes it (WAV and MP3 tested), mixes it to mono at 48 kHz, evens the loudness and keeps up to 21.8 s; C4 plays it at its own pitch. The plugin saves the samples in the DAW's project, about 2 MB at the full length. Swapping crossfades over 5 ms. In REAPER on Linux a file dragged onto the plugin window goes to REAPER, not to the rabbit, so there it is the click.

**Flavours and shaking.** Twelve presets, and a shake (the button, or grab a paw and shake) that makes a new one within musical bounds; size and number of grains are drawn together. The volume is never touched, your own sound is kept, and every step can be taken back. `test/flavours.mjs` plays the twelve and 400 shaken ones through the engine: none silent, none clipped, 90 % of the shaken ones within 8 dB. A flavour changes many knobs at once; REAPER loses part of such a burst, so the plugin also asks the DAW to read every knob again (`test/told.py` compares what REAPER shows with what the plugin holds). A shaken name is not saved with the project.

**The red button** records the rabbit's own output (mono, up to 21.8 s, then it stops by itself) and feeds it straight back as the fifth snack, replacing what was there. Pressed again and again, the sound eats itself. The audio thread only writes into a buffer made beforehand; a take whose window was closed is dropped.

Checked on Linux, 2026-12-25: at most -142 dB from the browser over the 10 s tune; identical at block sizes 32 to 4096; state survives; pluginval strictness 10 passes, its editor tests included; the slowest block takes 71 us of 2667; killing the page's process while a note sounds does not touch the sound, and closing the window leaves no process behind. REAPER 7.86 shows the window, and drags in it arrive as parameter changes.

Not there yet: a window on macOS and Windows (they show the DAW's sliders), dropping files on the window inside a DAW, resizing, and typing on the computer keyboard inside a DAW is untested. The window needs WebKitGTK 4.1 (`libwebkit2gtk-4.1-0`), which many Linux desktops have.

Build: `node gen.mjs mochi && node mochi/build-ui.mjs`, then the cmake lines below.

## The test synth

An experiment, not a package: an audiorective synth, written once as a list of modules and cables (`src/patch.ts`), built in the browser by audiorective and turned into a VST3 by `gen.mjs`.

    <folder>/patch.ts -> gen.mjs (dsp kernels and cables to C) -> plugin/plugin.c (CLAP) -> clap-wrapper -> VST3

Signal: keys -> VCO -> VCF -> VCA -> velocity VCA -> mix, with one envelope on the filter and the amplifier; 8 voices, 10 knobs. `src/vco.ts` is the oscillator of `@audiorective/synth` rewritten as a `dsp()` kernel. No package was changed.

## Results (2026-12-25, Linux, i5-13600K)

The criteria were written first: [CRITERIA.md](CRITERIA.md).

| Check                                                          | Result                                                                                                                                         |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Oscillator against the hand-written worklet                    | identical, all four waves, 44.1 and 48 kHz                                                                                                     |
| Hosts                                                          | pluginval strictness 10 passes; REAPER 7.86 loads, plays, exports                                                                              |
| VST3 against the browser, a 10 s tune                          | largest difference -141 dB                                                                                                                     |
| Block sizes 32 to 4096                                         | identical                                                                                                                                      |
| REAPER export against its own live recording, cutoff automated | -144 dB (the recording is 24-bit)                                                                                                              |
| Save and reopen, two instances                                 | identical, independent                                                                                                                         |
| Real time, 128 samples, 60 s                                   | the plugin's own worst block 261 us of 2667; on this busy machine 1 and 10 of 22500 blocks went over the 1333 us limit in two runs, by waiting |

The real-time criterion is therefore met by the plugin's own cost but not by the raw wall-clock numbers. REAPER reported no underrun in 10 s of playback.

## Limits

- No editor: the DAW shows its own sliders. A web UI is not tried.
- Built and tested on Linux only. The macOS build (VST3 and AU) is prepared but has not run on a Mac yet; no Windows build; no signing for distribution.
- `plugin/keys.h` (voice allocation) and the final mix are written by hand after `MidiToCv` and `VoiceMix`. No pitch bend or glide.
- `gen.mjs` handles dsp modules, one cable per input and no feedback loops, and stops with an error on anything else. The other hand-written worklets and native Web Audio nodes have no C version.
- A save in the same instant as a knob change can miss the new value (seen from a REAPER script; half a second apart is fine).
- In JavaScript the `dsp()` oscillator took about 30 % longer than the hand-written worklet.

## On a Mac

Needs Apple's command line tools (`xcode-select --install`) and cmake (`brew install cmake`); no Node.

    git clone --depth 1 --branch experiment/vst-probe https://github.com/rytho-ai/audiorective.git audiorective-vst
    cd audiorective-vst/experiments/vst
    ./build-mac.sh

It fetches the pinned SDKs, compares the sound with the Linux render, builds a VST3 and an AU of each instrument for Apple silicon and Intel, installs both for the current user and runs Apple's `auval`. `./build-mac.sh --remove` takes them away again. The plugins are signed for this Mac only; giving them to others needs an Apple developer account.

AU identity: type `aumu`, subtype `Arps` (`Moch` for Mochi), manufacturer `Ryto`. These are for the experiment; a product needs its own, and they must never change after release.

## Run it on Linux

Needs clang, cmake and a folder with checkouts of [clap](https://github.com/free-audio/clap) 1.2.11, [clap-wrapper](https://github.com/free-audio/clap-wrapper) v0.18.0 and `vst3sdk-pinned` ([vst3sdk](https://github.com/steinbergmedia/vst3sdk) v3.8.0_build_66 with submodules; 3.8.1 does not compile with this wrapper). All three are MIT.

    pnpm install                      # in the repo root
    npm install                       # here
    node gen.mjs src; node gen.mjs mochi; node mochi/build-ui.mjs
    cmake -S . -B build/cmake -DSDKS=<folder> -DCMAKE_BUILD_TYPE=Release && cmake --build build/cmake --parallel

The plugin is in `build/cmake/out`. Checks: `clang -O2 -rdynamic -o build/native test/native.c -ldl -lm` then `node test/vco.mjs`; `CHROME=<chrome> node test/browser.mjs` then `python test/vst.py` (needs pedalboard); `test/reaper.sh <REAPER folder> <output folder>`; `test/realtime.c`; `test/view.c` for the window; `test/own.mjs`, `test/record.mjs` and `test/own.c` for your own sound and the recordings.
