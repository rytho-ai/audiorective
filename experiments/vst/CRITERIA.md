# Written before the first plugin run

Question: can a synth written with audiorective run as a VST3 in a DAW, sounding like the browser and staying in time?

1. Oscillator: the `dsp` version matches the hand-written worklet, largest difference <= 1e-6 on all four waves.
2. Host: pluginval passes at strictness 5 or higher, and REAPER loads and plays it.
3. Sound: the same notes through the VST3 and through the real audiorective graph in Chromium differ by <= 1e-5 (-100 dBFS).
4. Offline equals live: output does not depend on the block size, and an export equals the recorded realtime playback.
5. Realtime: 8 voices at 128 samples, 48 kHz, real-time pace for 60 s: worst block under 50 % of the 2.67 ms deadline.
6. State: save and reopen keeps every parameter; two instances do not affect each other.

3 or 5 failing means this route needs a rethink. Not covered here: a web UI, macOS, Windows.
