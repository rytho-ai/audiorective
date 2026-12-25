# FeedbackDelay as a dsp() kernel: written before the first run (2026-12-25)

1. Sound: against the worklet in `packages/effects`, same input, largest difference <= 1e-6 at 44.1, 48 and 96 kHz, over the settings the apps use, the extremes, ping-pong and broken input.
2. Automation: with `delayTime` and `feedback` changing every sample (as the worklet allows) the same limit holds. Also measured: the difference when they change once per 128 samples, which is all a `dsp()` param does today.
3. C: same limit against the worklet.
4. Speed in the browser: no more than 10 % slower than the worklet. In C: faster than the worklet.

1 or 3 failing: effects cannot simply be rewritten. 2 failing: `dsp()` needs per-sample params first. 4 failing: speed up `dsp()` before moving any effect to it.
