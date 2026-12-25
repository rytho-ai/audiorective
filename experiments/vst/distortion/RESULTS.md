# Results (2026-12-25, Linux, i5-13600K, Chromium)

| Criterion                   | Result                                                                                                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Worklet arms, 2x and 4x  | Met. Every sample equal, JavaScript and C, both curves, 44.1, 48 and 96 kHz, the knob moving, broken input. A kernel altered on purpose differs by 2e-3                                                                                                |
| 2. Native arm, knob still   | Met after one correction: at most 4.2e-7 from the real class, JavaScript and C. The first version was 1.9e-6 off at full drive, because Chromium's WaveShaperNode finds its place on the curve in single precision; the kernel now rounds the same way |
| 3. Native arm, knob jumping | Met. No sharper bend than in the steady sound, for the class and the kernel. The 10 ms on the way differ: the class crossfades two curves, the kernel glides the knob                                                                                  |
| 4. Speed                    | Worklet arms: a third (2x) and 40 % (4x) less time through the class's own graph. Native arm: 2.7 against 3.0 ms per second of sound with the built-in curve, 2.5 against 2.0 ms with one's own, where the class is one native node                    |

What follows from 4: the oversampling arms could move to the kernel. The native arm with a curve of one's own should keep the native node in the browser and use the kernel only in the plugin.

Not tested: Safari and Firefox, whose WaveShaperNode may round differently; the class's `wet` and `bypass`, which are gains around all this.

`packages/` is unchanged. `compare.mjs` and `browser.mjs` repeat all of this.
