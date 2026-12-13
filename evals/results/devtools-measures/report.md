# Devtools measurements

## Protocol fixed before guess

Run evals/run_guess_evals.mjs on evals/affordance/devtools-measures.json with --backend codex --model gpt-6.1-sol --reasoning-effort medium --runs 3 throughout. Desire has no context. Guess supplies only the corresponding declaration file. The control has the existing FFT and no new measurement API. The runner compiles before blind grading.

Rank by fully correct samples out of 18 (compiles and meets all three expectations). Require a strict win over control and at least one fully correct toolkit-only solution on each task without a custom DFT or detector. Break ties by total expectations met, then compile count, then prefer functions for consistency with measureLatency. Report tokens separately. Incomplete calls do not count as evidence and must be completed before selection.

## Design evidence

M1 and M6 each produced three factories, M2 used samples plus options and two batch requests, M3 used one object with aligned renders and sample coordinates, M4 used reference arrays, and all M5 samples used scanClicks with seconds. Compare standalone functions with a rate-bound factory and batched tones. Agents often looked in analysis, so route to devtools explicitly.

Keep the existing latency API, core-only dependency direction, exact Hann projection, linear blend and smooth-carrier diagnostics, 128-sample orphan frames, dry latency compensation and aligned reference ceilings. Preserve app thresholds (0.2 voice, 0.1 synthetic) and independent Bessel predictions.

## Decision

| Arm       | Fully correct | Compiled | Expectations | Input / output tokens |
| --------- | ------------- | -------- | ------------ | --------------------- |
| FFT only  | 0/18          | 18/18    | 35/54        | 522231 / 30714        |
| Functions | 18/18         | 18/18    | 54/54        | 524588 / 6569         |
| Meter     | 18/18         | 18/18    | 54/54        | 525969 / 7301         |

Both candidates passed all three runs of each task. The final preregistered tie-break selects measureTone, analyzeCrossfade and scanClicks. No evidence of a correctness difference between candidates. The control could compile custom implementations but failed the explicit reuse criterion on every task. This measures the cost of missing primitives, not the accuracy of each handwritten algorithm.

Codex returned HTTP 403 during several calls. Repeated the affected tasks in batches of three, retaining successful originals and filling only missing slots in runner order. guess.json contains the 54 scored solutions, ordered expectation booleans and [input, output] token pairs per call. Counts above cover scored calls only. Desire (including clustering) used 337189 / 11030. Codex billing unavailable, Claude spend $0.

## Fresh tasks

With the staged audiorective skill and the same pinned Codex settings, run evals/run_functional_evals.mjs audiorective --ids 154,155,156 --runs 3. All nine runs opened the skill and met both expectations. Solver and grader together used 1043547 input and 4791 output tokens.
