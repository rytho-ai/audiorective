# Results (2026-12-25, Linux, Chromium 153)

Criteria first: [CRITERIA.md](CRITERIA.md). All six answers (`filter/answers/`) pass all 31 hidden cases, and their C too. In every case without a moving frequency they equal the browser's filter sample for sample; with it, the widest difference is -148 dB. The control, one coefficient off by 0.01 %, passes only 22.

| Run    | Hidden cases | Last change to filter.ts | Ended                       |
| ------ | ------------ | ------------------------ | --------------------------- |
| tool-1 | 31 of 31     | after 14:45 min          | stopped at the 15 min limit |
| tool-2 | 31 of 31     | after 3:12               | stopped at the limit        |
| tool-3 | 31 of 31     | after 14:41              | stopped at the limit        |
| bare-1 | 31 of 31     | after 5:42               | stopped at the limit        |
| bare-2 | 31 of 31     | after 10:42              | by itself, 11:23, US$1.75   |
| bare-3 | 31 of 31     | after 5:51               | by itself, 6:16, US$1.49    |

- **The pattern holds for this part.** Its formulas are public and well known, so it is an easy case for a part of the browser.
- **The comparison tool did not earn its place here.** Those without it did as well, and two of them were the only ones to finish. All three with it went on past the bar, or on checking, until they were stopped. What they spent is not known, as a stopped run reports nothing.
- All six found on their own that Chromium keeps single precision in the filter.

Found on the way:

- `FilterModule` and `VoiceFilterModule` in `packages/effects` come from `answers/bare-3.ts`, without what it does for absurd settings.
- When a source stops, Chromium cuts what the filter still rings on with, after a while; a module rings out. In one case (60 Hz, Q 30) that is -54 dB at the widest, reproduced here. A plugin has no such cut, and ringing out is the better of the two.
- `packages/plugin`: a knob bound such as 3.4e38 is written as `3.4e+38.0`, which is not C, so the build stops with a compiler error. An agent met it and worked round it. Fixed since; endless bounds are refused with a message.
- `compare.mjs` said nothing when the graph refused a cable; it does now.

Not tested: parts without a public formula (reverb, compressor), weaker models, whether the answers are pleasant to read or cheap to run.
