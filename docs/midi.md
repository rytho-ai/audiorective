---
title: MIDI and Piano Roll
---

Use `@audiorective/midi` for MIDI notes that play in time with a clock, and `@audiorective/widgets/piano-roll` to show and edit them. The root entry (`MidiClip`, `parseMidi`, `writeMidi`, `midiGrid`, `visibleMidiNotes`, `compileMidiPlaybackEvents`) needs no DOM or Web Audio globals. `MidiRecorder`, `MidiKeyboard` and `MidiInputs` come from `@audiorective/midi/web` and need Web MIDI and a running `AudioContext`. Mounting a piano roll needs the DOM, but never creates a synth, AudioContext or device connection.

## Notes, instruments and clips

A note is `{ id, pitch, velocity, start, duration, channel }` plus the optional `detune` and `expression` (see [Notes beyond twelve tones](#notes-beyond-twelve-tones)): `pitch` is a **12-TET integer** MIDI number 0-127, `velocity` is **0..1**, `start` and `duration` are in **beats** (quarter notes, so they follow the transport's tempo) and `channel` is 0-15 (default 0). A beat is counted from the clip's start, so `start: 1` is beat 2 of bar 1.

Notes play into an **instrument**, anything with two methods. A core `Sampler` and a `WebClapHost` already are one; for your own synth write a two-method adapter:

```typescript
interface Instrument {
  noteOn(note: number, options?: { velocity?: number; when?: number; channel?: number }): unknown;
  noteOff(note: number, when?: number, since?: number): unknown;
}
```

`when` is absolute `AudioContext` seconds; `velocity` is 0..1. `since` is when the note-on a release answers started: an instrument that tracks its voices releases only voices that began at or before it, so a same-pitch note another clip started later keeps sounding; an adapter may ignore it. When a method returns an object with `cancel()` (a `Sampler` voice event, a `WebClapEvent`, a `MidiToCvNote`), the clip uses it to revoke a note that has not started.

`MidiClip` is the note model and the clock scheduler in one object. `clock.attach(clip)` plays it, with the clip's beat 0 at the transport's beat 0; there is no separate sequence, player or note scheduler to write.

The stop rule: when the transport stops, pauses or seeks, the clip detaches, or a `ClipLauncher` stops or replaces the clip, every note-on the clip already sent gets a note-off at `max(that time, the note's start time)` and its pending natural note-off is cancelled. A sounding note is cut at the launcher's quantized boundary, and a note that has not started never sounds (its note-on is cancelled when the instrument returns a cancellable event, as `WebClapHost` does, and then no note-off is sent; an instrument without one, such as `Sampler`, gets the note-off at the note's start time). A `clock.refresh()` never cuts a sounding note and never doubles it.

```typescript
import { Clock } from "@audiorective/clock";
import { MidiClip } from "@audiorective/midi";

const clip = new MidiClip(
  [
    { pitch: 60, velocity: 0.8, start: 0, duration: 1 },
    { pitch: 64, velocity: 0.8, start: 1, duration: 1 },
    { pitch: 67, velocity: 0.8, start: 2, duration: 2 },
  ],
  { instrument: sampler, loop: true, length: "1m" },
);
const clock = new Clock({ context });
clock.attach(clip);
clock.start();
// Edit while it plays:
clip.edit((notes) => {
  notes[0].pitch = 62;
});
// On teardown: clip.dispose();
```

Options: `transform` and `seed` (below), `instrument` (assignable later as `clip.instrument`; a change applies to notes scheduled afterwards), `pitchFilter` (`(pitch) => boolean`; a note whose pitch it rejects is not scheduled, no note-on and no note-off; assignable later as `clip.pitchFilter`, `null` plays every note, and a change applies to notes scheduled afterwards, so a clock `refresh()` applies it to the look-ahead), `loop` (repeat every `length` while attached to a clock directly; default false), `length` (where a loop wraps: beats, or a note value of the clock's meter such as `"2m"` for two bars or `"4n"` for one beat; default the end of the last note rounded up to a whole bar) and `signal` (aborting calls `dispose()`). Put the clip in a `ClipLauncher` with `{ scheduler: clip }`; there the launcher clip's `loop` and `length` decide repeats, and the clip's beat 0 is the launch.

The clip pairs every note-on with its note-off and trims a note at the loop seam. On `stop`, `pause`, `seek`, `detach` and `dispose` it sends a note-off for every note-on it already sent, at `max(now, that note's start time)`, so no note hangs. A tempo change re-times the notes not yet played. Notes are `ReadonlyCell` values, so a view re-renders on a change without a second store.

In a `ClipLauncher` the launcher clip's `loop` and `length` are the only source of repeats (`{ scheduler: clip, loop: true, length: "2m" }`); the clip's own `loop` and `length` apply only to `clock.attach(clip)`. The clip sends each note-off in the scheduling window that contains it, not together with its note-on, so a cut before that window sends only the cut and an instrument never receives a stray late note-off. A `Sampler` moves a pending release earlier when a `noteOff` names an earlier time, so a cut reaches it. A note the clock revokes before it starts gets its note-off at its own start time, which silences it.

`transform(note, random)` adjusts or drops each note just before it is scheduled, with the same shape as `StepSequencer`'s `transform`: move `beat` (tempo-locked) or `when` (milliseconds), change `velocity` or `durationBeats`, or return `null`. `note.loop` is the pass. `random(key?)` is in [0, 1) and fixed by `seed` (default 0), the note's id and `key`, so every loop pass and every re-queue draws the same numbers (mix `note.loop` into the key to vary by pass). A moved note never outlives its loop pass; `pitch` and `channel` are read-only.

```typescript
const clip = new MidiClip(notes, {
  instrument: sampler,
  seed: 7,
  transform: (note, random) => ({ ...note, when: note.when + (random() - 0.5) * 0.02, velocity: 0.7 + random("v") * 0.3 }), // +-10 ms, humanized velocity
});
```

| Member                       | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new MidiClip(notes?, opts)` | Validates, copies and sorts `NoteInit[]` (`id` and `channel` optional; ids are generated).                                                                                                                                                                                                                                                                                                                                                                 |
| `clip.notes`                 | Tracked `ReadonlyCell<readonly MidiNote[]>`, sorted by start then pitch, frozen. Read it in an `effect`, a `computed` or `useValue`.                                                                                                                                                                                                                                                                                                                       |
| `clip.revision`              | Tracked `ReadonlyCell<number>`; increments once per commit.                                                                                                                                                                                                                                                                                                                                                                                                |
| `clip.setNotes(notes)`       | Replaces every note in one commit.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `clip.edit(draft => ...)`    | Mutates a draft array (change fields, `push`, `splice`) and commits once; a pushed or unshifted note needs only `pitch`, `velocity`, `start` and `duration` (`id` is generated, `channel` is 0), and existing notes keep their ids: one `revision`, one notification. A looping clip plays the edit from the next loop pass (the pass playing keeps its notes); a clip that does not loop is heard from the next window. A sounding note plays out.        |
| `clip.messages`              | Tracked `ReadonlyCell<readonly ClipMessage[]>`: the controller, pitch-bend, program-change and pressure messages sent with the notes, sorted by beat. Also the `messages` option.                                                                                                                                                                                                                                                                          |
| `clip.setMessages(messages)` | Replaces them in one write. Each is `{ beat, data }`: `beat` counts from the start of a pass (the launch, or a loop's wrap; a message at the loop length plays at the wrap) and `data` is a channel message with status 0xA0, 0xB0, 0xC0, 0xD0 or 0xE0. They go to `instrument.scheduleMidi(data, when)`; an instrument without it ignores them and the notes play as before. A looping clip repeats them every pass, and `transform` does not touch them. |
| `clip.setWriteGuard(guard)`  | An owner's veto on note writes: `guard` runs before every `edit` (before its recipe) and `setNotes`, and a throw leaves the notes unchanged. Returns the guard it replaced; `null` removes it. A host that wraps clips (the DAW `Project` during a read-only operation) installs one; plain use needs none.                                                                                                                                                |
| `clip.instrument`            | Writable. `null` plays nothing.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `clip.dispose()`             | Releases sent notes, detaches from every transport; safe to call twice; also `[Symbol.dispose]`. Writes after dispose throw.                                                                                                                                                                                                                                                                                                                               |

At one time a clip sends note-offs, then program changes, then controllers, bend and pressure, then note-ons, so a note sounds with the program and controllers of its beat. The clip owns the controllers it moved: when it stops, is replaced, or its transport stops or pauses, each performance controller it moved goes back to rest at that time, unless it already rests or a later clip on the same instrument has taken that controller over. **Only a curated list rests**: modulation (CC1), breath (CC2) and foot (CC4) at 0, volume (CC7) at 100, balance (CC8) and pan (CC10) at 64, expression (CC11) at 127, the pedals CC64 to CC69 at 0, the sound controllers CC71 to CC74 at 64, pitch bend at 8192 (centre), and channel and poly pressure at 0 (`controllerRestValue` returns the value, `controllerRestOf` the message that puts a controller back). Everything else is never reset: bank select (CC0, CC32), data entry (CC6, CC38), data increment and decrement (CC96, CC97), NRPN and RPN selectors (CC98 to CC101), program changes and every other controller keep the value they were last given, so a stop does not turn a file's pitch-bend range of 12 semitones into 0. **A window that begins a run mid-content chases the position**: the first window of a clip, and the first after a seek, sends the latest message of each controller, bend, pressure and program before it (a looping clip counts the previous pass too; a bank select comes before its program change), then puts back the performance controllers the clip moved that nothing at the position sets. A controller the instrument already holds at that value is not sent again, so a pedal held on both sides of a seek is not lifted; the selector and data controllers are chased by their own last value only (an RPN data entry chases the last RPN selector the file sent, not the earlier ones). A message still ahead at the stop or seek is withdrawn. An instrument whose `scheduleMidi` throws loses that one message: the clip keeps scheduling the notes and messages after it and reports the first error once with `console.error("MidiClip message failed:", error)`. A custom instrument adds `scheduleMidi(data: Uint8Array, when: number)`, returning `{ cancel(time?) }` when it can withdraw the message.

```ts
import { MidiClip, type Instrument } from "@audiorective/midi";
import { WebClapHost } from "@audiorective/host/webclap";

const sink: Instrument = await WebClapHost.load(context, { url: "/plugins/synth.wclap/" });
const clip = new MidiClip([{ pitch: 60, velocity: 0.8, start: 0, duration: 0.5 }], {
  instrument: sink, // a sink with scheduleMidi, such as a Sampler adapter or a WebCLAP host
  messages: [
    { beat: 0, data: Uint8Array.of(0xb0, 64, 127) }, // sustain down
    { beat: 3, data: Uint8Array.of(0xb0, 64, 0) }, // sustain up
  ],
});
```

Assigning `.value` on `clip.notes` is a type error; change notes only through `setNotes` and `edit`. A custom scheduler imports its `BeatTiming` and `CancellableEvent` types from `@audiorective/clock`.

## Notes beyond twelve tones

The note model is twelve-tone equal temperament: `pitch` is always an integer MIDI number, so a note sits on one of the 128 semitones. Anything between them is `pitch` plus cents:

- `detune` (cents, finite, -1200 to 1200, default 0) is added to `pitch` for the whole note.
- `expression` is `{ pitch?: Point[]; gain?: Point[] }` with `Point = { time, value }`. `time` counts from the note's start in the clip's unit (beats; seconds in a seconds clip), from 0 up to the note's `duration`; points are sorted with unique times, and the curve is linear between them, holding its first value before the first point and its last after the last. `pitch` values are cents (-4800 to 4800) on top of `detune`; `gain` values are a linear multiplier of the note's level (0 or more, 1 leaves it alone).
- Both are optional and absent on a plain note; a `detune` of 0 or an empty curve is dropped, so a plain note reads exactly as before. Notes are frozen and JSON-safe. They are kept through `clip.edit`, `setNotes`, copies, undo and redo, the project's edit operations and MCP note rows, and a `.dawproject` file. A note shortened with `edit` must fit its points: `sliceExpression(expression, offset, length)` returns the curves of the part of a note that starts `offset` into it and lasts `length`, dropping points outside and inserting the curve value at the new start (a piano-roll resize and `editNotes` with a new `duration` do this for you; a clip window that cuts a note at playback does too).

```typescript
clip.edit((notes) => {
  // 442.11 cents above C4 (see the tuning recipe below for how to get it)
  notes.push({ pitch: 64, detune: 42.11, velocity: 0.8, start: 0, duration: 2 });
  // a glide of +50 cents over the first beat, fading out over two beats
  notes.push({
    pitch: 67,
    velocity: 0.8,
    start: 2,
    duration: 2,
    expression: {
      pitch: [
        { time: 0, value: 0 },
        { time: 1, value: 50 },
      ],
      gain: [
        { time: 0, value: 1 },
        { time: 2, value: 0 },
      ],
    },
  });
});
```

### Tune notes outside twelve-tone equal temperament

A scale is app code: turn a scale step into its cents above MIDI 0, then split that into the nearest semitone (`pitch`) and the rest (`detune`, -50 to 50). This is all a 19-EDO or a just-intonation scale needs:

```typescript
/** The nearest semitone and the remaining cents of a pitch given in cents above MIDI 0. */
function centsToNote(cents: number): { pitch: number; detune: number } {
  // Round to a hundredth of a cent so a step on a semitone has a detune of exactly 0, not 1e-12.
  const pitch = Math.round(cents / 100);
  const detune = Math.round((cents - pitch * 100) * 100) / 100;
  if (!Number.isFinite(cents) || pitch < 0 || pitch > 127) throw new RangeError(`Step is outside the MIDI range 0-127: ${cents} cents.`);
  return { pitch, detune: detune === 0 ? 0 : detune };
}

/** Step `step` of an equal division of the octave into `steps`, with `base.step` at MIDI `base.pitch`. */
function edoNote(steps: number, step: number, base = { step: 0, pitch: 60 }) {
  return centsToNote(base.pitch * 100 + ((step - base.step) * 1200) / steps);
}

/** Degree `step` of a just-intonation scale: `ratios` are the degrees of one octave from the unison, step 0 sits at `basePitch`, step `ratios.length` is the octave above. */
function justNote(ratios: readonly number[], step: number, basePitch = 60) {
  const octave = Math.floor(step / ratios.length);
  const degree = step - octave * ratios.length;
  return centsToNote(basePitch * 100 + octave * 1200 + 1200 * Math.log2(ratios[degree]!));
}

const { pitch, detune } = edoNote(19, 7); // { pitch: 64, detune: 42.11 }
const major = [1, 9 / 8, 5 / 4, 4 / 3, 3 / 2, 5 / 3, 15 / 8];
const third = justNote(major, 2); // { pitch: 64, detune: -13.69 }: a pure 5/4 above C4
clip.edit((notes) => {
  notes.push({ pitch, detune, velocity: 0.8, start: 0, duration: 1 });
  notes.push({ ...third, velocity: 0.8, start: 1, duration: 1 });
});
```

**How an instrument hears it.** `MidiClip` passes `detune` and `expression` to `instrument.noteOn(note, { detune, expression })`, with the curves converted to **seconds from `when`** (the clip's tempo at the note). An instrument that applies them itself says so with `appliesExpression: true`: the core `Sampler` does (a buffer or note-name sound follows `detune` and the pitch curve through the source's `detune` and the `gain` curve through a gain stage, sample-accurately; a sound factory reads `hit.detune` and `hit.expression`, see [core](./core-playback.md#sound)). An instrument without it that has `scheduleMidi` (a `WebClapHost`, a MIDI device) gets **MPE-style messages** instead:

- Each sounding note with `detune` or `expression` takes its own channel from the pool 2-16 (the free channel released longest ago; when all fifteen sound, the one whose note began first). Notes with neither stay on their own channel (channel 1 by default) and send exactly what they always did, so a song without them produces the same messages.
- Before a channel's first use the clip sets its pitch-bend range by RPN 0 to **48 semitones** either side of centre (CC101 0, CC100 0, CC6 48, CC38 0, then the RPN is deselected), and before each note-on it sends the bend for `detune` plus the curve's first value, so 1 cent is 1.7 steps of the 14-bit bend. A bend range other than 48 on the device is not supported; the device must honour RPN 0.
- A `pitch` curve is sent as a bend every 10 ms along it, to its last point; `detune` alone is one bend. Bend values clamp to the range (4800 cents).
- The `gain` curve is not sent to a MIDI device (no channel pressure or CC74 is used); only a sampler or sound factory plays it. A note-off goes to the note's own channel. `MidiClip` and the Arrangement send this themselves. An instrument of your own that wants the curves takes `appliesExpression: true` and reads them from `noteOn`.

### Send expressive notes to an external device, and check a note first

Two root functions cover what an app does outside a clip. `mpeEvents(events, timing)` turns one track's messages on a beat axis into the MPE form above, with the same channel pool and the same RPN setup, so a note with `detune` or `expression` can go to a MIDI output or a plug-in without a `MidiClip`. `events` are `{ beat, data, noteId?, expressive? }` (a note-on carries `expressive: { detune, expression }`, curves in seconds from the note; a note-off carries the same `noteId`), and `timing` maps beats to seconds and back (`{ beatToSeconds, secondsToBeat }`, as a tempo map has). The result is sorted by beat; the messages that set a channel's bend range carry `mpeSetup: true`, so a player that starts mid-song can send them again for a channel already in use. When no event is expressive the same array comes back.

`validateNote(note)` returns why a note cannot be added (the message `MidiClip` would throw, without a prefix) or `undefined`, and never throws.

```typescript
import { mpeEvents, validateNote } from "@audiorective/midi";

const access = await navigator.requestMIDIAccess();
const port = access.outputs.values().next().value;
if (!port) throw new Error("Connect a MIDI output first.");
const note = { pitch: 60, velocity: 1, start: 0, duration: 1, detune: 50 };
if (validateNote(note) === undefined) {
  const secondsPerBeat = 0.5; // 120 bpm
  const timing = { beatToSeconds: (beat: number) => beat * secondsPerBeat, secondsToBeat: (seconds: number) => seconds / secondsPerBeat };
  const messages = mpeEvents(
    [
      { beat: 0, data: Uint8Array.of(0x90, 60, 100), noteId: "a", expressive: { detune: note.detune } },
      { beat: 1, data: Uint8Array.of(0x80, 60, 0), noteId: "a" },
    ],
    timing,
  );
  for (const message of messages) port.send(message.data, performance.now() + message.beat * secondsPerBeat * 1000);
}
```

Standard MIDI files carry neither: `writeMidi` and the project's MIDI export write the semitone `pitch` only.

## Record a take

`MidiRecorder` mirrors `AudioRecorder`: it borrows one Web MIDI input and the app's `AudioContext`, is a clock scheduler (`clock.attach(recorder)`) and resolves one take per `record()`. The app obtains permission, chooses the device and resumes the context; the recorder adds its own `midimessage` listener and does not make sound.

```typescript
import { MidiRecorder } from "@audiorective/midi/web";
import { MidiClip } from "@audiorective/midi";

const access = await navigator.requestMIDIAccess();
const input = access.inputs.values().next().value;
if (!input) throw new Error("Connect a MIDI input first.");
await context.resume();
const recorder = new MidiRecorder(context, input); // input: a MIDIInput or a MidiKeyboard
clock.attach(recorder); // optional: lets quantize and note-value lengths follow the clock
const take = await recorder.record({ quantize: "1m", length: "4m" }); // starts on the next bar, ends after four bars
const clip = new MidiClip(take.notes, { instrument: sampler, loop: true, length: take.duration });
clock.attach(clip);
// Stop early from a button: recorder.stop() resolves the pending record() with what was captured. recorder.cancel() discards it.
```

`record({ when?, quantize?, length?, signal? })` resolves with a `MidiTake` after the take ends, at `length` or at `stop()`:

- `when`: absolute AudioContext seconds to start at (a past time starts now); default now. Not together with `quantize`.
- `quantize`: `"none"` (default, start at once) or the next boundary of the attached, playing clock: `"1m"` the next bar line of its meter, `"2m"` two bars, `"4n"` a beat, `"8n"` half a beat. A call exactly on a boundary starts there, not on the next one; otherwise the first boundary at least 50 ms ahead. It rejects with `InvalidStateError` when the recorder is not attached to a Clock or the clock is not playing.
- `length`: seconds, or a note value measured at the clock's tempo from the start (`"4m"` four bars). A note value needs the attached, playing clock. Default: until `stop()`.
- `signal`: aborting discards the take and rejects with `AbortError`, like `cancel()`.

**Closing a take after the clock stopped.** Stopping, pausing or seeking the transport does not end a running take; `stop()` does, in any order. A take that is running or armed when the transport moves keeps the beat mapping the clock had until then (and the tempo it ended on after that), so a `stop()` that arrives after `clock.stop()` or `workspace.stop()` still returns the notes at the beats they were played, `duration` of the real length and `startBeat` of the start. A stopped clock maps every time to one beat, so a recorder that read the clock afterwards would put every note at the same place. The same holds for an `AudioRecorder` take (its length is frames, and `workspace.takeAnchor()` keeps the start). Place the take with the anchor captured before `record()`.

`stop({ when? })` ends the active take at `when` (default now) and resolves it, the same take `record()` resolves. `cancel()` discards it and rejects `record()` with `AbortError`. `cells.state` is `"idle" | "armed" | "recording" | "disposed"`; `cells.startsAt` is the AudioContext time an armed take starts at (else null); `cells.startedAt` is when the recording began (else null). A recorder makes repeated takes; `dispose()` cancels an active take and removes its listener.

A `MidiTake` holds:

| Field                  | Contract                                                                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `notes`                | `MidiNote[]` in beats from the take's start (at the clock's tempo; 120 BPM when no clock is attached), velocity 0..1, ready for `new MidiClip(take.notes)`. A note held at the end is closed there; events outside the window are ignored. |
| `duration`             | Take length in beats.                                                                                                                                                                                                                      |
| `startBeat`            | The clock beat at `startTime` when the recorder was attached to a playing clock, else `null`.                                                                                                                                              |
| `startTime`, `endTime` | AudioContext seconds of the take's start and end.                                                                                                                                                                                          |
| `events`               | `{ beat, data }[]`: every other accepted message (controllers, pitch bend, program change) with the MIDI bytes, in delivery order.                                                                                                         |

Same-channel, same-pitch overlapping note-ons pair with note-offs first in, first out; a note-on with velocity 0 is an off; an unmatched note-off yields no note. Sustain pedal messages stay in `events` and do not lengthen notes. Web MIDI `Event.timeStamp` uses the performance clock; the recorder maps it to the AudioContext's output timeline with `getOutputTimestamp()` (falling back to a sampled `performance.now()`/`currentTime` pair). The mapping is an estimate, not sample-accurate input timing or a device-latency correction; calibrate any monitor offset when placing the take.

### Keep controllers when playing an edited take

`clip.notes` carries notes only. To replay recorded controllers (sustain, pitch bend) together with edited notes, compile the current notes with the take's `events`:

```typescript prelude=take:MidiTake
import { compileMidiPlaybackEvents } from "@audiorective/midi";

const events = compileMidiPlaybackEvents(
  { events: take.events.map((e) => ({ beat: e.beat, data: e.data })) },
  { notes: clip.notes.value, duration: take.duration },
);
// events: { beat, data, noteId? }[] sorted by beat; send each data to a MIDI output, or schedule it with a clock window.
```

The result regenerates note-on/off bytes from the current notes (velocity 0..1 becomes a 1-127 byte; zero-length and velocity-zero notes emit none) and keeps the source's non-note messages. At equal beats, surviving source events keep their delivery order and new note endpoints follow them. `take.events` holds only the non-note messages, so the order of a note release and a control message recorded at the same instant is not retained: the control message comes first. A source event that is a note-on must carry a `noteId`, or it is rejected because its original order cannot be reconstructed. Recompile after an edit and do not replay the raw events beside the result. The function is pure: the app maps beats to its transport and sends the messages. Playing notes through `MidiClip` needs no compile step; use this only when controllers must follow edited notes.

## Play a keyboard live

`MidiKeyboard` plays every Web MIDI input into an instrument at the current audio time (no look-ahead, lowest latency). Open it from a click: browsers prompt for MIDI permission.

```typescript
import { MidiKeyboard } from "@audiorective/midi/web";

button.onclick = async () => {
  const keyboard = await MidiKeyboard.open(context, { instrument: sampler });
  effect(() => console.log([...keyboard.held.value])); // notes sounding now, lowest first
  // On teardown: keyboard.dispose();
};
```

`MidiKeyboard.open(context, { instrument, sustain?, access?, signal? })` resolves listening to every input (`access` is a `MIDIAccess` you already hold, or `null` for on-screen keys only with no permission prompt). It decodes note-on (velocity / 127 becomes 0..1), note-off and note-on with velocity 0 on any channel, ignoring other messages except the sustain pedal (CC 64). With `sustain` true (default) a key released while the pedal is down keeps sounding until the pedal comes up; pass `false` to send every note-off at once. Inputs plugged in later join; unplugging an input releases the notes it held; `dispose()` (also `[Symbol.dispose]`, or abort the `signal`) releases every note and removes the listeners. `keyboard.inputs` lists the connected `MIDIInput`s, `keyboard.held` the sounding notes and `keyboard.sustain` whether a pedal is down; all are tracked cells. `open` rejects with the `DOMException` from `navigator.requestMIDIAccess` (`NotAllowedError` when the user denies access). On-screen keys use the same path as hardware: `keyboard.press(note, { velocity?, when?, channel? })`, `keyboard.release(note, when?)` and `keyboard.setSustain(down, when?)` reach the instrument at `when` (default now) and update `held`, `sustain` and the sustain deferral. Striking a key the pedal alone is holding sends that note's note-off at the new `when` just before the new note-on, so the keyboard keeps one voice per pitch and pedal-up releases only the new note (a `Sampler` used directly still layers voices). A `MidiKeyboard` is a `MidiSource`, so `new MidiRecorder(context, keyboard)` records every input and the on-screen keys together; a `MIDIInput` is also a `MidiSource`.

## Turn notes into control signals

`MidiToCv` (from `@audiorective/midi/web`) is a [module](./modules.md) that plays notes as signals and is an `Instrument`: a `MidiKeyboard`, a `MidiClip` or a DAW track plays into it like into a `Sampler`, and its jacks feed a patch of other modules. It sits beside `MidiKeyboard`, which decodes devices, and `MidiInputs`, which reads raw bytes.

```typescript
import { createEngine } from "@audiorective/core";
import { MidiKeyboard, MidiToCv } from "@audiorective/midi/web";

declare const context: AudioContext;
await MidiToCv.load(context);
const { core } = createEngine(() => ({}), { context });
const keys = new MidiToCv(context, { id: "keys", voices: 8 });
core.register(keys);

button.onclick = async () => {
  const keyboard = await MidiKeyboard.open(context, { instrument: keys });
  // pitch bend and controllers do not reach an instrument from MidiKeyboard: route its re-emitted messages
  keyboard.addEventListener("midimessage", (event) => keys.scheduleMidi((event as MessageEvent<Uint8Array>).data, context.currentTime));
};
```

| Jack         | Carries               | Signal                                                                                   |
| ------------ | --------------------- | ---------------------------------------------------------------------------------------- |
| `pitch`      | one channel per voice | 1 per octave, 0 at C4 (MIDI note 60)                                                     |
| `gate`       | one channel per voice | 1 while the voice's note is held, else 0                                                 |
| `velocity`   | one channel per voice | the velocity of the voice's latest note, 0 to 1; stays where it was after the gate falls |
| `trig`       | one channel per voice | 1 for 5 ms at every new note, also a legato one                                          |
| `bend`       | mono                  | the wheel position times the `bend` param (semitones, default 2), in octaves             |
| `mod`        | mono                  | the mod wheel (controller 1), 0 to 1                                                     |
| `ccA`, `ccB` | mono                  | the controllers numbered by the `ccA` and `ccB` params (default 74 and 71), 0 to 1       |

The gate is 0 or 1, the plainest signal a trigger reader can threshold; a rack with another convention passes `scale: { pitch, gate, velocity, trig, bend, mod, cc }`, the sample value of one unit on each output (a ±5 V rack at 0.2 per volt passes `pitch: 0.2` and `gate: 2` for a 10 V gate).

**In a rack.** `MidiToCv` goes into a [rack](./rack.md) catalog as it is: `createCatalog([Vco, catalogEntry(MidiToCv, { scale: { pitch: 0.2, gate: 10 } })])` gives every `midi-to-cv` module of every patch that scale ([construction options](./modules.md#construction-options-in-a-catalog)), and the rack's `voices` option is the instance's voice count. The **`voices` param** (1 to 16, default 16) is how many of the instance's voices are live: a patch states it (`params: { voices: 1 }`), `rack.setParam("keys.voices", 4)` or a knob changes it while notes sound, and a value above the instance's voices means all of them. It sets `activeVoices`, which lowering releases the voices above it.

**Allocation follows `when`, not the order of the calls.** `noteOn(note, { when })` and `noteOff(note, when, since)` may be called any time ahead (a note and its note-off together, a whole chord, a bar), and a note is placed against the voices as they are at its `when`, given the notes and note-offs scheduled so far:

1. a voice that is **playing the same note** at `when` takes it again (struck again: its gate drops for about 4 ms, so an envelope sees a new edge);
2. otherwise the **lowest voice whose gate is low at `when`** takes it, **even in its release tail**: a voice whose note-off is at or before `when` is free, one whose note-off is later is held. A voice that already has a note scheduled after `when` is used only when no other voice is free;
3. when every voice is held at `when`, the voice of the **oldest note-on** (call order) is stolen, with the same 4 ms gate drop.

So three notes scheduled for one instant land on three voices, and overlapping notes never cut each other while a voice is free. A note-off is applied to the note it answers: `noteOff(note, when, since)` ends a voice whose note-on began at or before `since` and at or before `when`, as an `Instrument` must, and a note-off for a note that is no longer sounding there (it was stolen) does nothing. `module.activeVoices` limits allocation to the first voices (a Voices knob). With one active voice the notes stack, last note priority, by event time: releasing the top note returns to the note below it with the gate held, and the `glide` param (seconds) slides the pitch. `voiceNotes` and the sustain pedal (controller 64) follow the order of the calls, not `when`.

**Retract a scheduled note.** `noteOn` returns a `MidiToCvNote`: a `CancellableEvent` (`cancel(time?)`, `onEnded(listener)`) with the `voice` the note went to (0-based; the number the call used to return). `note.cancel()` before the note starts removes it with its pending note-off, as if it was never scheduled: its gate, trig, pitch and velocity events are taken back, the voice it would have used is free for the notes around it, and a note it would have stolen keeps sounding. `cancel(time)` retracts only a note that starts at or after `time`; a note that has already started (its `when` is now or past) is not touched, so cancelling late does nothing harmful, and `noteOff` ends it. `onEnded` listeners are called when the note is retracted. A look-ahead scheduler schedules a bar, then applies a late edit by cancelling the notes it has already sent and scheduling the new ones.

`scheduleMidi(data, when)` takes raw messages: note on and off, pitch bend, controllers 1, the two chosen ones, sustain (64: released notes wait for the pedal), all sound off (120) and all notes off (123). `MidiKeyboard` holds sustained notes itself and never sends controller 64 on. `voiceNotes` is a tracked cell of the note each voice plays (-1 when free), for voice lights.

## Read a controller (CC and pads)

`MidiInputs` is the input half of `MidiKeyboard` with no instrument: it follows every Web MIDI input and re-emits each message, whatever its kind (CC, pad notes, pitch bend, clock), as a `midimessage` event that also says which input sent it. Nothing sounds and nothing is decoded; you read the bytes. Open it from a click, as with `MidiKeyboard`.

```typescript
import { effect } from "@audiorective/core";
import { MidiInputs, type MidiInputMessageEvent } from "@audiorective/midi/web";

const midi = await MidiInputs.open();
effect(() => console.log(midi.inputs.value.map((input) => input.name))); // connected controllers, updated on hot-plug

midi.addEventListener("midimessage", (event: MidiInputMessageEvent) => {
  const [status = 0, data1 = 0, data2 = 0] = event.data;
  const channel = status & 0x0f;
  const device = event.input?.name ?? "unknown"; // the MIDIInput that sent it
  switch (status & 0xf0) {
    case 0xb0: // control change: knob or fader `data1` moved to `data2` (0-127)
      console.log(`${device} ch${channel + 1} CC${data1} = ${data2 / 127}`);
      break;
    case 0x90: // note on; a pad hit is a note on with velocity `data2`, and velocity 0 is a note off
      if (data2 > 0) console.log(`${device} pad ${data1} hit at velocity ${data2 / 127}`);
      break;
  }
});

// On teardown: midi.dispose();
```

`MidiInputs.open({ access?, signal? })` takes a `MIDIAccess` you already hold (`null` listens to nothing and asks nothing) or requests one, and rejects with the `DOMException` of `navigator.requestMIDIAccess`. `midi.inputs` is a tracked cell of the connected `MIDIInput`s; an input plugged in later joins, and an unplugged one is dropped. `event.data` is the raw message exactly as the device sent it, so it can be one byte long (realtime messages such as clock), and `event.timeStamp` is the Web MIDI timestamp (`performance.now()` based). `dispose()` (also `[Symbol.dispose]`, or abort the `signal`) removes every listener. A `MidiInputs` is a `MidiSource`, so `new MidiRecorder(context, midi)` records every controller at once. A `MidiKeyboard` re-emits the same events and carries the same `input` (`null` for its on-screen keys).

Pairing the two halves of a 14-bit CC, relative jog wheels, soft takeover, MIDI learn and LED output are not part of it; they are app code on top of these events. The recipes below are that code, taken from a working two-deck DJ app. Each is a plain function over the bytes, so a mapping table (control id to channel and number) can drive any of them.

### DJ controller recipes

#### 14-bit faders (MSB and LSB pairs)

A 14-bit control sends two CCs on one channel: the coarse half (MSB) on CC `n` below 32 and the fine half (LSB) on CC `n + 32`. Keep the last value of each half per channel and number, and combine on every message. The LSB usually follows the MSB, so combining on the MSB too keeps a fast sweep smooth; a controller that sends only the MSB still works, at 7-bit resolution.

```typescript
const halves = new Map<string, { msb: number; lsb: number }>();

/** Feed every CC; returns 0..1 when `cc` is the MSB or LSB of a 14-bit control, `null` otherwise. */
function cc14(channel: number, cc: number, value: number): number | null {
  const msbCc = cc < 32 ? cc : cc < 64 ? cc - 32 : -1;
  if (msbCc < 0) return null;
  const key = `${channel}:${msbCc}`;
  const pair = halves.get(key) ?? { msb: 0, lsb: 0 };
  if (cc < 32) pair.msb = value;
  else pair.lsb = value;
  halves.set(key, pair);
  return ((pair.msb << 7) | pair.lsb) / 16383;
}

cc14(0, 0x00, 64); // 0.5039 (MSB only)
cc14(0, 0x20, 127); // 0.5116 (the LSB of the same control)
```

Decide per control which CC numbers are pairs (a mapping table), since CC 1 to 31 can also be plain 7-bit knobs and CC 32 to 63 plain knobs on a device that does not pair.

#### Relative jog and encoder values

A jog wheel or endless encoder sends a small step per notch instead of a position. Three encodings exist, and they differ in what a backward step looks like; read the controller's raw bytes in a monitor (turn the wheel back by one notch) before choosing:

| Encoding                   | Forward step n | Backward step n | One notch back | Idle |
| -------------------------- | -------------- | --------------- | -------------- | ---- |
| Two's complement           | `n` (1..63)    | `128 - n`       | 127            | 0    |
| 64-centred (offset)        | `64 + n`       | `64 - n`        | 63             | 64   |
| Sign-magnitude (bit 6 set) | `n` (1..63)    | `64 + n`        | 65             | 0    |

```typescript
type JogEncoding = "twos" | "centred" | "signMagnitude";

/** Signed notch count of one relative CC value: positive forward, negative backward, 0 for no movement. */
function jogSteps(value: number, encoding: JogEncoding): number {
  switch (encoding) {
    case "twos":
      return value < 64 ? value : value - 128;
    case "centred":
      return value - 64;
    case "signMagnitude":
      return value < 64 ? value : -(value - 64);
  }
}

jogSteps(127, "twos"); // -1
jogSteps(63, "centred"); // -1
jogSteps(65, "signMagnitude"); // -1
```

Scale the notch count to whatever the jog moves (a seek of a few milliseconds per notch when paused, a momentary rate bend while playing), and let the user pick the encoding when a controller is not in your preset list: one wrong choice makes the wheel run away backward.

#### Soft takeover

A fader that sits at a different place than the on-screen value would make the value jump on the first touch. Soft takeover ignores the hardware until it reaches the on-screen value (within a small window, or crossing it between two messages), then follows it. Re-arm it when something else moves the value (a key, a tool, a preset), so the next touch waits again.

```typescript
/** Hardware and screen values are 0..1. `accept` returns true once the control may drive the value. */
class SoftTakeover {
  private taken = false;
  private lastHardware: number | undefined;
  private applied: number | undefined;

  constructor(private readonly window = 0.02) {}

  accept(hardware: number, screen: number): boolean {
    // the value was changed from elsewhere since our last write: wait for the hardware to catch up again
    if (this.taken && this.applied !== undefined && Math.abs(screen - this.applied) > this.window) this.taken = false;
    if (!this.taken) {
      const previous = this.lastHardware;
      const crossed = previous !== undefined && (previous - screen) * (hardware - screen) <= 0;
      this.lastHardware = hardware;
      if (Math.abs(hardware - screen) > this.window && !crossed) return false;
      this.taken = true;
    }
    this.lastHardware = hardware;
    this.applied = hardware;
    return true;
  }
}

const volume = new SoftTakeover();
let screenVolume = 0.8;
volume.accept(0.1, screenVolume); // false: the fader is far below the screen value
volume.accept(0.79, screenVolume); // true: within the window, the fader now drives it
```

Show the waiting state in the UI (the value the hardware has to reach) so a user does not read it as a dead fader. Use it for absolute controls only; a relative jog has no position to match.

#### MIDI learn, and what its type check cannot know

Learn mode maps a control by moving it. Collect the messages that arrive in a short window after the first one (300 ms is enough for a fast sweep), then classify them. A note message is a button, and a CC pair `n` and `n + 32` is a 14-bit fader. A lone CC stream is the hard case: **one CC message cannot say whether it is an absolute knob or a relative jog**, because the bytes look the same. The type check reads the pattern instead: values that are all small steps (1..15 or 113..127) that repeat or include a backward step are a jog, anything else is an absolute 7-bit control. When a jog is the target, a single small step is accepted.

```typescript
import { MidiInputs, type MidiInputMessageEvent } from "@audiorective/midi/web";

type Learned = { kind: "button" | "abs" | "abs14" | "rel"; channel: number; number: number };

function classify(channel: number, messages: { cc: number; value: number }[], targetIsJog: boolean): Learned {
  const numbers = new Set(messages.map((m) => m.cc));
  for (const cc of numbers) if (cc < 32 && numbers.has(cc + 32)) return { kind: "abs14", channel, number: cc };
  const first = messages[0]!.cc;
  const values = messages.filter((m) => m.cc === first).map((m) => m.value);
  const steps = values.every((v) => v >= 1 && (v <= 15 || v >= 113));
  const repeats = new Set(values).size < values.length;
  const backward = values.some((v) => v >= 113);
  const relative = steps && (repeats || backward || targetIsJog);
  return { kind: relative ? "rel" : "abs", channel, number: first };
}

/** Resolves with what the user moved next; refuse it in the caller when the kind does not fit the control being learned. */
async function learn(midi: MidiInputs, targetIsJog: boolean, windowMs = 300): Promise<Learned> {
  return new Promise((resolve) => {
    const messages: { cc: number; value: number }[] = [];
    let channel = 0;
    const onMessage = (event: MidiInputMessageEvent) => {
      const [status = 0, data1 = 0, data2 = 0] = event.data;
      if ((status & 0xf0) === 0x90 && data2 > 0) {
        midi.removeEventListener("midimessage", onMessage);
        return resolve({ kind: "button", channel: status & 0x0f, number: data1 });
      }
      if ((status & 0xf0) !== 0xb0) return;
      if (messages.length === 0) {
        channel = status & 0x0f;
        setTimeout(() => {
          midi.removeEventListener("midimessage", onMessage);
          resolve(classify(channel, messages, targetIsJog));
        }, windowMs);
      }
      if ((status & 0x0f) === channel) messages.push({ cc: data1, value: data2 });
    };
    midi.addEventListener("midimessage", onMessage);
  });
}
```

Check the result against what the control accepts (a fader takes `abs` or `abs14`, a button takes `button`, a jog takes `rel`) and keep waiting on a mismatch with a message that names what was received. The limit: a slow, single-direction turn of an absolute knob that starts near 1 to 15 can pass for a jog, and a jog turned once is indistinguishable from a knob nudged up; the target control's kind is the tiebreaker, which is why `classify` takes it. Always offer a way to pick the encoding by hand.

#### LED feedback

Lighting a button means sending the controller a message on its **output** port, usually a note on (velocity 127 lit, 0 dark) on the button's own channel and note. `MidiInputs` follows inputs only, but it keeps the `MIDIAccess` it opened as `midi.access`, so the outputs are one lookup away. Web MIDI offers no link between a controller's input and output ports, so pair them by **name**:

```typescript
import type { MidiInputs } from "@audiorective/midi/web";

/** The outputs that belong to the controllers currently connected, matched by port name. */
function outputsFor(midi: MidiInputs): MIDIOutput[] {
  const names = new Set(midi.inputs.value.map((input) => input.name));
  const outputs: MIDIOutput[] = [];
  midi.access?.outputs.forEach((output) => {
    if (names.has(output.name) && output.state !== "disconnected") outputs.push(output);
  });
  return outputs;
}

/** Send a button's light state; remember the last state per button so an unchanged one sends nothing. */
const lit = new Map<string, boolean>();
function light(midi: MidiInputs, channel: number, note: number, on: boolean): void {
  const key = `${channel}:${note}`;
  if (lit.get(key) === on) return;
  lit.set(key, on);
  for (const output of outputsFor(midi)) {
    try {
      output.send([0x90 | channel, note, on ? 127 : 0]);
    } catch {
      // a port that closed under us: the next device change rebuilds the list
    }
  }
}
```

Clear the `lit` map when `midi.inputs` changes, so a device that was plugged in later gets every light again. Limits: a controller that needs a vendor handshake, a different message type per colour or a SysEx init gets nothing from a plain note on, and SysEx needs `navigator.requestMIDIAccess({ sysex: true })` (pass that `MIDIAccess` as the `access` option of `MidiInputs.open`); a name shared by two identical controllers pairs the first output with both.

#### Test a controller without hardware

`MidiInputs` reads only a few fields of what it is given, so a test passes its own `MIDIAccess` through the `access` option and needs no browser permission. The minimum: the access is an `EventTarget` (it receives `statechange`) with an `inputs` map, and each input is an `EventTarget` with an `id` and a `state` that dispatches `midimessage` events carrying `data` and `timeStamp`. Add an `outputs` map of `{ name, state, send }` only when you test lights.

```typescript
import { MidiInputs, type MidiInputMessageEvent } from "@audiorective/midi/web";

class FakeInput extends EventTarget {
  state = "connected";
  constructor(
    readonly id: string,
    readonly name: string,
  ) {
    super();
  }
  /** Deliver one message as the device would. */
  send(...bytes: number[]): void {
    const event = new Event("midimessage");
    Object.defineProperties(event, { data: { value: new Uint8Array(bytes) }, timeStamp: { value: performance.now() } });
    this.dispatchEvent(event);
  }
}

class FakeAccess extends EventTarget {
  readonly inputs = new Map<string, FakeInput>();
  readonly outputs = new Map<string, { name: string; state: string; sent: number[][]; send(data: number[]): void }>();
  plug(input: FakeInput): void {
    this.inputs.set(input.id, input);
    this.dispatchEvent(new Event("statechange")); // MidiInputs re-reads the input list on this event
  }
}

const access = new FakeAccess();
const deck = new FakeInput("deck", "Controller");
access.plug(deck);

const midi = await MidiInputs.open({ access: access as unknown as MIDIAccess });
const seen: number[][] = [];
midi.addEventListener("midimessage", (event: MidiInputMessageEvent) => seen.push([...event.data]));
deck.send(0xb0, 0x21, 127); // a jog notch back, two's complement
// seen is [[0xb0, 0x21, 127]]; run the message through the code under test instead of a push
midi.dispose();
```

Keep the mapping and decoding functions free of Web MIDI types (bytes in, a command out) so most tests need no stub at all; use the stub for the wiring: hot-plug, an ignored input, the order of the two halves of a 14-bit pair.

## MIDI files

`parseMidi(ArrayBuffer | Uint8Array): ParsedMidi` reads Standard MIDI Files in format 0 or 1 with PPQ division. Notes are in **beats** (ticks / ppq) with velocity 0..1; **the file's own tempo is not applied**, so notes follow the transport. Format 2 and SMPTE division are rejected. The result:

```typescript
type ParsedMidi = Readonly<{
  notes: readonly MidiNote[]; // every note of every track, frozen, sorted by start then pitch
  duration: number; // beats to the last note or end-of-track
  ppq: number;
  tempos: readonly { beat: number; bpm: number }[]; // the file's tempo map, for display
  signatures: readonly { beat: number; numerator: number; denominator: number }[];
  tracks: readonly ParsedMidiTrack[]; // every track chunk in file order
}>;

type ParsedMidiTrack = Readonly<{
  index: number; // position of the chunk in the file; 0 is often a tempo-only conductor track
  name?: string; // the track-name meta event
  notes: readonly MidiNote[]; // this track's notes, channels kept (same objects as in `ParsedMidi.notes`)
  events: readonly { beat: number; data: Uint8Array }[]; // controllers, pedal, pitch bend, program change, pressure as raw bytes, in file order
  end: number; // beats to this track's end-of-track
}>;
```

Load a file into a clip with `new MidiClip(parseMidi(bytes).notes, { instrument })`. To follow the file's tempo, set the transport tempo from `tempos[0].bpm` yourself. A velocity-zero note-on is a note-off; overlapping notes of the same track, channel and pitch pair first in, first out; an unmatched off is ignored and an unclosed on ends at the file end. `ParsedMidi.notes` is the note projection of the whole file; `tracks` keeps each track's name, notes and non-note channel messages (sysex, text and key signatures are still dropped), which is what [`importMidiFile`](./daw-files.md#exchange-with-other-daws) turns into project tracks. Running status and a Latin-1 or UTF-8 track name are read. URL fetches and File reads belong to the caller.

`writeMidi(input): Uint8Array` is the encoder: a format 1 Standard MIDI File from beats, the counterpart of `parseMidi`.

```typescript
import { writeMidi } from "@audiorective/midi";

const bytes = writeMidi({
  ppq: 480, // ticks per quarter note, integer 1-32767; default 960
  title: "Song", // name of the first (conductor) track
  tempos: [
    { beat: 0, bpm: 96 },
    { beat: 32, bpm: 120 },
  ], // default 120 BPM
  signatures: [
    { beat: 0, numerator: 4, denominator: 4 },
    { beat: 64, numerator: 3, denominator: 4 },
  ], // default 4/4; the denominator is a power of two up to 128
  tracks: [
    {
      name: "Keys",
      notes: [{ pitch: 60, velocity: 0.8, start: 0, duration: 1, channel: 1 }], // beats, velocity 0..1
      events: [{ beat: 0, data: new Uint8Array([0xb1, 64, 127]) }], // raw channel messages: sustain pedal down on channel 2
      end: 8, // optional end-of-track beat, to keep trailing silence
    },
  ],
  runningStatus: false, // omit repeated status bytes
});
```

Beats round to ticks at `ppq`; a note that would round to zero length is written one tick long, and a note with velocity 0 is skipped. At one tick note-offs are written before other messages and note-ons, so a note that ends where the next one starts stays two notes. `events` may carry note messages too (the form a clip's `playbackEvents()` produces). The first chunk holds the title, tempo steps and time signatures; each entry of `tracks` is one more chunk. Pure bytes: saving them is the caller's job.

`midiGrid(parsed)` returns frozen `beats` and `downbeats` arrays in beats. Beats follow the time-signature denominator; a signature change starts a new bar. Grid generation rejects more than 100,000 points.

`visibleMidiNotes(notes, range, pitches?)` returns notes intersecting an inclusive beat interval, including sustained notes that start before it. Inputs must be sorted by start and immutable. Optional `pitches` is `{ low, high }`, inclusive.

## Piano-roll view

Select and edit a clip with the piano roll. `pianoRollModel(clip)` (from `@audiorective/widgets/piano-roll`) adapts a `MidiClip` to the view's model: its notes follow the clip, and the selection is the model's own `selection` cell (a beat range, or null). `pianoRollModel(clip, { window: { start, end } })` marks the part of the notes a clip plays (beats, or a getter): notes entirely outside it are drawn dimmed and the unplayed stretches shaded, and editing is unchanged. A clip of `@audiorective/daw` plays `[clip.sourceOffset, clip.sourceOffset + clip.duration)` of its notes; see [MIDI clip windows](./daw-arrange.md#midi-clip-windows).

```typescript
import { MidiClip, midiGrid, parseMidi } from "@audiorective/midi";
import { mountPianoRoll, pianoRollModel } from "@audiorective/widgets/piano-roll";

const parsed = parseMidi(await file.arrayBuffer());
const clip = new MidiClip(parsed.notes, { instrument: sampler });
const model = pianoRollModel(clip, { duration: parsed.duration });
const grid = midiGrid(parsed);
const a = mountPianoRoll(left, {
  model,
  grid,
  snap: "beat",
  onNoteEdit: ({ note }) => clip.edit((draft) => Object.assign(draft.find((n) => n.id === note.id)!, note)),
});
const b = mountPianoRoll(right, { model, grid, snap: "beat" });
a.dispose(); // The clip and the other view remain available.
b.dispose();
model.dispose();
clip.dispose();
```

The view reads the model directly rather than copying notes into a UI store, and `MidiClip` notes edited by anything (the view, a form, a recording) appear in every view. All times the view shows (notes, duration, grid, playhead, scroll, plugin coordinates) are in beats.

`mountPianoRoll(root, options): PianoRollHandle` borrows a structural `model` implementing `getState`, `getSelection`, `setSelection`, and `subscribe`. `pianoRollModel(clip)` provides one over a `MidiClip`; other application-owned models can too. `onNoteEdit` calls your application's edit command (for a clip, `clip.edit`); models do not need an `updateNote` method.

Options include `label`, inclusive integer `pitches: {low, high}`, `grid: {beats, downbeats}`, `snap: "off" | "beat" | "downbeat"`, `renderer`, `layout`, `onNoteEdit(edit)`, `onNoteClick(note)` and `onCommit(event)`. Each view retains independent zoom/pitch presentation. Notes, duration, grid, playhead, scroll and plugin coordinates are all in beats, and the default note labels show beats. `getViewport().pixelsPerUnit` states the display scale in pixels per beat; `pixelsPerSecond` is an alias with the same number on the viewport shape shared with the waveform.

Drag on the background to select a time range. Selection handles support arrow keys (0.01 beat) and Shift (0.1 beat); Alt bypasses pointer snap. Clicking or keyboard-activating a note calls `onNoteClick` for a caller-owned inspector. Omitting `onNoteEdit` keeps notes read-only for inspection. Providing it enables widget-owned note move and edge-resize gestures; apply the committed edit to your model. At compressed pitch scales, key labels show octave Cs to avoid overlapping text.

| Handle                            | Contract                                                                                            |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `setPlayhead(beat \| null)`       | Shows an externally supplied clock position; no clock is created.                                   |
| `setZoom(factor)`                 | Finite factor 1..64; 1 fits the source, changes retain the viewport center.                         |
| `scrollTo(beat)`                  | Moves the horizontal viewport to a finite beat.                                                     |
| `setPitchRange({low, high})`      | Integer `0 <= low <= high <= 127`, inclusive.                                                       |
| `attach(plugin)`                  | Attaches a `TimeViewPlugin`; returns an independently disposable `PluginAttachment`.                |
| `getViewport()`                   | `{duration, pixelsPerUnit, pixelsPerSecond, scrollLeft, width, height}` in content/viewport pixels. |
| `setSnap(mode)` / `setGrid(grid)` | Changes this view's snapping/grid; selection remains in the borrowed model.                         |
| `dispose()`                       | Detaches observers, listeners, selection and renderer; preserves model, other views and audio.      |

## Replace note drawing

A `PianoRollRenderer` is `(root) => { render(frame), dispose?() }`. Allocate SVG/Canvas/DOM once, then update it from frames. The supplied root spans the full scrolling content.

A frame contains viewport/pitch-filtered `notes` (including spanning notes), content `width`/`height`, `duration`, `pitches`, `viewport`, `timeToX(beat)`, `pitchToY(pitch)`, `editable`, `onNotePointerDown(note, event, kind?)` and `onNoteClick(note)`. `pitchToY` returns the row's top; row height is `height / (high - low + 1)`. Use these coordinates rather than a separate time-to-pixel mapping. Drawings live under the selection handles and external playhead. Forward note pointer presses to `frame.onNotePointerDown(note, event)` to keep inspection and editing separate from background range dragging. The widget infers move/start-edge/end-edge from beat-time geometry; a renderer can explicitly pass `"move"`, `"resize-start"` or `"resize-end"`. Keep click/keyboard inspection connected to `frame.onNoteClick`.

Theme with the shared `--waveform-*` appearance variables, `--piano-roll-height` and `--piano-roll-note-text`. The [showroom](/showroom/piano-roll) demonstrates default note buttons and a custom SVG renderer sharing one clip. Use `renderer` for note drawing and `attach(plugin)` for time-based overlays and interactions.

## Replace keyboard, toolbar and layout

`layout` has the same mount/render/dispose lifecycle as `renderer`. The factory receives `(root, viewport, controls)`. Mount the **supplied viewport** inside root; the widget retains its content, scrolling, selection, plugins and note gestures. The layout owns the surrounding DOM, keyboard drawing and controls. Use your own classes and elements instead of internal widget selectors.

```typescript
import { mountPianoRoll, type PianoRollLayout } from "@audiorective/widgets/piano-roll";

const compact: PianoRollLayout = (root, viewport, controls) => {
  const zoom = document.createElement("button");
  zoom.type = "button";
  zoom.textContent = "Zoom in";
  let factor = 1;
  zoom.onclick = () => controls.setZoom(Math.min(64, factor * 2));
  root.append(viewport, zoom); // No keyboard; controls below the plot.
  return {
    render(frame) {
      factor = frame.zoom;
      zoom.disabled = factor >= 64;
    },
    dispose() {
      zoom.onclick = null;
      root.replaceChildren();
    },
  };
};
const view = mountPianoRoll(root, { model, layout: compact });
```

`controls` exposes `setZoom`, `scrollTo`, `setPitchRange`, `setSnap` and `setGrid`. Layout frames contain `duration`, `height`, inclusive `pitches`, `viewport`, `pitchToY`, `zoom` and `snap`. Initialize custom snap controls from `frame.snap` (`"off"`, `"beat"` or `"downbeat"`) and read it again in each render; `setSnap` synchronously refreshes the layout, including calls through the returned handle or layout controls. The widget owns this state, so an external snap change also updates your control without a second store. Use `pitchToY` and `height / (high-low+1)` to draw your keyboard aligned with the content. Viewport frames follow scroll/zoom/resize/pitch/data changes; render updates presentation without calling control mutations recursively. `root` excludes the widget's base style element, so a layout may replace its own children. Keep the supplied viewport identity and mount it once; cloning/removing it breaks the interaction owner. A missing viewport throws `Piano roll layout must mount its viewport inside the supplied root.`

Layouts can set public viewport styles and inherited CSS variables. Preserve finite dimensions, horizontal overflow scrolling and an accessible keyboard-focusable viewport. Interactive controls need labels, focus styles and responsive wrapping. Dispose removes layout resources even if another cleanup fails. The showroom's second view draws its numeric keyboard on the right and its wrapping toolbar below, without implementing any drag logic.

## Widget-owned note moves and resizes

```typescript
const editable = mountPianoRoll(root, {
  model,
  onNoteEdit({ note }) {
    // One commit; a looping clip plays the edit from its next pass.
    clip.edit((draft) => {
      const target = draft.find((n) => n.id === note.id);
      if (target) Object.assign(target, { start: note.start, duration: note.duration, pitch: note.pitch });
    });
  },
});
```

`onNoteEdit` enables pointer editing and receives frozen `{kind, previous, note}` (`PianoRollNoteEdit`). `kind` is `"move"`, `"resize-start"` or `"resize-end"`. Moving changes time/pitch while preserving duration and metadata; resizing changes one time endpoint. The widget previews locally after a 3px movement threshold and commits **once on pointer release** through the synchronous callback. Peers observe the authoritative model after that callback updates it. Returning without writing leaves the model and final drawing unchanged; a thrown callback is logged as `Piano roll note edit failed:` and the preview is discarded. This callback is a model command, not another persistent store or an audio transport.

The default renderer uses the first/last up-to-6px (at most one quarter of note width) for edge resizing. Other presses move the note. Time edits use the same nearest-beat/downbeat rule as selection; Alt bypasses snapping, and setters update both. A vertical-only move retains its original onset rather than quantizing time. Moves stay within the current source duration and visible pitch range. Resizes stay ordered within source bounds and retain at least the smaller of 0.01 beat and the original duration. These gestures do not extend the source timeline.

Escape, pointer cancellation, lost capture, window blur/scroll, viewport/pitch geometry changes, source/note replacement and destruction cancel previews without committing. Capture belongs to the stable content surface, so SVG/Canvas/DOM redraws do not lose the gesture. Renderers forward pointerdown and may provide explicit resize modes; they do not implement delta conversion, snapping, cancellation or model mutation. For Canvas, hit-test the note and forward it to the same handler.

A click without a drag and keyboard activation still inspect the note. Background range dragging and its keyboard handles remain separate.

Pass `onNoteAdd` to add notes by double-clicking empty space: it receives `{ pitch, start, duration, velocity }` for the clicked pitch row and grid cell, and your callback adds it to the model. Pass `onNoteDelete` to delete by double-clicking a note, or by pressing Delete or Backspace on the focused or last-clicked note. Set `velocityLane: true` for a lane under the notes (height `--piano-roll-velocity-height`): each note gets a stem with a round handle at its start, kept fully inside the lane for a note at beat 0. Dragging a handle previews the velocity (a 1-127 label follows it) and commits once on release through `onNoteEdit` with `kind: "velocity"`. In a chord the bars share one x: the active note (the last one clicked, or the one set with `setActiveNote`) is drawn on top and highlighted, and is the one dragged. With a note active, ArrowUp and ArrowDown change its velocity by 1 (Shift: 10) and commit the same way. The note bodies fade with velocity. Each callback is a model command, so wrap it in your undo, for example `project.edit`. After remounting the view, call `handle.setActiveNote(noteId)` with the app's selected note so Delete and a chord's velocity drag act on it.

```typescript
mountPianoRoll(root, {
  model: pianoRollModel(clip),
  velocityLane: true,
  onNoteAdd: (note) => clip.edit((draft) => void draft.push({ ...note, id: crypto.randomUUID(), channel: 0 })),
  onNoteDelete: ({ id }) => clip.setNotes(clip.notes.value.filter((note) => note.id !== id)),
  onNoteEdit: ({ note }) => clip.edit((draft) => void Object.assign(draft.find(({ id }) => id === note.id)!, note)),
});
```

The piano roll does not provide multi-note editing, auto-scroll, keyboard note movement or touch navigation gestures.

## Add a time-based overlay or interaction

`view.attach(plugin)` uses the shared [`TimeViewPlugin` contract](./widgets-advanced.md#write-a-visual-plugin) for piano roll, waveform, and waveform selector. The widgets root exports `TimeViewPlugin`, `TimeViewPluginContext`, and `PluginAttachment`. `ctx.timeUnit` is `"beats"` here.

```typescript
import { mountPianoRoll } from "@audiorective/widgets/piano-roll";
import type { TimeViewPlugin } from "@audiorective/widgets";

function markerAt(time: number): TimeViewPlugin {
  return {
    attach(ctx) {
      const layer = document.createElement("div");
      const marker = document.createElement("span");
      marker.textContent = "Cue";
      marker.style.cssText = "position:absolute;top:4px;border-left:2px solid currentColor";
      layer.append(marker);
      ctx.mountOverlay(layer);
      const draw = () => {
        marker.style.left = `${ctx.timeToX(time)}px`;
      };
      ctx.onViewportChange(draw);
      ctx.onDataChange(draw);
      draw(); // Subscriptions do not call back immediately.
    },
  };
}

const view = mountPianoRoll(root, { model });
const marker = view.attach(markerAt(1));
// marker.dispose() removes just this overlay and its subscriptions.
// view.dispose() removes every attachment, preserving the borrowed clip/audio.
```

The context provides `surface`, live `duration`, `getViewport()`, `getViewportRect()`, `timeToX(time)`, `clientXToTime(clientX)`, `scrollBy(pixels)`, `mountOverlay(element)`, `onViewportChange`, `onDataChange`, `listen` and `onCleanup`. Times are beats; `timeToX` returns pixels in the full scrolling note surface. `clientXToTime` accounts for the actual content origin and current scroll. `getViewportRect` is the visible viewport's browser rectangle, including its border; `surface.getBoundingClientRect()` gives the scrolling content origin. Keyboard width is internal: callers do not calculate or inspect it.

Overlay layers fill the note surface and default to `pointer-events: none`. Interactive children can set `pointer-events: auto`; stop their `pointerdown` propagation when they should not start native background range selection. Use `ctx.listen` for events and `ctx.onCleanup` for caller resources such as observers or animation frames. Data notifications occur on note-array or duration replacement, before layout; viewport notifications follow layout, horizontal scroll, zoom and pitch-range changes. Selection-only changes are observed through the model's `selection` cell or subscription.

Each attachment owns its overlays, listeners and subscriptions. `attachment.dispose()` is idempotent and leaves peer plugins, the view, model and audio alive. A failed attach rolls back registered resources. Registrations made after detachment are cleaned up immediately; `mountOverlay` then throws. A plugin can return a disposer or `{dispose()}`. Throwing cleanup is logged while other resources continue to clean up. The same plugin object cannot be attached twice to one view simultaneously; create an instance per view if the plugin holds mutable state. The built-in selection plugin remains the single selection owner; added plugins extend visualization/interaction rather than attaching a second selection owner.

This context covers the time axis. Custom note drawing uses the renderer frame's `pitchToY`; plugins do not expose a pitch-editing contract.

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/midi`

```text
values: MidiClip, chaseMessages, claimController, compileMidiPlaybackEvents, controllerRestOf, controllerRestValue,
  controllerStateKey, midiGrid, mpeEvents, noteBeats, parseMidi, sliceExpression, validateNote, visibleMidiNotes,
  writeMidi
types: ClipLength, ClipMessage, ClipResetReason, ClipTransport, ClipTransportChange, ClipWindow, DraftNote,
  ExpressionPoint, HitExpression, Instrument, MidiClipOptions, MidiData, MidiFileEvent, MidiNote, MidiPlaybackEvent,
  MidiPlaybackSource, MidiPlaybackSourceEvent, MidiRange, MidiTake, MidiTakeEvent, MidiWriteTrack, MpeEvent, MpeTiming,
  NoteDraft, NoteExpression, NoteHit, NoteInit, NoteTransform, ParsedMidi, ParsedMidiTrack, RestExpression,
  WriteMidiInput
```

### `@audiorective/midi/web`

```text
values: MidiInputs, MidiKeyboard, MidiRecorder, MidiToCv
types: MidiInputMessageEvent, MidiInputsOptions, MidiKeyboardOptions, MidiRecordOptions, MidiRecorderState, MidiSource,
  MidiToCvNote, MidiToCvOptions, MidiToCvScale, NoteLength, Quantize, RecorderResetReason, RecorderTransport
```

## Common errors

| Message                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Cause and fix                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid MIDI file.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Invalid or truncated header, track or event, zero PPQ or tempo, or an unsupported signature. Supply intact supported SMF bytes.                                                                                                                                                                                                   |
| `writeMidi …` (`ppq must be an integer from 1 to 32767.`, `tempo needs positive BPM.`, `tempo must be between 3.6 and 60000000 BPM.`, `time signature needs …`, `note pitch must be an integer 0-127.`, `note velocity must be 0..1.`, `events need one channel message (status 0x80-0xEF) with 7-bit data bytes.`, `holds at most 65534 tracks.`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | A value a Standard MIDI File cannot hold: fix the input named in the message. Time signatures need an integer numerator 1-255 and a power-of-two denominator up to 128.                                                                                                                                                           |
| `Only MIDI format 0 and 1 are supported.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Type 2 is not supported; convert the file upstream.                                                                                                                                                                                                                                                                               |
| `SMPTE MIDI time division is not supported.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Use a PPQ-based file.                                                                                                                                                                                                                                                                                                             |
| `MIDI grid needs a valid duration and time signatures.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Pass a `ParsedMidi` or an object with a finite non-negative `duration` and positive signatures.                                                                                                                                                                                                                                   |
| `MIDI grid exceeds 100000 points.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Use a bounded caller-supplied grid or omit grid generation for very long data.                                                                                                                                                                                                                                                    |
| `MIDI needs a note value such as "4n" or "1m", got "…".`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | A `length` or `quantize` string is not `"<n>m"` (bars) or `"<n>n"` (note value). Use `"2m"`, `"4n"`, `"8n"`.                                                                                                                                                                                                                      |
| `MidiClip note pitch must be an integer 0-127.` / `MidiClip note velocity must be 0..1.` / `MidiClip note start must be finite beats >= 0.` / `MidiClip note duration must be finite beats >= 0.` / `MidiClip note channel must be an integer 0-15.` / `MidiClip note id must be a non-empty string.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | A note field is outside its range. Pitch is 0-127, velocity 0..1 (not 0-127), start and duration are beats, channel 0-15. Fix the value; no commit happened.                                                                                                                                                                      |
| `MidiClip note detune must be finite cents from -1200 to 1200.` / `MidiClip note expression must be an object with pitch and gain points.` / `MidiClip note expression has an unknown curve "…" (use pitch or gain).` / `MidiClip note expression.pitch must be a list of { time, value } points.` / `MidiClip note expression.pitch points must be { time, value } objects.` / `MidiClip note expression.pitch points hold only time and value.` / `MidiClip note expression.pitch point time must be finite and from 0 to the note's duration.` / `MidiClip note expression.pitch point value must be finite cents from -4800 to 4800.` / `MidiClip note expression.gain point value must be a finite gain of 0 or more.` / `MidiClip note expression.pitch point times must be sorted and unique.` (the same for `gain`) | A `detune` or an `expression` curve is out of range or malformed (`expression.pitch`, `expression.gain`). Detune is -1200..1200 cents, pitch points -4800..4800 cents, gain points 0 or more, point times sorted, unique and inside the note. No commit happened; after shortening a note, cut its curves with `sliceExpression`. |
| `MidiClip notes need unique ids.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Two notes share an `id`. Omit `id` to have one generated, or make them unique.                                                                                                                                                                                                                                                    |
| `MidiClip length must be positive beats or a note value.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `length` is zero, negative or not finite. Pass beats above 0 or `"2m"`/`"4n"`.                                                                                                                                                                                                                                                    |
| `MidiClip is disposed.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `setNotes`, `edit` or `attach` after `dispose()`. Create another clip.                                                                                                                                                                                                                                                            |
| `MidiClip messages must be a list of { beat, data }.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `setMessages` or the `messages` option got something that is not an array.                                                                                                                                                                                                                                                        |
| `MidiClip messages need a finite, non-negative beat.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | A message has a missing, negative or non-finite `beat`.                                                                                                                                                                                                                                                                           |
| `MidiClip messages must be controller, pitch bend, program change or pressure bytes, not notes.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `data` is not a `Uint8Array` of at least two bytes with status 0xA0, 0xB0, 0xC0, 0xD0 or 0xE0. Notes go in `notes`.                                                                                                                                                                                                               |
| `MidiRecorder is disposed.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `record()` after `dispose()`. Construct a new recorder.                                                                                                                                                                                                                                                                           |
| `MidiRecorder already has an active take.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `record()` while a take is armed or recording. Await it, `stop()` or `cancel()` first.                                                                                                                                                                                                                                            |
| `MidiRecorder needs a running AudioContext.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Resume the caller-owned context from a user gesture before `record()`.                                                                                                                                                                                                                                                            |
| `MidiRecorder record() takes \`when\` or \`quantize\`, not both.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Pass one start rule: an absolute `when`, or a `quantize` boundary.                                                                                                                                                                                                                                                                |
| `MidiRecorder length must be positive seconds or a note value.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `length` is zero, negative or not finite. Pass seconds above 0 or `"4m"`/`"4n"`.                                                                                                                                                                                                                                                  |
| `MidiRecorder time must be finite, non-negative seconds.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `when` (or `stop({ when })`) is not an absolute finite AudioContext time.                                                                                                                                                                                                                                                         |
| `MidiRecorder quantize needs clock.attach(recorder).` / `MidiRecorder length needs clock.attach(recorder).` (`InvalidStateError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | A boundary or note-value length needs a clock. Call `clock.attach(recorder)`, or use seconds.                                                                                                                                                                                                                                     |
| `MidiRecorder quantize needs a playing clock.` / `MidiRecorder length needs a playing clock.` (`InvalidStateError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | The attached clock is stopped or paused. Start it, or record with `quantize: "none"` and a length in seconds.                                                                                                                                                                                                                     |
| `MidiRecorder has no active take to stop.` (`InvalidStateError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | `stop()` with no take in progress. Call `record()` first.                                                                                                                                                                                                                                                                         |
| `MidiRecorder recording was cancelled.` (`AbortError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | `cancel()`, the `signal`, a clock stop, pause or seek before a quantized start, or `dispose()` ended the take. Catch it; nothing was captured.                                                                                                                                                                                    |
| `MidiKeyboard note must be an integer 0-127.` / `MidiKeyboard velocity must be 0..1.` / `MidiKeyboard channel must be an integer 0-15.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `press` or `release` got a value outside its range. Note 0-127, velocity 0..1 (not 0-127), channel 0-15. Nothing sounded.                                                                                                                                                                                                         |
| `MidiClip transform needs a function.` (`TypeError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | The `transform` option is not a function. Pass `(note, random) => note \| null`.                                                                                                                                                                                                                                                  |
| `Event transform "transform" returned an event without a finite "beat"` (likewise `when`, `durationBeats`) / `... whose "velocity" is not a finite number from 0 to 1.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | A `MidiClip` `transform` returned a bad field. Return the note with finite `beat`/`when`, `durationBeats` above 0 and `velocity` 0..1, or `null` to drop it.                                                                                                                                                                      |
| `MidiKeyboard needs an instrument.` (`TypeError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | `MidiKeyboard.open` was called without `instrument`. Pass a `Sampler`, a `WebClapHost` or a two-method adapter.                                                                                                                                                                                                                   |
| `Web MIDI is not supported in this browser.` (`NotSupportedError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | The browser has no `navigator.requestMIDIAccess`. Offer another input; `NotAllowedError` from the same call means the user denied access.                                                                                                                                                                                         |
| `MIDI playback needs finite, non-negative times and valid MIDI notes.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | A source event beat or a note is invalid, a note extends past `duration`, or ids repeat. Pass the current `clip.notes.value` and a finite duration.                                                                                                                                                                               |
| `MIDI playback needs note IDs on recorded note-ons.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | A source note-on has no `noteId`. Tag note messages, or leave them out and pass only non-note events.                                                                                                                                                                                                                             |
| `Piano roll zoom must be between 1 and 64.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Pass a finite zoom factor in that interval.                                                                                                                                                                                                                                                                                       |
| `Piano roll pitches must satisfy 0 <= low <= high <= 127.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Pass ordered integer MIDI pitches.                                                                                                                                                                                                                                                                                                |
| `Piano roll scroll time must be finite.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Use a finite beat.                                                                                                                                                                                                                                                                                                                |
| `Playhead must be finite or null.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Use a finite beat, or null to hide it.                                                                                                                                                                                                                                                                                            |
| `Piano roll layout must mount its viewport inside the supplied root.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Layout omitted/cloned the supplied viewport. Append the supplied viewport inside the layout root; retain its identity.                                                                                                                                                                                                            |
| `Piano roll is disposed.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Attaching after view cleanup. Mount another view; keep the borrowed model if still needed.                                                                                                                                                                                                                                        |
| `Plugin is already attached to this piano roll.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Same object attached twice to one view. Dispose its attachment first, or create another plugin instance.                                                                                                                                                                                                                          |
