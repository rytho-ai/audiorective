# Distortion as a dsp() kernel: written before the first run (2026-12-25)

`Distortion` has three arms: `oversample: "none"` uses the browser's own WaveShaperNode (every app does), "2x" and "4x" use a hand-written worklet. Each also takes a curve of one's own.

1. Worklet arms: largest difference <= 1e-6 at 44.1, 48 and 96 kHz, both curves, the knob moving included; JavaScript and C.
2. Native arm, knob still: largest difference <= 1e-6 against the real class in Chromium, both curves; C the same.
3. Native arm, knob moving: the class crossfades two curves for 10 ms, a kernel would glide the knob, so the samples may differ; the kernel must not click more than the class.
4. Speed in the browser: worklet arms no more than 10 % slower than the worklet. The native arm is measured against WaveShaperNode; if a kernel is slower there, the class keeps the native node and only the plugin uses the kernel.
