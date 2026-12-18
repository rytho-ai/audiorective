# Rhythm Game (Downbeat)

[Open Rhythm Game](https://audiorective-showroom.vercel.app/showroom/apps/rhythm-game/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

Play a 50-second practice song in the browser on a drum line (notes roll from the right onto a drum; F / J centre, D / K rim, big notes need both keys) or on a
five-lane highway (D F J K L, long notes are holds), each in two themes (Night drive, Paper cut). The song, both charts, the hit sounds, a latency
calibration and agent tools over MCP are `@audiorective/*`; the page is plain DOM and canvas. The UI is in English.

```
pnpm --filter @audiorective/rhythm-game dev     # http://127.0.0.1:5400
```

Build the packages the app imports once first: `pnpm --filter @audiorective/core --filter @audiorective/clock --filter @audiorective/midi --filter @audiorective/sequencer --filter @audiorective/mcp build`.
Audio starts on the first click or key press anywhere on the page, not only Start (a browser rule). `?mcp` (or `?mcp=<port>`) opens the agent bridge, see below.
`?shelldemo` shows the screens on a fake chart with no audio, for work on the shell ([SHELL.md](SHELL.md)).

## Playing

- **Start** starts a run: a 2 s count-in, then the song. **Esc** or Pause stops playback (music and chart stop where they are), Resume goes on; hiding the tab pauses too. **T** toggles the theme,
  the Layout button switches layout, also in the middle of a song.
- **Judging**: a press is compared with the note at the moment the key went down (`event.timeStamp`, not when the frame ran). Within 40 ms is Perfect (300), within 90 ms Good (100),
  a note not hit 140 ms after its time is a Miss. A big drum note scores double for a Perfect with both keys; one key alone is a Good. A hold must stay down to its tail (+100).
- **Calibrate** (calibration): the audio tab plays a click track and you tap Space eight times after four count-in clicks; the median offset is taken off every press from then on (saved
  in the browser). The visual tab does the same with a flash and only moves where notes are drawn. If the platform clock moved while you tapped, the card says why and offers only Retry;
  Apply anyway saves the result despite the warning.

### Judging rules

- **Matching.** A press goes to the earliest unjudged note of its lane (highway) or hit type (drum) whose 90 ms window holds the press. It used to go to the nearest note, which in the
  drum rim burst at 23.5 to 23.875 s (notes 125 ms apart) credited a press more than about 62 ms off to the neighbouring note. A note stays matchable until its own window ends, so the
  press meant for it always lands on it first. A press with nothing in reach is a stray and costs nothing; the wrong drum type, with the other type in reach, shows Use F / J (D / K) and costs nothing.
- **Layout switch mid-song.** Only the active layout's chart is judged. A note is judged only if the layout showing it was active before its window opened (note time minus 90 ms). So at
  a switch, every note whose window is already open and not yet settled, on either layout, is dropped: neither judged nor counted (it goes to `skipped`). A hold in progress ends
  with no hold bonus and no Miss (its head keeps its score), and a big drum note waiting for its second key is dropped with it. Notes whose window opens after the switch are judged
  on the new layout; score and combo carry over. The switch is noticed once a frame and on every key event, also when an agent made it (`set_view`).
- **Unstable calibration.** `engine.time.watch({ since })` says whether the platform's output timestamp stepped or slewed between the first counted tap and the last. An unstable run shows
  the library's reason on the card, offers Retry and the explicit Apply anyway, and never applies by itself.

## How it uses the library

- **The song** is one list of MIDI-style notes (`src/engine/song.ts`) in a `MidiClip` played by a `Clock` through the app's `Kit` (an `Instrument` that routes by channel and pitch to `Sampler`s of synthesized
  voices). `src/engine/chart.ts` derives both charts from that same list, so the chart cannot disagree with what plays. The clock's look-ahead is 0.3 s (up to 0.8 s), which covers a 200 ms main-thread stall.
- **The time the listener hears** is `engine.time` (the library's `TimeMap`): `heardAt(event.timeStamp)` maps a key press to the audio clock, `performanceAt` the other way, `atHeard` fires a callback when something is
  heard, and `watch({ since })` reports whether the platform timestamp held still. The frame loop draws at the heard time, so the picture matches the sound through a stall.
- **Pause** is `clock.pause()` / `clock.resume()`; the queued look-ahead is re-queued by the library, so no note is lost.
- **The first gesture** is `engine.autoStart(window, ...)`: a click, pointer, key or touch anywhere resumes a suspended context, and re-arms if it suspends again.
- **The calibration click track** is a `StepSequencer` on its own `Clock`; the tap counting (`src/engine/calibration.ts`) reads no clock itself, so the tests feed it taps and a stub for the stability window.

## Agents

With `?mcp` the page offers ten tools: describe the song and charts, read and set the calibration, switch layout and theme, press the transport buttons, run the automated player through a full song and read the judging
stats, read the timing, and run a calibration with synthetic taps. How to connect and every tool: [MCP.md](MCP.md). `scripts/mcp-client.mjs` is a small MCP client for trying them without an agent.
The automated player (`src/engine/autoplayer.ts`) sends real `KeyboardEvent`s at the heard time of each chart note; it is only built when `?mcp` is on.

## Tests

`pnpm --filter @audiorective/rhythm-game test` runs the browser tests (Chromium via Playwright, no autoplay flag):

- `music.test.ts`: the charts are the clip's own notes, and an offline render of the real song (`renderTimeline`, the app's `Kit`, `MidiClip` and clock options) puts every drum chart note within 1 ms of its chart time (the
  worst is 0.06 ms, three samples), the highway notes' note-ons exactly on theirs, and a one-second pause and resume loses no note, moves none, and plays each once.
- `judging.test.ts`: a deterministic event feed (a fake song clock and fake shell, `tests/harness.ts`): the 40 / 90 ms windows on both layouts at 39, 41, 89 and 91 ms either side, the Miss and grace, stray and wrong-key presses, score,
  big notes, holds, calibration offset recovery (a player 60 ms late is exact with `audioMs: 60`), the earliest-note matching on the real rim burst, and pause and resume in judging.
- `layout-switch.test.ts`: the switch rule above, case by case, and a player who presses whatever the active layout shows across five switches of the real song loses nothing (the switches at 16.42, 44.11 and 44.15 s each
  fell within about 140 ms of a note and cost a Miss under the old rule).
- `calibration.test.ts`: tap counting, count-in, median and spread, the stability window starting at the first counted tap, and an unstable verdict carried on the result.
- `shell.test.ts`: the calibration card (a stable result offers Apply; an unstable one shows the reason and offers Retry and Apply anyway only) and both layouts in both themes, each note on its strike target at its own time.
- `audio-unlock.test.ts`: a trusted click on the bare page resumes a context that Chromium starts suspended.

## Layout

- `src/shell/`: the DOM, canvas drawing and input of the screens. It makes no sound and imports no audiorective package; [SHELL.md](SHELL.md) is its contract.
- `src/engine/`: the game. `engine.ts` (the audio engine, clock, heard time, calibration, key events), `music.ts` and `song.ts` (the note list and its clock), `chart.ts`, `kit.ts` and `voices.ts` (sound), `hits.ts` (the
  player's hit sounds), `play.ts` (judging, score, results), `calibration.ts` (tap counting), `autoplayer.ts`.
- `src/main.ts` wires them; `src/agent/` is the MCP tools. `tests/`: the browser tests and their harness.
