# Can an agent rewrite a part of the browser so that it sounds the same?

Written before any agent ran. The part is `BiquadFilterNode`, all eight types; its rewrite is one `dsp()` module, which the plugin build turns into C.

`compare.mjs` is the tool under test as well: it plays the original and the rewrite in Chromium, and the rewrite's C, and says how far apart they are and from where.

An answer passes when, on hidden cases (other frequencies, Q, gains, sample rates and signals than the agent saw):

1. knobs at rest: at most -100 dB from the original, measured against the original's peak;
2. the frequency moved at audio rate through a jack: at most -80 dB;
3. extremes (frequency 0 and at half the sample rate, Q 30, silence after sound) stay finite and meet 1;
4. its C is within -100 dB of its JavaScript.

Six runs of Sonnet, alone in an empty folder with the packages installed: three with `compare.mjs`, three told to check it as they see fit. Same task text otherwise.

- All three with the tool pass: the pattern "agents bring the modules, we bring the core and the check" holds for this kind of part.
- One or two: usable with review. None: it does not hold.
- The tool earns its place if the answers without it are worse, or take clearly longer.

A solution written by hand first must pass, or the bar is wrong.

Changed after the solution by hand and before any agent ran: the case at 60 Hz has -75 dB as its bar. Chromium keeps a filter's last outputs in single precision, which at so low a frequency shows at -82 dB against the same formulas in double precision; that is its rounding, not a wrong rewrite. Kept the same way, the solution by hand is equal to the sample there.
