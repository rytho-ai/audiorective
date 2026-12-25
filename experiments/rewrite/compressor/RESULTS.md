# Results (2026-12-25, Linux, Chromium 153)

Criteria first: [CRITERIA.md](CRITERIA.md). **All six pass**: 21 of 21 hidden cases each, and their C is the same as their JavaScript.

Two of them wrote that rare settings are off by much more, which the 21 cases do not show. So every answer was then measured on 1,500 random settings (`random.mjs`), half where a musician would be and half anywhere in the node's ranges. This was not in the criteria.

| Answer     | Hidden cases | Random settings above -60 dB | Worst        | At or below -100 dB | Last edit | Ended                     |
| ---------- | ------------ | ---------------------------- | ------------ | ------------------- | --------- | ------------------------- |
| tool-1     | 21 of 21     | 0                            | -68.5 dB     | 97.5 %              | 19:41 min | stopped at 20 min         |
| tool-2     | 21 of 21     | 0                            | -70.6 dB     | 99.7 %              | 1:57      | stopped at 20 min         |
| tool-3     | 21 of 21     | 4                            | -47.7 dB     | 84.5 %              | 1:17      | stopped at 20 min         |
| bare-1     | 21 of 21     | 0                            | -68.5 dB     | 97.7 %              | 20:00     | stopped at 20 min         |
| **bare-2** | 21 of 21     | **0**                        | **-72.1 dB** | **99.9 %**          | 6:51      | by itself, 8:04, US$1.30  |
| bare-3     | 21 of 21     | 0                            | -68.5 dB     | 97.5 %              | 3:28      | by itself, 12:40, US$1.65 |
| by hand    | 21 of 21     | 9                            | -47.7 dB     | 73.4 %              |           |                           |

- Agents can bring a part whose workings the specification leaves open, when the model knows the browser's source, as it plainly does here: the answers have Chromium's own constants. That says little about a part it does not know.
- What sets the best apart is a logarithm rounded as Chromium's is. The knee is found by bisection, and a last digit that differs now and then ends it at another place.
- The tool shows no gain again. The best answer came without it.
- "Stop once it meets the bar" did not work for four of six. Two had their last version within two minutes and spent the rest checking it.
- `bare-3` reports one of its own settings at -24.7 dB (threshold -5.5, ratio 14, hardly any attack, release 6 ms). None of the 1,500 came near that, so rarer and worse cases exist than this table shows, perhaps in the others too.
- Only this Chromium was measured. Another version or system may round otherwise.

`DynamicsCompressorModule` in `packages/effects` comes from `bare-2`, with the logarithm of `tool-2`, which needs no table, and checked against Chromium's source line by line. Over 3,000 other random settings its worst is -61.7 dB, 99.7 % are at or below -100 dB, and 97.4 % are the same to the sample; its C equals its JavaScript in all of 180. Chromium takes its decibels from the C library of the system, so on another system its own sound differs in the rare settings too. The code is a port of Chromium's, under its BSD license: see `packages/effects/NOTICE.md`.

A review of the module then looked for worse settings on purpose, over about 100,000 random ones. About 1 in 10,000 is further off than -60 dB, and with knobs at rest the worst found is -38.3 dB (threshold -37.1, knee 28.1, ratio 10.4, attack 0.013, release 0.41, a 616 Hz tone in steps of level; the gain is off for 32 frames at a time). The logarithm explains it: with the table of Arm's `logf`, which this system's C library uses, the cases tried are the same to the sample. The module keeps the short logarithm, because on a system with another C library the node itself lands elsewhere in just these cases. Two things more came out of it:

- A release of 0 with a constant input can put the full gain at another moment than the node does. The node jumps too.
- The node stops 1.6 s after its input falls silent and keeps its gain until sound returns; the module goes on letting go. After a pause that is up to -15 dB apart, with a threshold of -60 or lower, a high ratio and a release of 1 s.

The code others wrote that these answers repeat is listed in [NOTICE.md](../NOTICE.md).
