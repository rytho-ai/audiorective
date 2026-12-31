# Audiorective — Agent Instructions

Modular toolkit for web audio development. Independent, composable packages that work alone or together.

Start with [Contributing to Audiorective](CONTRIBUTING.md) for reports, proposals and pull requests. Follow the [focused checks](CONTRIBUTING.md#run-a-focused-check) and [verify affected consumers](CONTRIBUTING.md#check-affected-consumers) against actual test output.

## Documentation Tiers

- `AGENTS.md` (this file) — contributor conventions for working in this repo
- `docs/` — full API reference per package, also rendered on the site. Each package guide ends its API with an "Exports" section listing every name of every entry; `pnpm check:exports` fails when it drifts from the built declarations, and `node scripts/check-exports.mjs --write` regenerates it
- Generated API blocks in `docs/` — `<!-- api: <pkg>[/<entry>] <names> -->` … `<!-- /api -->` holds a name's doc, signature and member table, filled from the built declarations and their JSDoc by `node scripts/gen-api.mjs --write`; `pnpm check:api-docs` fails when one is stale. The `<!-- edit-coverage -->` table in `docs/mcp-daw.md` works the same way, from the `EDIT_*` maps in `packages/daw/src/project-edits.ts`. Anything that explains one API (a member's behaviour, a default, a pitfall of one method) goes in its JSDoc, never in a hand-written doc paragraph, and a generated block is never edited by hand. A doc page keeps only what ties several APIs together, each idea with one example, and ends with a generated Reference section
- `skills/` — consumer-facing skills (install via `npx skills add rytho-ai/audiorective`): `audiorective` for building apps, `audio-processor-authoring` for writing processors. See "Skills" below.
- `evals/` — trigger and functional test sets for the skills, and API-affordance suites (`evals/affordance/`)

### Writing a docs page

A page in `docs/` is for a developer who wants to get a job done. Most readers need the finished conclusion, not how it was reached: state what to use and what to do, and leave out design history, alternatives that were considered, how a number was measured, and why the code is built the way it is. A pitfall stays, stated as what to do or avoid. It keeps:

- which API to use, and in what order;
- the pitfall that bites in normal use;
- one example per idea.

Everything else lives somewhere it is maintained with the code:

- **One API's behavior** (a member, a default, an option, a limit, an error) goes in that API's JSDoc. It reaches the page through a generated block.
- **Format edge cases, other applications' quirks and verification records** go on a compatibility page such as `dawproject-support.md`.
- **Text that already exists elsewhere** is deleted, after a grep confirms it. Link to it instead.

Writing style:

- Plain words, one idea per sentence, no em-dash asides, American spelling.
- Every statement is backed by the code, its JSDoc or a test; drop one you cannot back. Every example type-checks.
- Start each section with one sentence on what the thing is for, so a newcomer can follow it.
- Keep as little hand-written text as possible: link to a page or a generated block instead of restating it.
- A heading's text is its anchor. Rename a heading only together with every link to it, including the skills' section names.
- An example without `fragment:` in its fence is type-checked. Fix the example; do not turn it into a fragment.
- A page over about 2,000 words of hand-written prose is a sign it mixes jobs. Split it into a hub and topic pages, as `core` and `daw` are.

## Monorepo Structure

```
@audiorective/
├── core         # Reactive state for audio parameters (alien-signals): Param, AudioProcessor, engine, peaks, automation
├── clock        # Timing and scheduling: transport, tempo, look-ahead tick windows, rulers; `createSongClock` (the song position as module signals)
├── effects      # DSP effects, editable EffectChain, channel strips, send buses and offline time-stretch
├── devtools     # Dev-time validators, e.g. impulse-based latency measurement
├── player       # Headless range playback: WavePlayer (selection, loading, offline stretch)
├── recorder     # Headless AudioWorklet PCM take capture: AudioRecorder
├── samples      # Headless sample import, storage and previews: SampleLibrary
├── pads         # Headless choke-group sample hits: PadBank
├── analysis     # Analysis by category: Analyzer socket and catalog (root), `/onsets` `/beats` `/key` `/loudness`, `/live` meters, `/dsp` parts
├── sequencer    # Headless lane-based step sequencer: StepSequencer (notation and sounds)
├── launcher     # Headless clip launcher: ClipLauncher (tracks of clips on quantized boundaries of a clock)
├── midi         # MIDI note data and event projection (root); browser take recording (`/web`), `MidiToCv`
├── score        # Notation rules as pure functions (staff layout, meters, keys, marks, repeats, drums); `/musicxml` import and export. Imports no `@audiorective/*` package
├── synth        # Ready-made modules in the MidiToCv signal convention: Vco, Lfo, Env, Vca, Noise
├── rack         # `Patch` JSON and `createRack` (a live module graph kept equal to it, also under a host that owns the patch), `AudioIn` and `AudioOut`; `/mcp` `rackTools`
├── host         # Browser WebCLAP plug-in host (`/webclap`)
├── plugin       # An instrument defined once: `openPlugin` plays it in a page, `/build` and the `audiorective-plugin` command make a VST3, an AU and a WebCLAP of it. Private so far
├── widgets      # Browser waveform, player, piano-roll and arrangement views
├── daw          # `/project` model, `/selection` shared selection, `/dawproject` codec (all pure), `/runtime` browser Workspace, `/mcp` MCP tools for a Workspace, `/score` notation data in a song; root joins the first four
├── mcp          # Node MCP stdio server relaying agent tool calls to a page over WebSocket, and `/page`, the browser-safe page side (`connectMcpBridge`); imports no audiorective package
├── react        # React bindings
├── threejs      # Three.js bindings (engine glue, scene transform sync)
└── playcanvas   # PlayCanvas bindings (engine glue, entity-to-panner transform sync)
```

`apps/web` hosts the site and focused examples. Keep each app’s translations in its own `src/i18n/`, including `apps/web/src/i18n/` for the website. Run `pnpm check:i18n` to check UI sources for inline Chinese copy. The other workspaces under `apps/` are independent apps. See the [app catalog](apps/web/src/data/apps.json) for the current list. Packages never import from apps. An `@audiorective/<pkg>/internal` entry (today `core/internal` and `midi/internal`) is for sibling `@audiorective/*` packages only, with no stability promise: apps must not import it, and `pnpm check:layers` fails when one does.

## Layering

Four layers; an import points down, never up, and never sideways inside layer 2 or 3:

```
4  apps          apps/web and standalone apps under apps/
3  widgets ∥ daw (daw/runtime, daw/dawproject, daw/selection, daw/project, daw/score) ∥ plugin
2  capabilities  clock, midi, score, effects, synth, rack, host, player, recorder, samples, pads, analysis, sequencer, launcher
1  core
   side          react, threejs, playcanvas, devtools: import core only
```

- `widgets` and `daw` are parallel and never import each other; the app wires them. `widgets` takes local structural contracts, the pure `midi` root and type-only `player` imports, not capability runtime classes.
- A capability module imports only `core`, never another capability module or layer 3. Each capability is its own package with a root entry. A module is _standalone_ (works given an `AudioContext`) or _borrowing_ (`sequencer`, `launcher` need a `BeatTiming` or transport from the caller). Cross-module contracts such as `CancellableEvent` and `BeatTiming` live in `core`. Importing a sibling capability module is an exception that needs a written reason.
- `daw/project` imports `core`, the `midi` root, pure `effects/equalizer-bands` validation and the `rack` root (patch validation, for a rack insert, a patch instrument and a track's modulators); its effects-preset data lives inside `daw`. It takes PCM as core `PCMData`, not recorder types. `daw/dawproject` imports `daw/project` and `core`. `daw/runtime` imports `daw/project`, `core` and the capability modules it needs (listed with a reason in `DAW_RUNTIME_CAPABILITIES` of `scripts/check-layers.mjs`; `analysis` gives the renders their loudness measurement), and does not import `daw/dawproject` or `widgets`. Browser-storage helpers (`createOpfsAudioMediaWriter`) and the audio-fallback export (`exportAudioFallbackTo(workspace, …)`) live in `daw/runtime`; `portabilityReport(project)` lives in `daw/dawproject`. `daw/selection` imports only `daw/project` and `core`. `daw/mcp` (`mcpTools`) imports `daw/project`, `daw/runtime`, the root's `saveWorkspace`, `core` and `@toon-format/toon`, never `daw/dawproject` or `widgets`, and it takes no dependency on `@audiorective/mcp`: its `McpTool` is a structurally identical type, and `packages/daw/tests/mcp-contract.test.ts` keeps it assignable to `@audiorective/mcp/page`'s. `rack/mcp` (`rackTools`) imports only `rack` and `core`, and takes no dependency on `@audiorective/mcp`, like `daw/mcp`: its `McpTool` is structurally identical and `packages/rack/tests/mcp-contract.test.ts` keeps it assignable to `@audiorective/mcp/page`'s. `mcp/page`, its `param-tools` file and the protocol file it shares with the server import nothing else (no `ws`, MCP SDK or `node:*`); `pnpm check:mcp-page` proves the built entry is browser-safe. The `daw` root re-exports the four entries and adds `openWorkspace`, `saveWorkspace` and `saveWorkspaceTo`; WAV encoding (`encodeWav`, `encodeWavBytes`) comes from `core` only.
- `plugin` imports `core` and `midi` only (with their `internal` entries, for kernels and the key rules). The modules of a plugin come from the definition, so `effects` and `synth` are not dependencies. Node code stays in `plugin/build`.
- `score` is a headless package beside `midi` and `analysis` that only computes: it imports no `@audiorective/*` package (its note type is structural, the same shape as a `MidiClip` note), and no instrument or mark name in it is in any one language: display names are English and keyed by id, and an app supplies its own words. `daw/score` imports `daw/project` files and `@audiorective/score` (never the runtime, the codec, `mcp` or another package) and is the only place that writes: the rules take plain data and return new marks and the notes to change, the entry applies them inside `project.edit` and registers the operations an agent calls. The dependency runs `daw` → `score`, never the other way, and the `daw` root does not re-export `daw/score`. App data an agent may write goes through `defineOperation`, not through `Project.extension` directly.
- `pnpm check:layers` enforces these edges over the import graph; run it after adding an import between packages or entries.

Pure entries stay separate from browser-runtime entries so Node and server code can import them: `core/peaks` (the core root also imports in plain Node, so `encodeWav`, `resamplePCM` and `PCMData` come from the root), `core/automation`, `effects/equalizer-bands`, `daw/project`, `daw/selection`, `daw/dawproject` and the `midi` root have no DOM or `AudioContext` dependency, while `midi/web`, `host/webclap`, `daw/runtime` and the widget entries are browser-only. `widgets/waveform` is a DOM view, not a pure entry.

When placing a feature, consult [Layers and dependency direction](docs/architecture.md#layers-and-dependency-direction). A feature usually spans layers: gestures and drawing in `widgets`, saved content in `daw/project`, sound in a capability module or `daw/runtime`.

## Core Conventions

### The `.value` Pattern

Matches native Web Audio API. Wraps alien-signals internally:

```typescript
synth.params.volume.value = 0.5; // set (calls signal internally)
synth.params.volume.linearRampToValueAtTime(1, time); // schedule — same as native AudioParam
```

### Signal Exposure via `$`

Raw alien-signals function exposed for advanced/framework use:

```typescript
synth.params.volume.value; // .value getter/setter (tracked by effects)
synth.params.volume.$(); // raw signal read (also tracked)
synth.params.volume.$(0.8); // raw signal write
```

### Build helpers — `param`, `schedulableParam`, `cell`

Subclasses pass a build callback to `super()` that returns the typed `params` (and optional `cells`) registry. The callback receives helpers that already know about the AudioContext and the processor's internal silencer:

```typescript
class Synth extends AudioProcessor<{
  bpm: Param<number>;
  volume: SchedulableParam;
  waveform: Param<OscType>;
}> {
  constructor(ctx: AudioContext) {
    const gain = new GainNode(ctx);
    const osc = new OscillatorNode(ctx);
    super(ctx, ({ param }) => ({
      params: {
        bpm: param({ default: 120 }), // JS scheduling (~16ms)
        volume: param({ default: 0.5, bind: gain.gain }), // native scheduling (sample-accurate)
        waveform: param<OscType>({
          // reactive sync to property
          default: "sine",
          bind: { get: () => osc.type, set: (v) => (osc.type = v) },
        }),
      },
    }));
  }
  // ...
}
```

Audio nodes are constructed as **locals** before `super()` so the callback can close over them. Anything you also need on `this` (e.g. `this.osc` for `playNote`) gets assigned after `super()` returns.

## `bind` Rules

| Shape          | When to use                     | Result                                       |
| -------------- | ------------------------------- | -------------------------------------------- |
| No `bind`      | Pure JS state (flags, arrays)   | `Param<T>`                                   |
| `AudioParam`   | Controls a Web Audio node param | `SchedulableParam` (native, sample-accurate) |
| `{ get, set }` | Sync to non-AudioParam property | `Param<T>` with reactive effect              |

The `schedulableParam` helper (without `bind`) creates a `SchedulableParam` backed by a phantom ConstantSourceNode — useful when you want scheduling without a real AudioParam (e.g., BPM).

### Subscribing

`Cell`, `ReadonlyCell`, `Param` and `SchedulableParam` expose `subscribe(listener, { immediate? })`, which returns an unsubscribe function and works directly with `useSyncExternalStore`. Framework bindings build on it rather than hand-rolling their own subscription.

## Scheduling Model

|           | `param({ bind: audioParam })` | `schedulableParam({})` (no bind)                  | `param({})` (no bind)  |
| --------- | ----------------------------- | ------------------------------------------------- | ---------------------- |
| Type      | `SchedulableParam`            | `SchedulableParam`                                | `Param<T>`             |
| Thread    | Audio                         | Audio (ConstantSourceNode)                        | Main                   |
| Precision | Sample-accurate               | Sample-accurate                                   | Immediate              |
| Use for   | Gain, frequency, filter       | BPM, intensity — anything needing scheduled ramps | Flags, arrays, strings |

**AudioParam sync strategy:** For native-backed params, scheduling methods delegate to the real AudioParam. A rAF poll reads `AudioParam.value` back into the signal so UI stays reactive during automations.

## Design Rules

1. **Web Audio API consistency** — `.value` pattern everywhere
2. **Signal exposure** — always expose `$` for raw signal access
3. **Method-based API** — `param()`, not decorators. Clear, type-safe, discoverable
4. **Automatic dependency tracking** — no manual dep arrays. Effects/computed auto-track
5. **`reactiveParam` for standalone use** — same `.value` API without AudioProcessor inheritance
6. **Graph helpers** — `defineGraph` wires an audio graph from a reactive edge list of direct node/processor references (no string keys), diffs it on every change, and compensates join-point latency automatically (PDC)
7. **Framework agnostic** — core works in Node.js, React, Vue, Svelte, vanilla
8. **No state duplication** — AudioProcessor owns all state. UI frameworks observe/mutate directly. No separate store.
9. **Unified SchedulableParam** — one type regardless of backing. `bind` with AudioParam is an internal optimization, not a type distinction.
10. **Observable state lives in `cells` or `params`** — for the capability packages as for core processors. A cell is the only store: no private field mirrored by `subscribe`. State whose change involves validation, playback or cancellation is registered as `readonlyCell(...)` over a private `Cell` and written only through the owner's methods; multi-field operations commit in one `batch`. Public readers are tracked, the owner's internal reads are `untracked`. Clock-derived values such as `position` stay plain getters. `getState()`/`subscribe()`, where a capability class has them, are thin wrappers over the cells. The tracking tests (`packages/{player,recorder,pads,sequencer,launcher,midi,daw}/tests/tracking*.test.ts`) enforce this: each tracked class is wrapped in `watch(...)`, and a completeness check fails when a public method or getter is neither exercised by a row nor excluded with a reason, so a new command or reader needs a row.
11. **Light edits propagate; interrupting rebuilds are explicit** — a running `Workspace` (`daw/runtime`) applies `Project` edits automatically (coalesced, serialized, errors in `cells.error`), adding and removing tracks included, while the song plays on. A rebuild that stops audio and reloads hosts never runs by itself: it is `sync()`, which the caller runs after a `sync()` that failed (`cells.needsSync`) or to load again a plug-in that was missing. See [Project edits](docs/daw-workspace.md#apply-project-edits-to-the-live-graph) for the waiting and error contract.

## Tests and CI

- **Live-clock tests assert contracts, not coincidences.** A browser test on a live `AudioContext` checks ordering, membership, "never in the past", lengths and placement in the audio clock's own terms. It never derives a bound from a `setTimeout`/sleep or from how fast the machine is: a shared CI runner can stall the main thread or the audio thread for tens of milliseconds. To let audio play, wait on the audio clock (`played(context, ms)` in the `daw` and `player` test helpers), not on page time. `pnpm check:live-waits` fails on a new page wait of 100 ms or more in such a file; where page time is right, say why in a `// page time: …` comment. A start-up allowance is stated as such (for example "the first window of a fresh segment", not "the first point"). When the timing itself is under test, prefer an `OfflineAudioContext` or an injected tick source.
- **A test that fails in CI and passes locally is a defect, not noise.** Read the CI log for the assertion and the numbers, fix the cause (in the test or the code), and leave the measured numbers in a comment. Do not add retries to hide it.
- **Changing a shared contract runs its consumers' tests.** Before pushing a change to a protocol frame, a public type or an event order, run the tests of every package that consumes it (or `pnpm -r test`), not only the package you changed.
- CI runs tests with `--no-bail`, so read every failure in a run, not only the first. For a pull request, CI selects changed workspaces, workspaces whose resolved dependencies changed in `pnpm-lock.yaml` and their dependents. Run `node scripts/ci-test-scope.mjs --base <rev> --dry-run` to preview the selection and its reasons. Verify the list against the expected consumers and use [explicit package filters](CONTRIBUTING.md#check-affected-consumers) to test any missing workspaces. Changes limited to check tooling or lint settings need no package tests. Changes to `.github/` or the root `package.json` and every push to main trigger all package tests. A red main after a green scoped PR is that PR's defect.

## AudioProcessor Base Class

All processors extend `AudioProcessor<P, C>` with explicit registry generics:

- Must implement `get output(): AudioNode | undefined`
- Constructor passes a build callback to `super()` that returns `{ params, cells? }`
- Exposes typed `processor.params` (frozen) and `processor.cells` (frozen) registries; `cells` entries are `Cell` or `ReadonlyCell`
- Instance methods `computed()` and `effect()` for derived values declared after `super()`
- `connect(destination, output?, input?)` / `disconnect(destination?)` mirror `AudioNode`; the edges join the context's latency graph, so PDC sees them
- `dispose()` cleans up effects, params, and ConstantSources; safe to call twice, and `[Symbol.dispose]()` calls it. Every class that owns resources names its teardown `dispose()`

## Package Dependencies

Runtime `dependencies` from each `package.json`:

- `core`: `alien-signals`, `immer`
- `clock`: `core`, `alien-signals`
- `effects`: `core`; optional peer `signalsmith-stretch` (stretch pitch engine only; dev: `devtools`)
- `devtools`: `core`
- `player`, `recorder`, `samples`, `pads`, `analysis`, `sequencer`, `launcher`: `core` each
- `midi`: `core`
- `score`: none (a `check:layers` rule: no `@audiorective/*` import at all)
- `synth`, `rack`: `core` each (dev: `midi`, `synth`, `mcp` for their tests and the tool-shape contract)
- `host`: `core`
- `widgets`: `core`, `player`, `midi`
- `daw`: `core`, `launcher`, `player`, `recorder`, `clock`, `effects`, `host`, `midi`, `analysis`, `rack`, `score`, `@xmldom/xmldom`, `fflate`
- `react`: `core`, `alien-signals`; peer-depends on `react`
- `threejs`: `core`; peer-depends on `three`
- `playcanvas`: `core`; peer-depends on `playcanvas`

## Skills

The skills are the product's front door for agents, so they're maintained like public API.

**Layout.** Each skill is `skills/<name>/SKILL.md` plus `references/`. Reference files are **symlinks into `docs/`** (and `CHANGELOG.md`), never copies — a doc change is a skill change with no second edit. To give a skill a new reference: write `docs/<topic>.md` with a `title` frontmatter, add it to the sidebar in `apps/web/astro.config.mjs`, then `ln -s ../../../docs/<topic>.md skills/<skill>/references/<topic>.md` and route to it from the skill's "What to read next" table.

**SKILL.md shape.** Frontmatter has `name`, `description`, `license`, `compatibility`. The body is task-oriented and loads whole when the skill triggers, so it has a budget: keep `SKILL.md` under 300 lines, and keep each section to what fits on one screen — a setup pointer, a runnable quick start, a capability-selection table (what to use for a job, and what not to), the routing tables, the rules that always apply, the cross-cutting errors plus an errors-by-area routing table, and a references list. Rules and details that belong to one capability package, widget or effect go in that reference, not in the always-on rules. Anything deeper (full API surface, long walkthroughs, rationale) belongs in a reference doc that is loaded only when a task needs it. The `description` is the only thing an agent sees before deciding to open the skill — state what it does and the concrete situations that should trigger it, including ones where the user never names audiorective.

`pnpm check:skill-shape` (part of `pnpm check`, so of CI) enforces the numbers: at most 300 lines per `SKILL.md`, a per-skill body byte budget counted with runs of spaces collapsed (the `BODY_BUDGETS` table in `scripts/check-skill-shape.mjs`, each with a reason; raising one is a deliberate edit), no body line over 400 characters once runs of spaces collapse (prettier's table padding does not count), and a `description` within the Agent Skills spec's 1024 characters (`DESCRIPTION_LIMITS` is empty; an exception would need a reason there).

**Evergreen.** Docs and skills describe current behaviour in the present tense. Release history — "added in", "now supports", "previously", version numbers — goes in `CHANGELOG.md`, which the skill reads only to diagnose version drift. When a public API changes: update the doc, add the changelog entry, and update or add the eval in `evals/` that exercises it, in the same PR.

**Errors are documentation, in two tiers.** Every thrown error has a row (message text an agent will actually see → cause → fix) in the "Common errors" table of the reference doc for its area (`docs/player.md`, `docs/recorder.md`, `docs/pads.md`, `docs/analysis.md`, `docs/sequencer.md`, `docs/samples.md`, `docs/launcher.md`, `docs/widgets.md`, `docs/midi.md`, `docs/automation.md`, the TimeStretch and PCM sections). `SKILL.md` holds only the errors that cut across areas or block getting started (engine, client boundary, autoplay, version drift, graph wiring), plus an "Errors by area" table that routes a message prefix to its reference. A new error therefore needs its row in the reference, and a routing entry in `SKILL.md` only if its message prefix is not already routed. `pnpm check:errors` enforces this: it collects every message thrown in `packages/*/src` (template parts match as wildcards, and the plugin host's messages expand to each widget that creates a host), fails with `file:line` for any message no error table covers, and takes a row that ends in `…` as covering every message that starts with its text. A message that users cannot act on goes in the script's `ALLOWLIST` with a one-line reason.

**Evals.** `evals/<skill>/trigger_eval.json` checks the description fires for the right requests and stays quiet for near-misses; `evals/<skill>/evals.json` checks output quality with verifiable expectations. Run them after editing a description or a rule (`evals/README.md`).

**Judging a change.** Agent correctness decides; tokens and cost are reported beside it. Measure isolated from personal Claude settings (the runners' default), with three runs per eval and deterministic checks before the LLM grader. Before implementing a reshaped API, list the decisions already made for that component and keep each one unless the maintainer revisits it.

## Examples and apps

See the [web publishing guide](apps/web/README.md) for routes, catalog entries, screenshots and build steps. Keep examples and apps on public package entries. Mirror a documentation example exercised by a demo with a test next to its package.

**Put anything that repeats in time on a `Clock`.** This includes a page ported from a mockup: replace its note timer or look-ahead loop during the port, with [its own steps on the clock](docs/clock.md#run-your-own-code-on-every-step). `pnpm check:layers` fails on the usual hand-written forms in an app: a look-ahead loop, a kept time of the next note, and a `setInterval` that runs a scheduler. It cannot see notes fired from a draw function, so look for those yourself.

**Prefer existing Audiorective APIs in official apps.** Before implementing audio behavior, check the relevant package guide and public exports. Use the public API for the part it covers and keep product decisions in the app. For example, Slab Sampler uses `RollingAudioBuffer` to retain recent audio and chooses bar boundaries itself. If an app implements overlapping behavior locally, explain in a nearby comment or the app README which requirement the public API cannot meet.

## Releasing

- All packages version together via `pnpm release` (`bumpp -r --all`).
- Publishing runs on a `v*` tag (`.github/workflows/publish.yml`). The tag must equal the
  `package.json` version. A prerelease version (one with `-`, such as `3.0.0-rc.0`) publishes
  under the npm `next` dist-tag and leaves `latest` unchanged; any other version publishes as `latest`.
- The install commands in `docs/`, the READMEs and the site name `@next` while 3.0 is a prerelease. Drop the tag
  in the release PR of the first stable 3.0, and check `docs/installation.md` against `npm view` at every release:
  agents that read "not on npm" there stop using the packages.
- Before every release, run `pnpm eval:release` and attach its summary to the release PR. It runs the set in `evals/release-set.json` (13 functional evals plus the whole trigger set, sonnet, 3 runs) and exits non-zero when a bar is missed: trigger 100% / 100%, functional expectations met at least 80% with no routing failures. It needs a Claude login, costs about US$7-8, and is not run in CI.
- When a release adds, changes, or removes a public API, add an entry to
  `CHANGELOG.md` under the new version. The skill ships this file (symlinked at
  `skills/audiorective/references/changelog.md`) so agents can detect when an
  installed package predates a documented API.
- `.claude-plugin/plugin.json` has its own `version`, and `bumpp` does not
  touch it. Bump it by hand whenever skill content changes (minor for new
  guidance, patch for corrections) so plugin installs see an update, and lift
  it to the package version at a release if it has fallen behind.
