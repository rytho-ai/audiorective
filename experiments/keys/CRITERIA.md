# One set of note rules for the browser and the plugin?

`MidiToCv` (browser) and `keys.h` (plugin) each hold the rules that turn notes into pitch, gate and velocity per voice. Written before the first run:

1. **The rules can be written once.** `rules.mjs`, in the part of JavaScript the plugin build turns into C, covers voices, stealing, one voice with a stack, glide, bend and the pedal. Its C differs from its JavaScript by at most 1e-6.
2. **They are the browser's rules.** Over at least 200 random tunes, notes at least 5 ms apart, 1 to 4 voices, with and without glide, every output is within 1e-4 of `MidiToCv` in Chromium. Every difference in denser tunes is explained, not tolerated.
3. **`MidiToCv` could stand on them.** A stand-in that keeps a list of what was asked and replays the rules over it passes all of `midi-to-cv.browser.test.ts`, unchanged. If not, what fails says what the change would cost.
4. **Control.** `keys.h` as it is must fail 2 where it is known to lack glide and the stack, or the comparison sees nothing.

Then: 1 and 2 only: write the rules once, turn them into the plugin's C, leave `MidiToCv` alone and tie the two with the random test. 1, 2 and 3: move `MidiToCv` onto them too. Not 1 or 2: keep `keys.h`.
