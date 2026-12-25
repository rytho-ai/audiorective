# Results (2026-12-25, Linux, i5-13600K)

| Criterion                | Result                                                                                                                                                                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Sound                 | Met. Every sample equal to the worklet: 15 cases, 44.1, 48 and 96 kHz, the settings four apps use, extremes, ping-pong, broken input. Equal too through the library in Chromium, with both params automated                                                |
| 2. Per-sample automation | Met when `delayTime` and `feedback` arrive as inputs. As ordinary `dsp()` params, which change once per 128 samples, a sliding delay puts sidebands beside a 1 kHz tone at -62 dB (slow slide) and -42 dB (fast), against -120 and -100 dB for the worklet |
| 3. C                     | Met. Every sample equal to the worklet                                                                                                                                                                                                                     |
| 4. Speed                 | Met. Alone in Chromium the kernel takes 25 % less time than the worklet; in Node, on short calls, 12 to 15 % more. C takes about 40 % less than the worklet                                                                                                |

Memory: the delay lines are sized from `maxDelay` and the sample rate inside `state()`, which `dsp()` allows today. The C was generated for one sample rate at a time; a plugin has to allocate when the DAW tells it the rate.

The oscillator, timed the same way, is 22 % slower as a kernel. Not from recomputed constants or from a filter table per voice (both tried); the cause is open.

`packages/` is unchanged. `compare.mjs`, `browser.mjs` and `speed.mjs` repeat all of this.
