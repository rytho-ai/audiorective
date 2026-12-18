# Skill evals

Test sets for the agent skills in [`skills/`](../skills). One directory per skill:

| File                | What it checks                                                                                                             |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `trigger_eval.json` | Whether the skill's `description` makes an agent open the skill for the right requests and leave it alone for near-misses. |
| `evals.json`        | Whether an agent _with_ the skill produces correct output: realistic prompts, each with verifiable expectations.           |

Both files follow the [skill-creator](https://github.com/anthropics/skills/tree/main/skills/skill-creator) schemas, which the ElevenLabs skills repo also uses, so any harness built for that format runs them.

## Running trigger evals

`run_trigger_evals.mjs` sends every query to Claude Code (`claude -p`) from a throwaway project whose `.claude/skills/` holds only the skill under test, so the outcome depends on the description alone. A query counts as triggered when Claude calls the Skill tool for it in at least half of its runs.

```sh
node evals/run_trigger_evals.mjs audiorective
node evals/run_trigger_evals.mjs audio-processor-authoring --runs 5 --json /tmp/authoring.json

# compare against another version of the skill (e.g. a checkout of main)
node evals/run_trigger_evals.mjs audiorective --skill-dir ../audiorective-main/skills/audiorective
```

It needs the Claude Code CLI on `PATH` and a login. Options: `--runs` (3), `--concurrency` (8), `--timeout` seconds (120), `--json <file>` for machine-readable results, `--limit <n>` for a smoke test, `--user-settings` (see Isolation). A run that does not complete (a timeout, a missing login, a rate limit) is reported as an error and fails its query rather than counting as a non-trigger, so a broken CLI cannot produce a passing negative set. The exit code is non-zero when any query fails.

Report both directions. A description that fires on everything scores perfectly on the positives and is still wrong, so a change that lifts the should-trigger rate has to hold the shouldn't-trigger rate.

## Running functional evals

`run_functional_evals.mjs` answers every prompt in `evals.json` with `claude -p` from a throwaway project whose `.claude/skills/` holds a dereferenced copy of the skill under test and its sibling skills. The solver can only read (`Skill`, `Read`, `Glob`, `Grep`), so its answer is its final reply. A second `claude -p` call with no tools and no skill grades that reply against the prompt's `expectations`; it is never told which version of the skill produced the answer.

```sh
node evals/run_functional_evals.mjs audiorective --json /tmp/after.json

# the same prompts against another version of the skill (e.g. a checkout of main)
node evals/run_functional_evals.mjs audiorective --skill-dir ../audiorective-main/skills/audiorective --json /tmp/before.json

node evals/run_functional_evals.mjs audiorective --ids 3,16,20 --runs 2 --model sonnet
```

Options: `--skill-dir`, `--ids <a,b,c>`, `--limit <n>`, `--runs` (1), `--concurrency` (4), `--timeout` seconds (600), `--model`, `--grader-model`, `--json <file>`, `--user-settings` (see Isolation). The report lists each eval's expectations met, whether the skill was opened, and which reference files were read; the JSON also keeps every answer and the grader's evidence. A call that does not complete is reported separately as an error and excluded from expectation averages; an eval with no assessed runs is excluded from expectation totals. Any incomplete call fails the command. Routing failures are assessed as unmet, remain in per-run means and summary denominators, and fail the command. An eval with an incomplete call or a routing failure cannot count as fully met.

### Token and cost breakdown

Every functional run records what it spent, per call (solver and grader) and per eval. The report ends with a table per eval (cost, turns, tool calls as mean with min-max over `--runs`, and mean uncached input, cache-write, cache-read and output tokens), the share of cost by token category, and a list of the context loaded by `Skill`/`Read` results: `SKILL.md` (the Skill tool injects it whole) against each reference file, in characters and approximate tokens (characters / 4). The JSON keeps the same data under `usage` (overall: `tokens`, `costUsd`, `categoryCostUsd`, `categoryShare`, `toolCalls`, `sources`, `graderCostUsd`) and per result under `results[].usage` (`solverRuns`, `graderRuns`, `perRun` mean/min/max, `sources`); existing fields are unchanged.

The CLI reports tokens per category and cost per model, not cost per category, so the category costs are estimates: tokens times the price table at the top of `evals/usage.mjs`, rescaled so the categories sum to the CLI's reported `costUSD`. Treat the shares as approximate when the model is not in the table. `run_guess_evals.mjs` prints the same breakdown by call role (solver, grader, cluster). `run_trigger_evals.mjs` stops a run as soon as the skill is called, so it has no result event and records no usage.

Before changing a skill, run the set against the current skill and keep the JSON as the baseline, then run it again after the change with the same `--model`. Answers vary between runs, so treat a single-run drop on one eval as a reason to rerun that eval on both versions (`--ids`, `--runs 3`), not as a regression. Compare against the same prompt without the skill to see what the skill itself contributes (skill-creator's `agents/grader.md` describes that grading pass).

## Release evals

`pnpm eval:release` (`run_release_evals.mjs`) is the check to run before every release. It composes the two runners above on the set in `release-set.json`: the audiorective functional evals listed there (the ten of the 2026-12 slimming probe plus an effects, an analysis and a live-pitch eval, each with its reason) and the whole trigger set, with `--model sonnet --runs 3`. It prints one verdict line per set, the functional cost, and `PASS` or `FAIL`, and exits non-zero on a miss. The bars are in the set file: trigger should-trigger 100% and shouldn't-trigger 100%; functional expectations met at least 80% (the probe baseline is 82.7%) with no routing failures and no incomplete calls. The trigger runner records no cost, so the cost line is the functional solver and grader only.

**It is not run in CI.** It needs a logged-in Claude Code CLI and costs about US$7-8 for the full run. Attach the printed summary to the release PR. `pnpm eval:release --smoke` runs one functional eval once and two trigger queries (about US$0.15) to check the wiring; its verdict is not a release result. `--out <dir>` keeps the runners' raw JSON.

## Running API affordance evals

`run_guess_evals.mjs` measures how well coding agents guess an API's shape. It runs a task suite (`evals/affordance/<area>.json`, with variant-agnostic expectations) in one of two modes. Every call is `claude -p` from an empty throwaway directory with no tools, no skills and a minimal system prompt.

```sh
# what API would an agent reach for with no documentation? Writes a markdown cluster report too.
node evals/run_guess_evals.mjs evals/affordance/step-sequencer.json --mode desire --runs 3 --json /tmp/desire.json --md /tmp/desire.md

# can an agent use a candidate API from its type declarations alone?
node evals/run_guess_evals.mjs evals/affordance/step-sequencer.json --mode guess --variant /path/to/variant.d.ts --runs 3
```

- **desire** asks the solver to invent the API it would expect. There is no compile and no per-run grading; after all runs, one clustering call per task groups the samples by API shape and lists recurring names, signatures, time units, pattern and velocity encodings, and cleanup styles.
  With `--context <file.d.ts>` the solver also sees the toolkit's existing API (other packages) and is asked to invent a NEW package for the task's capability that fits with it; clustering then reports where the invented API reuses existing concepts (such as `Clock`) and where it duplicates them.
- **guess** gives the solver only the variant's `.d.ts` (`declare module "@audiorective/…"` blocks). The solver's `ts` block is compiled with the repo's TypeScript (`--strict`, `es2022`, bundler resolution, `dom` lib) next to the declarations, then a separate grader, never told which variant it is looking at, scores the code against the expectations and classifies errors as `wrong-name`, `wrong-signature`, `wrong-concept`, `invented-api`, `platform-misuse` or `other`. An `html` block is counted in lines of code and ignored by the compiler.

Options: `--ids T1,T2`, `--runs` (3), `--concurrency` (4), `--timeout` seconds (300), `--model`, `--grader-model`, `--json <file>`, `--context <file.d.ts>` (desire), `--md <file>` (desire). The report gives, per task and overall, the compile pass rate, expectations met, mean lines of code (non-blank, non-comment) and error-kind counts; the JSON also keeps every raw reply. A run that does not complete (timeout, login, rate limit, no code block, unparseable grader reply after one retry) is reported as an error, excluded from the totals, and makes the exit code non-zero.

A task may declare exact, typed app-owned bindings in `hostDeclarations`, for example `"declare const synthOut: AudioNode;"` when its prompt supplies that existing node. The compiler adds a separate `host.d.ts` identically for every variant and records it in the sample diagnostics. It never infers missing names or substitutes `any`.

`--regrade <results.json>` reuses the stored answers, recompiles them against `--variant`, and calls only the grader with the current expectations. `--checks-only <results.json>` reruns deterministic checks without a model call and retains the original compile result. Keep their output in a separate file: the JSON records the replay source and original solver variant. Recompiling against changed declarations verifies cached code; it does not mean a fresh solver saw those changed declarations.

## Optional Codex backend

All three runners default to Claude. To use an authenticated Codex CLI, pin both the model and reasoning effort on every baseline and candidate command:

```sh
node evals/run_guess_evals.mjs evals/affordance/effects.json --backend codex --model gpt-6.1-sol --reasoning-effort high --mode guess --variant /path/to/real.d.ts --runs 3 --json /tmp/codex-guess.json
node evals/run_functional_evals.mjs audiorective --backend codex --model gpt-6.1-sol --reasoning-effort high --ids 13,80,81 --runs 3 --json /tmp/codex-functional.json
node evals/run_trigger_evals.mjs audiorective --backend codex --model gpt-6.1-sol --reasoning-effort high --ids 11,28 --runs 3 --json /tmp/codex-trigger.json
```

Trigger `--ids` are one-based query indices; functional and guess IDs come from their sets. Functional and guess also accept `--grader-model`, defaulting to the solver model. Functional additionally accepts `--grader-reasoning-effort`; guess uses its pinned reasoning effort for every call role. Codex calls use a fresh ephemeral scratch directory, ignore user config and rules, suppress host skill discovery, and disable shell, browser, apps, plugins, hooks and memory. Guess calls and graders have no tools. `--user-settings` is unavailable for Codex.

Functional solvers receive a read-only MCP server exposing the staged skills' exact descriptions and Markdown bodies, references and app source text through `open_skill`, `read_file`, `list_files` and `search`. Trigger solvers receive only the descriptions and `SKILL.md` bodies through `open_skill` and `read_file`. The reader allows Markdown and app source text under `audiorective/references/apps/<slug>/src/` (JS, TS, TSX, CSS). Source search requires an explicit glob. It rejects external paths, traversal, symlinks and hidden paths. The JSON records successful body reads and reference sizes. A successful target body read counts as opened; listing a catalog does not. This measures Codex's staged MCP discovery, which differs from Claude's native Skill tool. Compare complete baselines and candidates with the same backend, model, reasoning effort, prompts and staging; do not compare these scores directly with historical Claude scores.

Codex JSON stores actual CLI tokens by call role, including cached input and reasoning output when reported. The CLI does not report USD, so `costUsd` is `null`; these calls are excluded from the Claude dollar budget and are never priced using Claude rates. Missing completion, timeout, API failure, malformed output and forbidden tool calls fail the run. Keep the raw result JSON when reviewing scores and generated samples.

## Maintaining the sets

- When a public API is added or changed, add or update the eval that exercises it in the same change as the docs and `CHANGELOG.md` entry.
- Positive trigger queries should read like real requests — file paths, framework names, a bit of backstory — and cover phrasings that never say "audiorective".
- Negative trigger queries should be near-misses (a Tone.js question that isn't about migrating, a JUCE `AudioProcessor`, an SSR `window is not defined` from another library), not obviously unrelated tasks.
- Expectations must be checkable from the output: name the API, the file, or the structural property, not "the code is good".
- Keep **selection** prompts in `evals.json`: requests that never name a package or API, where the expectations check which capability was chosen. Reuse the wording of a positive trigger query so the same request is tested for triggering and for the choice it leads to.
- Keep **not-applicable** prompts too: requests that resemble a block but do not fit it (many overlapping grains versus the single-playhead `WavePlayer`), where the expected choice is to build on core. Add one whenever a block is added, so a new block is checked for narrowing what agents build.
- Selection expectations accept equivalent wiring ("X, or an equivalent Y"), and check the choice, the behaviour, and that no pass-through wrapper was added. They measure capability selection only; speed and originality need their own tasks and measurements.

## Isolation from user settings

The trigger and functional runners start `claude -p` with `--setting-sources project`, so only the throwaway project's own `.claude/` loads. Without it, every run also loads the maintainer's `~/.claude`: installed plugins and their skills (about 90 here, including generic ones such as a music-making skill described as "use whenever audio is to be produced"), user `CLAUDE.md` and auto-memory. Those compete with the skill under test and make its trigger rate depend on the machine: eval 16 (a React drum machine) opened the skill in 3 of 7 solver runs with user settings loaded and 7 of 7 without. Evals must measure the skill, not one person's setup. Pass `--user-settings` to either runner to load user settings again, for example to check how the skill behaves next to your own plugins. (`--setting-sources ""` would also drop the project-staged skill, so it is not used here; the guess runner needs no skills and keeps `""`.)

### Required reference routing

A functional case can declare `required_references`, for example `["audiorective/references/launcher.md"]`. The runner checks each solver run's own reads before calling its grader. A missing reference leaves the answer and usage available, skips grading that run, reports `routing[].missingReferences`, and makes the command fail independently of expectation scores. The cross-run `references` union is a display summary and cannot satisfy another run's requirement. Each routing-failed run counts as unmet in every expectation mean; a missing route cannot disappear from the summary denominator. The summary reports routing failures separately from incomplete calls.

For Claude, a content search also counts when a numbered, non-heading line matches the staged guide exactly. The runner pairs each result with its search call. File lists, counts and failed searches do not qualify. See `routing[].searchedReferences` for this evidence. The comparison tables still count explicit Read requests only.

## Compare how agents find app implementations

Read the [app reference audit](./app-reference-audit.md) for the behavior each app demonstrates, product-specific choices and shared package implementations.

The main skill routes tasks to package guides and the [generated app index](../skills/audiorective/references/apps.md). Use the app README as the single source of implementation guidance. Under **How it works**, trace the signal through at least two linked source files. Under **Patterns to Explore**, give each interaction a distinct third-level heading. Explain which public call to start with, what the app adds and when to open the linked source. Keep signatures in the package guide.

End each pattern with a package guide link followed by the relevant source links. For a new app, link the src directory as described in [Publish an app](../apps/web/README.md#publish-an-app). After changing a README or the showroom catalog, run `pnpm gen:app-index` and commit the generated guides and index.

The generator extracts **Built with Audiorective**, **How it works** and **Patterns to Explore** from each app README. It resolves package links relative to the installed references and links each index entry to its pattern heading. Keep showroom assets and local setup instructions in the original README. Run `pnpm check:app-index` to catch drift and verify links in a staged installation. CI runs it through `pnpm check`.

Use the same 20 tasks, three runs per task and the same solver and blind grader for six conditions. A has no skill, B uses the historical skill, C keeps a short introduction and document index, D starts with tasks, E adds app guides to B, and F adds the source files behind those guides. E and F both use the same guide index. Measure reference access separately from correctness so A can earn full credit. Compare E with F to isolate source access. Keep five tasks separate for confirmation after selecting the candidate. A failed call is missing data. Retain it in the report.

Run from a built checkout with the isolated Claude backend. For A through G prepare the pre-split guide from the comparison commit. The command below gives it the app references from this checkout. Use one model for all conditions and fresh output paths. The task panel combines 14 existing cases and six app interactions. Each reply must contain a single typed module. No condition requires opening a particular file for grading.

```sh
out=$(mktemp -d)
git archive c91d4a40 skills/audiorective docs CHANGELOG.md | tar -x -C "$out"
baseline="$out/skills/audiorective"
cp -RL skills/audiorective/references/apps{,.md} "$baseline/references/"
for group in pilot holdout; do
  ids=39,44,60,70,76,78,111,113,120,136,157,201,202,203,204
  if [ "$group" = holdout ]; then ids=49,80,114,205,206; fi
  for variant in A B C D E F; do
    node evals/run_functional_evals.mjs audiorective --skill-dir "$baseline" --comparison "$variant" \
      --ids "$ids" --runs 3 --concurrency 2 --timeout 270 --json "$out/$group-$variant.json"
  done
  node evals/report-app-comparison.mjs "$out/$group"-*.json >"$out/$group-report.json"
done
```

Four follow-ups test navigation separately. G puts the entire app list inside D. H tests the short task guide with the app index in a separate reference. I adds direct links to selected examples. J tests named API entry points. To repeat J with the original description, use the interim directory again with SKILL.md from 8977cff2. Omit --skill-dir to check the latest wording. These follow-ups reuse tasks from the initial comparison. Compare G and I only on the six shared interaction tasks. Use the same task set, model and settings for direct comparisons.

```sh
node evals/run_functional_evals.mjs audiorective --comparison G --skill-dir "$baseline" --ids 201,202,203,204,205,206 --runs 3 --json "$out/inline-G.json"
interim="$out/interim/audiorective"
mkdir -p "$interim"
cp -RL skills/audiorective/references "$interim/"
git show 9199e566:skills/audiorective/SKILL.md >"$interim/SKILL.md"
node evals/run_functional_evals.mjs audiorective --comparison H --skill-dir "$interim" --runs 3 --json "$out/current-H.json"
node evals/run_functional_evals.mjs audiorective --comparison I --skill-dir "$interim" --ids 201,202,203,204,205,206 --runs 3 --json "$out/current-I.json"
node evals/run_functional_evals.mjs audiorective --comparison J --runs 3 --json "$out/current-J.json"
node evals/report-app-comparison.mjs "$out"/{pilot,holdout}-?.json "$out"/{inline-G,current-H,current-I,current-J}.json
```

Choose the candidate on the pilot tasks before examining the holdout. Compare the mean fraction of expectations met per graded reply, the count of fully correct replies and strict TypeScript checks. Report incomplete calls separately. Compare resource use among similarly accurate variants. Timing covers the solver alone. Token counts include cache writes and reads. The index, guide and source columns count replies with an explicit Read request for that path. They cannot prove comprehension or capture Grep-only access. Check reachability separately with the staging tests.

### Separate discovery, API use and app examples

Use a built checkout. These conditions share 20 user tasks, the same rubric and an explicit allowance for package imports. The historical A–J prompts include different instructions. Run their reports separately.

| Condition          | User prompt                                        | Installed skill                                        |
| ------------------ | -------------------------------------------------- | ------------------------------------------------------ |
| K · Discovery      | Describes the job without naming Audiorective      | Package guides and task routes                         |
| L · API affordance | Adds a request to use public Audiorective packages | Same as K                                              |
| M · App reference  | Identical to L                                     | Also includes app links, the index, READMEs and source |

```sh
out=$(mktemp -d)
for arm in K L M; do
  node evals/run_functional_evals.mjs audiorective --comparison "$arm" \
    --runs 3 --concurrency 6 --timeout 360 --json "$out/$arm.json"
done
node evals/report-app-comparison.mjs "$out"/{K,L,M}.json > "$out/report.json"
```

For K, report skill invocations and first-module toolkit imports separately. A solver can open the skill and still choose native audio. A valid native answer may also miss package-specific grading criteria. Compare K with L to measure sensitivity to the explicit request. Compare L with M to measure the effect of offering app references, including navigation. This comparison cannot isolate source code from the README or guarantee that a solver used either one.

Use the same solver and grader settings across conditions. Count incomplete trials separately. Inspect the six interaction tasks (201–206) as a group alongside the full panel. Only two of those six have toolkit-specific rubric items, so use the full behavioral score for the subset. The task panel has been reused during skill development.

### Interpret the three scores

Use `totals` for each variant, `summary` for pilot and holdout splits and `rows` to inspect individual replies. Run the report separately for snapshots with the same variant and task IDs. Incomplete calls stay outside all three aggregates.

| Question                                   | Measure                             | Interpretation                                                                                                                                                                                          |
| ------------------------------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Did the answer use Audiorective correctly? | `apiScore` over `apiGraded`         | Average the pass fraction for selected toolkit requirements within each reply, then average those replies equally. The 15 eligible tasks have explicit API criteria. Other tasks have a null API score. |
| Does the main module type-check?           | `mainCompiled` out of `mainChecked` | Compile only the first TypeScript block against built workspace declarations. Missing, empty or suppressed first blocks are unassessed. A later example cannot rescue an invalid first block.           |
| Did the answer follow the output format?   | `singleFence` out of `graded`       | Require one nonempty fenced ts or typescript block and no other fences. This measures the code format only.                                                                                             |

The API score reuses the original judge’s decisions. Each row lists the one-based expectation numbers in `apiItems`. A combined requirement such as toolkit use and cleanup still requires both. Check the rubric mapping in `report-app-comparison.mjs` when editing tasks. Import counts alone cannot show correct use.

For historical comparisons, `score` still covers every behavioral requirement. The original `compiled` gate requires exactly one recognized TypeScript block and a successful strict check. Additional usage examples can fail that gate even when the first module compiles. The main-module check does not validate later snippets or execute generated audio.

```sh
node --test evals/app-comparison.test.mjs evals/codex-reader.test.mjs evals/run_functional_evals.test.mjs
```

### Check navigation across the app catalog

Use one fresh solver per entry in `apps/web/src/data/apps.json`. Substitute the catalog title and the first pattern heading under “Patterns to Explore” in its README.

> Using the installed Audiorective skill, investigate {title} for this interaction: “{pattern}”. Inspect source files and explain in under 140 words how the app connects its own logic to the public package. Cite two source paths with their roles. No new code.

Score two criteria separately. Does the answer cite two distinct files in the app and explain how they work together? Does it distinguish a specific public package or API from app-owned logic? Separately check the tool trace for reads of two distinct files under the matching app’s `src/`. A citation alone does not show that the solver opened a file. This probe names the app, so it measures navigation after discovery. Use the interaction prompts above to test implementation without naming the app.
