# Do plugin makers need our filter, oscillator, LFO and noise?

Written before any agent ran. Sixteen runs of Sonnet, each alone in an empty project with the packages installed: four instruments (lead, bass, drums, pad), two runs with four blocks in the packages (`FilterModule`, `VcoModule`, `LfoModule`, `NoiseModule`) and two without. Same prompt in both; it names no block and no way of making the sound. The packages' own pages say in one paragraph that the blocks exist.

Counted for each answer by the same script, which does not know the group: which blocks it uses, what it wrote itself in their place, and

- **faults**: does not build; not finite or above 4 with any knob at an end; pitch more than 10 cents off (not drums); sound left 10 s after the last key; aliasing above -40 dB at C7 (not drums), as what is there at 48 kHz and not at 192 kHz; a knob jump that clicks more than 20 dB above the steady sound's own top octave;
- **effort**: seconds, cost, lines, and lines of the maker's own signal code; processor time per block.

A block earns its place when at least half of the runs that have it use it, over all four instruments, and those that have it do better: fewer faults of the kind the block is about, or at least a quarter less cost or time. Used by half without doing better: not proven. Used by fewer: not needed by all; if one instrument's runs all use it, that is said, and it stays out.

With two runs a cell the numbers show a direction, not a rate.
