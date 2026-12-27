# Glass Singer development

[Back to Glass Singer](./README.md)

## Playing and setup

On your first visit, start the duet from the guide or choose Explore first to enter silently. Press `?` to reopen it and `Esc` to close it.

- Pointer: press a singer. Height is the note, from hips to crown; left to right goes through ee, eh, ah, oh, oo. Drag an empty part of the stage to lean the camera.
- Keys: `A` `W` `S` `E` `D` … `L` sing, `1` to `5` choose the vowel, `Z` and `X` choose him or her. A second key while the first is held glides.
- MIDI: **Connect MIDI** listens to every input; the chosen singer sings.

## Layout

| File                  | Holds                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------- |
| `src/voice/singer.js` | The simulated voice. No imports: worklet, workers and Node run the same file.         |
| `src/voice/plan.js`   | Notes with syllables to timed gestures.                                               |
| `src/voice/lyrics/`   | Words to syllables: English, Mandarin and pinyin, kana. `index.js` routes by script.  |
| `public/data/`        | The CMU dictionary and the Mandarin readings, fetched when lyrics need them.          |
| `src/voice/face.js`   | What jaw, lips, tongue and the airway do during a plan, or while someone plays.       |
| `src/voice/module.ts` | The voice as an audiorective module; `renderPhrase` renders a phrase offline with it. |
| `src/audio.ts`        | Both singers, the clock, the hall; `singSong` and `mix`.                              |
| `src/songs.ts`        | The two duets.                                                                        |
| `src/performer.ts`    | The whole body of one singer at song time `t`.                                        |
| `src/air.ts`          | The breath as light.                                                                  |
| `src/theatre.ts`      | Curtain, floor, footlights, microphone, views.                                        |

The glass people are in [`apps/glass-kit`](../glass-kit/README.md), shared by the glass apps.

`window.glass` has `duration`, `at(songSeconds, view?)` (draws that instant), `status()`, `learn(id, bpm?)` and `mix()` (the finished duet as two channels).

## An agent as the singers

Open the page with `?mcp` and start the relay as [docs/mcp.md](../../docs/mcp.md) describes. `singers` tells ranges and sounds, `sing` takes a piece for him, her or both and checks all of it before a note sounds, `stop` ends it.

A part is either `{ lyrics, notes: [[midi, beats], ...] }` or a list of notes with IPA sounds. Lyrics are English, Mandarin (Han characters or toned pinyin) or Japanese kana, one syllable per sounding note; `~` or `-` alone holds a vowel on one more note and punctuation ends a phrase. A reading is chosen by writing it: pinyin in place of a character (`银háng`), `わ` for the particle は, an English word as it sounds.

The front ends read every line as CHIMERA does, with one addition: its Mandarin phrases are written in simplified characters, so `traditional.txt.gz` (one traditional character and its simplified form a line, from ICU's `uconv -x Traditional-Simplified`) lets 銀行, 音樂 and 看著 find them. `儿` joins the syllable before it (哪儿 is one note); `兒` keeps a note of its own.

## Build and test

```sh
pnpm --filter @audiorective/glass-singer typecheck
pnpm --filter @audiorective/glass-singer test --run
pnpm --filter @audiorective/glass-singer build
```

`tests/chrome/run.mjs` proves in real Chrome that the module sings live from `MidiToCv` and ahead of time from a plan; it needs the dev server.
