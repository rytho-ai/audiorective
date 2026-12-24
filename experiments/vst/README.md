# VST3 probe

An experiment, not a package: an audiorective synth, written once as a list of modules and cables (`src/patch.ts`), built in the browser by audiorective and turned into a VST3 by `gen.mjs`.

    src/patch.ts -> gen.mjs (dsp kernels and cables to C) -> plugin/plugin.c (CLAP) -> clap-wrapper -> VST3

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

It fetches the pinned SDKs, compares the sound with the Linux render, builds one VST3 and one AU for Apple silicon and Intel, installs both for the current user and runs Apple's `auval`. `./build-mac.sh --remove` takes them away again. The plugins are signed for this Mac only; giving them to others needs an Apple developer account.

AU identity: type `aumu`, subtype `Arps`, manufacturer `Ryto`. These are for the experiment; a product needs its own, and they must never change after release.

## Run it on Linux

Needs clang, cmake and a folder with checkouts of [clap](https://github.com/free-audio/clap) 1.2.11, [clap-wrapper](https://github.com/free-audio/clap-wrapper) v0.18.0 and `vst3sdk-pinned` ([vst3sdk](https://github.com/steinbergmedia/vst3sdk) v3.8.0_build_66 with submodules; 3.8.1 does not compile with this wrapper). All three are MIT.

    pnpm install                      # in the repo root
    npm install                       # here
    node gen.mjs
    cmake -S . -B build/cmake -DSDKS=<folder> -DCMAKE_BUILD_TYPE=Release && cmake --build build/cmake --parallel

The plugin is in `build/cmake/out`. Checks: `clang -O2 -rdynamic -o build/native test/native.c -ldl -lm` then `node test/vco.mjs`; `CHROME=<chrome> node test/browser.mjs` then `python test/vst.py` (needs pedalboard); `test/reaper.sh <REAPER folder> <output folder>`; `test/realtime.c`.
