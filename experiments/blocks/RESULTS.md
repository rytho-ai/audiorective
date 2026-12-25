# Results (2026-12-25)

Criteria first: [CRITERIA.md](CRITERIA.md). Answers in `answers/`. **None of the four blocks earns its place.**

| Block          | Used by those that had it (of 8)    |
| -------------- | ----------------------------------- |
| `FilterModule` | 2, both leads                       |
| `VcoModule`    | 1, a lead                           |
| `LfoModule`    | 0                                   |
| `NoiseModule`  | 0, though both drum kits make noise |

|                                                                                 | With blocks    | Without        |
| ------------------------------------------------------------------------------- | -------------- | -------------- |
| Pass `check`, build, sound                                                      | 8 of 8         | 8 of 8         |
| In tune within 10 cents, end after release, no wild knob, aliasing below -40 dB | all            | all            |
| Clicks when a knob jumps (more than 20 dB above the top octave)                 | 4 of 8         | 3 of 8         |
| Mean time, cost                                                                 | 138 s, US$0.60 | 125 s, US$0.57 |

- **They knew.** In four more runs with the blocks and a record of every step, all four read of them and opened their source; one, the lead, used the oscillator, the others none. Why they wrote their own they do not say.
- Most write one module that is the whole voice, instead of cabling parts.
- What the package already had was used little as well: `FeedbackDelayModule` in all four leads, `Env` in one, `Vca` in none. In the eight earlier synths, asked for in other words, `Env` was in six.
- `VcoModule` is dear: the lead with it takes 294 us per 128 frames, the others 18 to 135. Measured with others running, so roughly.
- The click test counts little: a bass has next to nothing above 10 kHz, so any change stands out there.

Not shown: that people would do the same, or other models; that a whole voice, or something hard such as a reverb, would not be used; that wrong parts would be found, as these agents made none. Two runs a cell show a direction, not a rate.
