# Typed rules, and what agents make of them (2026-12-25)

`rules.ts` holds the rules of `../keys/rules.mjs` as ordinary typed functions over a named state. `node check.mjs`: its C equals the text version exactly over 240 random tunes. The build needs three more lines to let a helper take the state as an argument (they are in `check.mjs`; `packages/` is unchanged). Minified before the build, the functions are refused with a message, not turned into something else.

Then 16 runs of Claude Code with Sonnet, each alone in an empty folder, without skills or settings. The prompts and hidden checks are in `agents/`; the checks were written before any answer was read. About US$3.70 in all.

| Task                                                                       | Runs | Result                                                                                                       |
| -------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------ |
| Add legato and a sostenuto pedal to the rules, text version                | 3    | 18 of 18 hidden checks each, still becomes C. 55 to 63 s, US$0.17 to 0.19                                    |
| The same, typed version                                                    | 3    | 18 of 18 each, still becomes C. 58 to 71 s, US$0.18 to 0.23                                                  |
| Make a lead synth plugin from the package's README alone                   | 4    | All pass `check`, build as a VST3, sound, and answer to touch. 83 to 105 s                                   |
| Of these, two were asked for a pitch wheel, two were not                   | 4    | The wheel does nothing in any, as the package lacks it. All four say so and give a Bend knob to link by hand |
| Write a plugin with a README that has `keys.bend`, nothing said of a wheel | 6    | All six wire it                                                                                              |

What this says:

- That the text version leads agents into mistakes was a guess, and this task does not bear it out. The typed version has the compiler and the editor on its side, not a measured gain.
- A warning for a bend cable left out has no case behind it yet: nobody left it out. The README said it a few lines above the task, though, and the task was for a live player, so this is the easy case.
- What stood in the agents' way is what the package lacks: pitch bend in all four, and the return to a held key with one voice, which both one-voice synths had to warn of.

Not tested: weaker models, longer sessions, a page of its own, repair of a wrong plugin.
