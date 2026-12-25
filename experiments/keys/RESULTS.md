# Results (2026-12-25, Linux, Chromium)

| Criterion              | Result                                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Written once        | Met. The generated C equals the JavaScript exactly over 240 random tunes (42,711 events), 1 to 4 voices                                                                                                                                                            |
| 2. The browser's rules | Met in substance, not to the letter. Of 240 tunes with notes at least 5 ms apart, 230 agree within 1e-4. Nine differ by up to 3e-4 of an octave while the pitch glides, the size of one sample's glide. In one the 5 ms trigger is cut short by a strike before it |
| 3. `MidiToCv` on them  | Its own 35 tests pass on the stand-in, once events at the same instant were put in the right order. A 36th, written here, fails: see below                                                                                                                         |
| 4. Control             | Met. `keys.h` differs in 19 of 30 tunes with one voice and 12 of 30 with several voices and glide; without glide its several voices agree in all 60                                                                                                                |

**Two faults in `MidiToCv`**, found by the dense tunes (events 1 sample to 6 ms apart) and confirmed alone:

- Every voice is held, a note takes one and is let go within 4 ms, and the next note comes within those 4 ms: it sounds at the pitch of the note before it, for as long as it is held.
- One voice, a key held and another touched for less than 4 ms: the held note goes silent and stays silent.

Both come from what was scheduled for the end of the 4 ms gate dip and is no longer wanted. The shared rules do neither. All 240 dense tunes differ; in 234 the first difference follows such a meeting within 9 ms, in the other 6 it is a glide one sample apart. Differences after the first were not looked at.

**What moving `MidiToCv` would cost.** The stand-in replays everything asked at each change. An earlier note asked for later can therefore move a note that already has a voice, and `noteOn(...).voice` is then wrong; the real one keeps it. It also took 76 ms instead of 9 for 300 notes, as its list is never shortened. Both look mendable (hold given voices, forget what is over), and neither is tried.

`packages/` is unchanged. `run.sh` repeats all of this.
