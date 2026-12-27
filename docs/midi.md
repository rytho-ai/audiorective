---
title: MIDI and Piano Roll
---

Use `@audiorective/midi` for MIDI notes that play in time with a clock, and `@audiorective/widgets/piano-roll` to show and edit them. The root entry needs no DOM or Web Audio globals. The `@audiorective/midi/web` entry holds the parts that need a browser: `MidiRecorder`, `MidiKeyboard`, `MidiInputs` and `MidiToCv`.

## Notes, instruments and clips

A note (`MidiNote`) has a 12-TET integer `pitch`, a `velocity` of 0..1, and a `start` and `duration` in beats (quarter notes, so they follow the tempo). Beats count from the clip's start, so `start: 1` is beat 2 of bar 1. Optional `detune` and `expression` are covered in [Notes beyond twelve tones](#notes-beyond-twelve-tones).

Notes play into an `Instrument`. A core `Sampler` and a `WebClapHost` already are one. For your own synth, write an object with `noteOn` and `noteOff`.

`MidiClip` holds the notes and schedules them on a clock. `clock.attach(clip)` plays it with the clip's beat 0 at the transport's beat 0, so there is no separate sequence or player to write. When playback stops, the clip releases every note it started, so no note hangs.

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

In a `ClipLauncher`, pass `{ scheduler: clip }`. There the launcher clip's `loop` and `length` decide repeats.

`transform` adjusts or drops each note just before it is scheduled, with the same shape as `StepSequencer`'s `transform`.

```typescript
const clip = new MidiClip(notes, {
  instrument: sampler,
  seed: 7,
  transform: (note, random) => ({ ...note, when: note.when + (random() - 0.5) * 0.02, velocity: 0.7 + random("v") * 0.3 }), // +-10 ms, humanized velocity
});
```

A clip can also play controllers, pitch bend, program changes and pressure with its notes. Pass `messages` or call `setMessages`. They go to `instrument.scheduleMidi`, and an instrument without it ignores them.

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

## Notes beyond twelve tones

A note sits on one of the 128 semitones. Anything between them is `pitch` plus cents: `detune` shifts the whole note, and `expression` holds curves over the note's length for pitch (cents), gain and `timbre`. `timbre` is one free value from 0 to 1, and the instrument decides what it changes.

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

After shortening a note with `edit`, cut its curves with `sliceExpression`. `validateNote` reports a curve that no longer fits. Standard MIDI files carry neither `detune` nor `expression`.

### Tune notes outside twelve-tone equal temperament

A scale is app code: turn a scale step into cents above MIDI 0, then split that into the nearest semitone (`pitch`) and the rest (`detune`). This is all a 19-EDO or a just-intonation scale needs.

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

A `MidiClip` passes `detune` and `expression` to an instrument that sets `appliesExpression`, as the core `Sampler` (see [core](./core-playback.md#sound)) and [`MidiToCv`](#turn-notes-into-control-signals) do. For any other instrument that has `scheduleMidi`, such as a `WebClapHost` or a MIDI device, it sends MPE-style messages on channels 2 to 16: pitch as pitch bend and `timbre` as controller 74. A `gain` curve is not sent.

### Send expressive notes to an external device, and check a note first

`mpeEvents` does the same MPE conversion for one track's messages on a beat axis, so a note with `detune` or `expression` can go to a MIDI output or a plug-in without a `MidiClip`. `validateNote` returns why a note cannot be added, or `undefined`.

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

## Record a take

`MidiRecorder` records one Web MIDI input (or a `MidiKeyboard`) into a take. The app obtains permission, chooses the device and resumes the context. Attach the recorder to a clock to start on a bar line or to record a length in bars.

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

### Keep controllers when playing an edited take

`clip.notes` carries notes only. To replay recorded controllers (sustain, pitch bend) with edited notes, compile the current notes with the take's `events`:

```typescript prelude=take:MidiTake
import { compileMidiPlaybackEvents } from "@audiorective/midi";

const events = compileMidiPlaybackEvents(
  { events: take.events.map((e) => ({ beat: e.beat, data: e.data })) },
  { notes: clip.notes.value, duration: take.duration },
);
// events: { beat, data, noteId? }[] sorted by beat; send each data to a MIDI output, or schedule it with a clock window.
```

## Play a keyboard live

`MidiKeyboard` plays every Web MIDI input into an instrument at the current audio time, with no look-ahead. Open it from a click, because browsers prompt for MIDI permission.

```typescript
import { MidiKeyboard } from "@audiorective/midi/web";

button.onclick = async () => {
  const keyboard = await MidiKeyboard.open(context, { instrument: sampler });
  effect(() => console.log([...keyboard.held.value])); // notes sounding now, lowest first
  // On teardown: keyboard.dispose();
};
```

## Turn notes into control signals

`MidiToCv` is a [module](./modules.md) that plays notes as signals and is an `Instrument`. A `MidiKeyboard`, a `MidiClip` or a DAW track plays into it like into a `Sampler`, and its jacks feed a patch of other modules. Schedule notes ahead with `noteOn(note, { when })`, and take a late edit back with the returned note's `cancel()`.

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

### Shape one note at a time

The jacks `pitch`, `gate`, `velocity`, `trig` and `timbre` carry one channel per voice, so each note can move on its own. A note's `detune` and `expression` change only the voice that plays it. `bend`, `mod`, `ccA` and `ccB` are shared by all voices.

Here `timbre` says where a stick lands on a drum head, from 0 at the center to 1 at the rim. The patch raises the drum's pitch toward the rim.

```typescript
import { defineGraph, VoiceMix } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { Env, Vca, Vco } from "@audiorective/synth";

declare const context: AudioContext;
await Promise.all([MidiToCv, Vco, Env, Vca, VoiceMix].map((type) => type.load(context)));
const pads = new MidiToCv(context, { voices: 4 });
const drum = new Vco(context, { voices: 4 });
const env = new Env(context, { voices: 4, params: { attack: 0.001, decay: 0.3, sustain: 0 } });
const vca = new Vca(context, { voices: 4, params: { level: 0 } });
const mix = new VoiceMix(context, { voices: 4 }); // one signal per voice in, their sum out
defineGraph(
  () => [
    [pads.jacks.pitch, drum.jacks.voct],
    [pads.jacks.timbre, drum.jacks.fm],
    [pads.jacks.gate, env.jacks.gate],
    [env.jacks.env, vca.jacks.cv],
    [drum.jacks.sin, vca.jacks.in],
    [vca, mix.jacks.in],
    [mix.jacks.left, context.destination],
  ],
  { context },
);

/** One hit: `position` is 0 at the center of the head and 1 at the rim. */
function strike(position: number, when = context.currentTime) {
  pads.noteOn(48, { when, expression: { timbre: [{ time: 0, value: position }] } });
  pads.noteOff(48, when + 0.3);
}
button.onclick = () => strike(0.8);
```

A note in a `MidiClip` takes the same `expression`, with its times in the clip's unit.

To use it in a rack, see [construction options in a catalog](./modules.md#construction-options-in-a-catalog).

## Read a controller (CC and pads)

`MidiInputs` follows every Web MIDI input and re-emits each message as a `midimessage` event, with no instrument. Use it for knobs, faders and pads. Open it from a click, as with `MidiKeyboard`.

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

Pairing 14-bit CCs, relative jog wheels, soft takeover, MIDI learn and LED output are app code on top of these events. Each recipe below is a plain function over the bytes, so a mapping table (control id to channel and number) can drive any of them.

### DJ controller recipes

#### 14-bit faders (MSB and LSB pairs)

A 14-bit control sends the coarse half (MSB) on CC `n` below 32 and the fine half (LSB) on CC `n + 32`. Keep the last value of each half per channel and number, and combine on every message. A controller that sends only the MSB still works, at 7-bit resolution.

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

Decide per control which CC numbers are pairs (a mapping table), since a CC below 64 can also be a plain 7-bit knob.

#### Relative jog and encoder values

A jog wheel or endless encoder sends a small step per notch instead of a position. Three encodings exist and differ in how a backward step looks. Read the controller's raw bytes in a monitor (turn the wheel back by one notch) before choosing.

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

Let the user pick the encoding when a controller is not in your preset list, because one wrong choice makes the wheel run away backward.

#### Soft takeover

A fader that sits away from the on-screen value would make the value jump on the first touch. Soft takeover ignores the hardware until it reaches the on-screen value, then follows it. Re-arm it when something else moves the value. Use it for absolute controls only.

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

#### MIDI learn, and what its type check cannot know

Learn mode maps a control by moving it. Collect the messages that arrive in a short window after the first one, then classify them. A note message is a button, and a CC pair `n` and `n + 32` is a 14-bit fader. One CC message cannot say whether it is an absolute knob or a relative jog, so the type check reads the pattern: small repeated or backward steps are a jog, anything else is an absolute 7-bit control.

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

Check the result against what the control accepts, and keep waiting on a mismatch. A slow, single-direction turn of an absolute knob can pass for a jog, so the target control's kind is the tiebreaker. Always offer a way to pick the encoding by hand.

#### LED feedback

Lighting a button means sending a message on the controller's output port, usually a note on (velocity 127 lit, 0 dark). `MidiInputs` keeps the `MIDIAccess` it opened as `midi.access`. Web MIDI has no link between a controller's input and output ports, so pair them by name.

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

Clear the `lit` map when `midi.inputs` changes, so a device plugged in later gets every light again. A name shared by two identical controllers pairs the first output with both. SysEx needs `navigator.requestMIDIAccess({ sysex: true })`, passed as the `access` option of `MidiInputs.open`.

#### Test a controller without hardware

A test passes its own `MIDIAccess` through the `access` option and needs no browser permission. The access is an `EventTarget` with an `inputs` map, and each input is an `EventTarget` with an `id` and a `state` that dispatches `midimessage` events carrying `data` and `timeStamp`. Add an `outputs` map only when you test lights.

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

Keep the mapping and decoding functions free of Web MIDI types (bytes in, a command out), so most tests need no stub at all.

## MIDI files

`parseMidi` reads a Standard MIDI File into notes in beats. Load a file into a clip with `new MidiClip(parseMidi(bytes).notes, { instrument })`. Its `tracks` are what [`importMidiFile`](./daw-files.md#exchange-with-other-daws) turns into project tracks.

`writeMidi` is the encoder, from beats to a format 1 file:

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

`midiGrid(parsed)` returns the beat and bar positions of a parsed file, and `visibleMidiNotes` returns the notes that intersect a beat interval.

## Piano-roll view

`pianoRollModel(clip)` (from `@audiorective/widgets/piano-roll`) adapts a `MidiClip` to the view's model, and `mountPianoRoll` draws it. Every time the view shows is in beats. Notes edited by anything (the view, a form, a recording) appear in every view of the clip. To mark the part of the notes a clip plays, see [Piano roll](./widgets-advanced.md#piano-roll) and [MIDI clip windows](./daw-arrange.md#midi-clip-windows).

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

`onNoteEdit` enables pointer editing and calls your edit command once on release, so apply the edit to the clip there. Without it the notes are read-only. The handle (`setPlayhead`, `setZoom`, `scrollTo`, `setPitchRange`, `attach`, `getViewport`, `dispose`) is in the reference below.

## Replace note drawing

A `PianoRollRenderer` is `(root) => { render(frame), dispose?() }`. Allocate SVG, Canvas or DOM once, then update it from frames. Use the frame's `timeToX` and `pitchToY` rather than your own mapping. Forward note presses to `frame.onNotePointerDown(note, event)` and activation to `frame.onNoteClick(note)`, so the widget keeps editing and inspection. Pass it as the `renderer` option.

## Replace keyboard, toolbar and layout

`layout` has the same mount, render and dispose lifecycle as `renderer`. The factory receives `(root, viewport, controls)`. Mount the supplied viewport once inside root; the widget keeps the content, scrolling, selection, plugins and note gestures. A layout that does not mount it throws `Piano roll layout must mount its viewport inside the supplied root.`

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

## Widget-owned note moves and resizes

Pass `onNoteEdit` to enable moving and resizing. The widget previews the gesture and commits once on pointer release.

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

Pass `onNoteAdd` to add notes by double-clicking empty space, `onNoteDelete` to delete by double-clicking a note or pressing Delete or Backspace, and `velocityLane: true` for a lane where dragging a bar sets velocity (reported to `onNoteEdit` with `kind: "velocity"`). Each callback is a model command, so wrap it in your undo, for example `project.edit`. After remounting the view, call `handle.setActiveNote(noteId)` with the app's selected note.

```typescript
mountPianoRoll(root, {
  model: pianoRollModel(clip),
  velocityLane: true,
  onNoteAdd: (note) => clip.edit((draft) => void draft.push({ ...note, id: crypto.randomUUID(), channel: 0 })),
  onNoteDelete: ({ id }) => clip.setNotes(clip.notes.value.filter((note) => note.id !== id)),
  onNoteEdit: ({ note }) => clip.edit((draft) => void Object.assign(draft.find(({ id }) => id === note.id)!, note)),
});
```

## Add a time-based overlay or interaction

`view.attach(plugin)` uses the shared [`TimeViewPlugin` contract](./widgets-advanced.md#write-a-visual-plugin) for piano roll, waveform and waveform selector. Here `ctx.timeUnit` is `"beats"`.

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

## Reference

### Notes and instruments

<!-- api: midi MidiNote NoteInit NoteExpression ExpressionPoint Instrument HitExpression -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/midi. Edit the JSDoc in packages/midi/src, not this block. -->

One MIDI note. Times are in beats (quarter notes), so notes follow the transport's tempo (in a seconds clip, project seconds). `pitch` is a 12-TET integer; a note between the semitones or off the grid has `detune` and `expression.pitch` (cents) on top of it.

```typescript fragment: generated from the declarations
type MidiNote = Readonly<{
  id: string;
  pitch: number;
  velocity: number;
  start: number;
  duration: number;
  channel: number;
  detune?: number;
  expression?: NoteExpression;
}>;
```

| Member       | What it does                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `id`         | Stable identity; generated when a note is added without one.                                                     |
| `pitch`      | MIDI note number 0-127 (60 is middle C).                                                                         |
| `velocity`   | 0..1 (MIDI velocity / 127).                                                                                      |
| `start`      | Beats from the clip's start; 0 is its first beat (beat 2 of bar 1 is 1).                                         |
| `duration`   | Length in beats (0.25 is a 16th note in 4/4).                                                                    |
| `channel`    | MIDI channel 0-15. Default 0.                                                                                    |
| `detune`     | Cents added to `pitch` for the whole note, -1200..1200. Default 0 (absent).                                      |
| `expression` | Curves for pitch (cents), level (linear gain) and timbre (0 to 1) over the note's length. Default none (absent). |

A note to add: `id` and `channel` may be omitted; `detune` and `expression` are optional.

```typescript fragment: generated from the declarations
type NoteInit = Omit<MidiNote, "id" | "channel"> & Partial<Pick<MidiNote, "id" | "channel">>;
```

| Member       | What it does                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------- |
| `pitch`      | MIDI note number 0-127 (60 is middle C).                                                                         |
| `velocity`   | 0..1 (MIDI velocity / 127).                                                                                      |
| `start`      | Beats from the clip's start; 0 is its first beat (beat 2 of bar 1 is 1).                                         |
| `duration`   | Length in beats (0.25 is a 16th note in 4/4).                                                                    |
| `detune`     | Cents added to `pitch` for the whole note, -1200..1200. Default 0 (absent).                                      |
| `expression` | Curves for pitch (cents), level (linear gain) and timbre (0 to 1) over the note's length. Default none (absent). |
| `id`         | Stable identity; generated when a note is added without one.                                                     |
| `channel`    | MIDI channel 0-15. Default 0.                                                                                    |

Per-note curves that move while the note sounds. Points are sorted with unique times; the curve is linear between points, holds the first value before the first point and the last value after the last.

```typescript fragment: generated from the declarations
type NoteExpression = Readonly<{
  pitch?: readonly ExpressionPoint[];
  gain?: readonly ExpressionPoint[];
  timbre?: readonly ExpressionPoint[];
}>;
```

| Member   | What it does                                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pitch`  | Cents added to the note's pitch (and its `detune`) over its length.                                                                                                                   |
| `gain`   | Linear multiplier of the note's level over its length; 1 leaves it alone.                                                                                                             |
| `timbre` | One free value of the note over its length, 0 to 1 (0 without a curve): such as where a stick lands on a drum head, or MPE's third dimension. The instrument decides what it changes. |

One point of a note's expression curve: `time` counts from the note's start in the clip's unit (beats, or seconds in a seconds clip), 0 up to the note's duration.

```typescript fragment: generated from the declarations
type ExpressionPoint = Readonly<{
  time: number;
  value: number;
}>;
```

| Member  | What it does                                                                                                                                  |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `time`  | From the note's start, 0..`duration`, in the unit of the note's times.                                                                        |
| `value` | Cents for a `pitch` curve (-4800..4800), a linear multiplier of the note's level (0 or more) for a `gain` curve, 0 to 1 for a `timbre` curve. |

What notes play into: a `Sampler` or `WebClapHost` is one; for your own synth, pass an object with these two methods.

```typescript fragment: generated from the declarations
interface Instrument {
  noteOn(
    note: number,
    options?: Readonly<{
      velocity?: number;
      when?: number;
      channel?: number;
      detune?: number;
      expression?: HitExpression;
    }>,
  ): unknown;
  noteOff(note: number, when?: number, since?: number): unknown;
  scheduleMidi?(data: Uint8Array, when: number): unknown;
  readonly appliesExpression?: boolean;
}
```

| Member              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `noteOn()`          | Start `note` (0-127) at audio-context time `options.when` (default now) with `options.velocity` 0..1 (default 1) on `options.channel` 0-15 (default 0). `when` is absolute AudioContext seconds. When the call returns an object with `cancel()` (a `Sampler` voice event, a `WebClapEvent`, a `MidiToCvNote`), a `MidiClip` uses it to revoke a note that has not started.                                                                                                                                                                                                                                                                                                  |
| `noteOff()`         | Release `note` at audio-context time `when` (default now). `since` is when the note-on this release answers started: an instrument that tracks its voices releases only the voices that began at or before it, so a note of the same pitch another clip started later keeps sounding.                                                                                                                                                                                                                                                                                                                                                                                        |
| `scheduleMidi()`    | Optional: one raw MIDI message (a controller, pitch bend, program change or pressure) at audio-context time `when`. A `MidiClip` with `messages` sends them here; an instrument without it never hears them. Return a `{ cancel(time?) }` event when the message can be withdrawn.                                                                                                                                                                                                                                                                                                                                                                                           |
| `appliesExpression` | True when `noteOn` applies `detune` and `expression` itself (`Sampler` and `MidiToCv` do). A `MidiClip` then passes them to `noteOn`; for an instrument without it that has `scheduleMidi`, a note with `detune` or `expression` is sent as MPE-style MIDI messages (see `mpeNoteMessages`) on a channel from 2 to 16. The device must honor RPN 0, because the bend range is set to 48 semitones either side of centre; a `timbre` curve is sent as controller 74 on the note's channel (0 for the other such notes of a clip that has one) and `gain` curves are not sent. An instrument of your own that wants the curves sets this to true and reads them from `noteOn`. |

A note's curves as an instrument hears them: points with `time` in seconds from the note's start.

```typescript fragment: generated from the declarations
type HitExpression = Readonly<{
  pitch?: readonly ExpressionPoint[];
  gain?: readonly ExpressionPoint[];
  timbre?: readonly ExpressionPoint[];
}>;
```

| Member   | What it does                                                |
| -------- | ----------------------------------------------------------- |
| `pitch`  | Cents added to the note's pitch and detune over its length. |
| `gain`   | Linear multiplier of the note's level over its length.      |
| `timbre` | The note's free value over its length, 0 to 1.              |

<!-- /api -->

### Clips

<!-- api: midi MidiClip MidiClipOptions ClipMessage NoteTransform NoteHit ClipLength -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/midi. Edit the JSDoc in packages/midi/src, not this block. -->

MIDI notes in beats that play into an instrument in time with a clock: `clock.attach(clip)` (the clip's beat 0 is the transport's beat 0), or `{ scheduler: clip }` as a ClipLauncher clip (beat 0 is the launch). The clip pairs every note-on with its note-off and cuts notes at a loop's wrap. When the transport stops, pauses, seeks or the clip detaches, and when a ClipLauncher stops or replaces the clip, every note-on already sent gets a note-off at `max(that time, the note's start time)` and its pending natural note-off is cancelled, so no note hangs or rings on, and a note cut by a pause stays cut: the resume plays the notes that start at or after the resume point, as a seek there does. A refresh never cuts a sounding note. A tempo change re-times the notes not yet played. A note that has not started never sounds: its note-on is cancelled when the instrument returns a cancellable event (as `WebClapHost` does) and then no note-off is sent; an instrument without one gets the note-off at the note's start time. The clip sends each note-off in the scheduling window that contains it, not together with its note-on, so a cut before that window sends only the cut and an instrument never receives a stray late note-off. A sounding note is cut at a ClipLauncher's quantized boundary. In a ClipLauncher the launcher clip's `loop` and `length` are the only source of repeats (`{ scheduler: clip, loop: true, length: "2m" }`); the clip's own `loop` and `length` apply only to `clock.attach(clip)`. Notes are `ReadonlyCell` values, so a view re-renders on a change without a second store; change notes only through `setNotes` and `edit`.

```typescript fragment: generated from the declarations
class MidiClip {
  instrument: Instrument | null;
  pitchFilter: ((pitch: number) => boolean) | null;
  readonly notes: ReadonlyCell<readonly MidiNote[]>;
  readonly messages: ReadonlyCell<readonly ClipMessage[]>;
  readonly revision: ReadonlyCell<number>;
  constructor(notes?: readonly NoteInit[], options?: MidiClipOptions);
  setNotes(notes: readonly NoteInit[]): void;
  edit(recipe: (draft: NoteDraft) => void): void;
  setMessages(messages: readonly ClipMessage[]): void;
  setWriteGuard(guard: (() => void) | null): (() => void) | null;
  schedule(window: ClipWindow, timing: BeatTiming): void;
  reset(reason?: ClipResetReason): void;
  transport(change: ClipTransportChange): void;
  attached(handle: ClipTransport): () => void;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instrument`       | Where the notes play. Writable; a change applies to notes scheduled afterwards.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `pitchFilter`      | Rejects the pitches that stay silent: a note whose `pitch` it returns false for is not scheduled (no note-on, no note-off), as with `transform` returning `null`. Writable; a change applies to notes scheduled afterwards, so a clock `refresh()` makes it apply to the look-ahead. Null plays every note.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `notes`            | Every note, sorted by `start` then `pitch`, frozen. Tracked; replaced in one write per commit. Read it in an `effect`, a `computed` or `useValue`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `messages`         | Controller, pitch-bend, program-change and pressure messages sent with the notes. Tracked; replaced by `setMessages`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `revision`         | Increments once per commit (`edit`, `setNotes`); a view that re-renders on it renders once per edit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `setNotes()`       | Replaces every note in one commit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `edit()`           | Changes notes in one commit: `recipe` mutates a draft array (change fields, push, splice). A pushed note needs only `pitch`, `velocity`, `start` and `duration`: `id` is generated and `channel` defaults to 0. A looping clip keeps the notes of the pass playing and plays the edit from the next pass; a clip that does not loop, or is not playing, uses it from the next window (one already scheduled keeps its notes); a note already sounding plays to its end.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `setMessages()`    | Replaces the messages in one write. Each is `{ beat, data }`: `beat` counts from the start of a pass (the launch, or a loop's wrap) and `data` is one channel message with status 0xA0 (poly pressure), 0xB0 (controller), 0xC0 (program change), 0xD0 or 0xE0 (bend). A note message throws: notes are `notes`. A message at `beat` equal to the loop length plays at the wrap. Takes effect from the next window. An instrument without `scheduleMidi` ignores them; the notes play as before. At one time the clip sends note-offs, then program changes, then controllers, bend and pressure, then note-ons, so a note sounds with the program and controllers of its beat. When the clip stops, is replaced, or the transport stops, pauses or seeks, each controller it moved off rest is put back at that time (sustain 0, bend centre, mod wheel 0, volume 100, pan 64, expression 127, pressure 0), unless a later clip has taken that controller over. `transform` does not touch messages. A window that begins a run mid-content (the first window of a clip, and the first after a seek) chases the position: it sends the latest message of each controller, bend, pressure and program before it (a looping clip counts the previous pass too; a bank select comes before its program change; see `chaseMessages`), then puts back the performance controllers the clip moved that nothing at the position sets. A controller the instrument already holds at that value is not sent again. A message still ahead at a stop or seek is withdrawn. Only the controllers of `controllerRestValue` rest; every other controller keeps the value it was last given. An instrument whose `scheduleMidi` throws loses that one message: the clip keeps scheduling and reports the first error once with `console.error("MidiClip message failed:", error)`. |
| `setWriteGuard()`  | Lets an owner veto note writes: `guard` runs before every `edit` and `setNotes` (before the recipe), and a throw there leaves the notes unchanged. Pass `null` to remove it. Returns the guard it replaced, so a caller that installs one for a while can put the previous one back.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `schedule()`       | Clock scheduler contract, called by `clock.attach(clip)` or a ClipLauncher; applications do not call it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `reset()`          | Clock scheduler contract: sends the note-off of every note-on already sent, at `max(now, its start)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `transport()`      | Clock scheduler contract: a tempo change re-queues the look-ahead so notes not yet played are re-timed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `attached()`       | Clock scheduler contract, called by `clock.attach(clip)` or a ClipLauncher; applications do not call it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `dispose()`        | Releases the notes already sent (see the class note) and detaches from every transport. Safe to call twice; also `[Symbol.dispose]`. Writes after dispose throw `MidiClip is disposed.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `[Symbol.dispose]` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

```typescript fragment: generated from the declarations
interface MidiClipOptions {
  messages?: readonly ClipMessage[];
  transform?: NoteTransform;
  seed?: number;
  instrument?: Instrument;
  pitchFilter?: (pitch: number) => boolean;
  loop?: boolean;
  length?: ClipLength;
  signal?: AbortSignal;
}
```

| Member        | What it does                                                                                                                                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `messages`    | Controller, pitch-bend, program-change and pressure messages that play with the notes: each is sent to `instrument.scheduleMidi` at its beat, and a looping clip repeats them every pass. Default none. See `setMessages`.                           |
| `transform`   | Adjust or drop each note just before it is scheduled: move `beat` (tempo-locked) or `when` (ms), change `velocity` or `durationBeats`, or return `null`. The same shape as `StepSequencer`'s `transform`. A moved note never outlives its loop pass. |
| `seed`        | Seeds `transform`'s `random`. Default 0.                                                                                                                                                                                                             |
| `instrument`  | Where the notes play. Assignable later through `clip.instrument`.                                                                                                                                                                                    |
| `pitchFilter` | Silence the notes whose `pitch` it rejects: asked as each note is scheduled, so a change applies to notes scheduled afterwards. Assignable later through `clip.pitchFilter`. Default none.                                                           |
| `loop`        | Repeat every `length` while attached to a clock directly (`clock.attach(clip)`). Default false. In a ClipLauncher only the launcher clip's `loop` and `length` apply and this is ignored.                                                            |
| `length`      | Where a loop wraps when attached to a clock directly. Default: the end of the last note, rounded up to a whole bar. In a ClipLauncher the launcher clip's `length` applies and this is ignored.                                                      |
| `signal`      | Aborting the signal calls `dispose()`.                                                                                                                                                                                                               |

A message other than a note, at a beat from the start of a pass: a controller (sustain, mod wheel), pitch bend, program change or pressure.

```typescript fragment: generated from the declarations
type ClipMessage = Readonly<{
  beat: number;
  data: Uint8Array;
}>;
```

| Member | What it does                                                                      |
| ------ | --------------------------------------------------------------------------------- |
| `beat` | Clip-relative event position in quarter-note beats.                               |
| `data` | Raw MIDI wire bytes; velocity bytes are normalized when converted into note data. |

Returns the note to play, or `null` to drop it. `random(key?)` is in [0, 1) and fixed by `seed`, the note's id and `key`, so every pass and every re-queue draws the same numbers; mix `note.loop` into the key to vary by pass.

```typescript fragment: generated from the declarations
type NoteTransform = (note: NoteHit, random: Random) => NoteHit | null;
```

One note as `transform` sees it, in beats and seconds. `when` and `duration` follow `beat` and `durationBeats` through the transport's timing.

```typescript fragment: generated from the declarations
type NoteHit = Readonly<{
  id: string;
  pitch: number;
  channel: number;
  velocity: number;
  beat: number;
  durationBeats: number;
  when: number;
  duration: number;
  loop: number;
}>;
```

| Member          | What it does                                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | Stable note identifier, preserved across edits and transformed playback.                                                                                       |
| `pitch`         | Read-only: a changed `pitch` or `channel` is ignored.                                                                                                          |
| `channel`       | Zero-based MIDI channel, 0..15.                                                                                                                                |
| `velocity`      | 0..1.                                                                                                                                                          |
| `beat`          | Beat position in the transport's beats (the loop pass's start plus the note's `start`); move it to shift the note and stay on the grid when the tempo changes. |
| `durationBeats` | Length in beats; change it to resize the note tempo-locked.                                                                                                    |
| `when`          | Audio-context seconds; move it for millisecond nudges.                                                                                                         |
| `duration`      | Seconds.                                                                                                                                                       |
| `loop`          | The loop pass the note plays in (0 when the clip does not loop).                                                                                               |

A clip length in beats, or a note value of the clock's meter: "2m" two bars (counted from beat 0 through the clock's signature changes), "4n" one beat.

```typescript fragment: generated from the declarations
type ClipLength = number | `${number}m` | `${number}n`;
```

<!-- /api -->

### Controllers and MPE

<!-- api: midi controllerRestValue controllerRestOf chaseMessages mpeEvents MpeEvent MpeTiming validateNote sliceExpression -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/midi. Edit the JSDoc in packages/midi/src, not this block. -->

The value a performance controller rests at when nothing drives it: 8192 for pitch bend (centre), 0 for channel and poly pressure, and for a channel controller the entry of the curated list: 0 for modulation (1), breath (2), foot (4) and the pedals (64 to 69), 100 for volume (7), 64 for balance (8), pan (10) and the sound controllers 71 to 74, 127 for expression (11). Undefined for every other controller (bank select, data entry, RPN and NRPN selectors, ...), which is never reset, and for `programChange`, which has no rest.

```typescript fragment: generated from the declarations
function controllerRestValue(expression: RestExpression, controller: number): number | undefined;
```

What a channel message moves: a key for the controller it belongs to, the message that puts it back at rest, and whether it already is one. Undefined for notes, program changes, channel-mode messages and every controller without a rest value (see `controllerRestValue`).

```typescript fragment: generated from the declarations
function restOf(data: Uint8Array | readonly number[]):
  | {
      key: string;
      rest: Uint8Array;
      atRest: boolean;
    }
  | undefined;
```

The state a position needs: of `events` (`beat` and raw channel `data`, in play order), the latest message for each `controllerStateKey` that comes before beat `before` (exclusive), ordered as they were played, so a bank select still comes before the program change it belongs to. Notes and channel-mode messages are ignored. Of two messages at one beat the later one in the list wins. A message at `before` itself is not included: playback sends it on time. Sending the result puts a device where the song would have left it, from a start, a seek or a loop wrap, without replaying the messages in between.

```typescript fragment: generated from the declarations
function chaseMessages<
  T extends {
    beat: number;
    data: Uint8Array | readonly number[];
  },
>(events: Iterable<T>, before: number): T[];
```

Turns `events`, one track's messages on a beat axis, into MPE output: each note-on that has `expressive` and a `noteId` is replaced by the messages that start it on its own channel from the pool 2-16 (the bend-range setup, a bend for `detune` plus the pitch curve's first value, the note-on, then a bend every 10 ms along the pitch curve; a timbre curve goes as controller 74 the same way), and the note-off of that `noteId` goes to the same channel. When any of `events` has a timbre curve, every expressive note without one sends controller 74 at 0 before its note-on; when none has, none sends it. Channels are allocated across all of `events` in the order the notes start (ties keep input order), so overlapping notes get different channels; `expressive.expression.gain` is not sent. Bend times are computed in seconds (`timing.beatToSeconds` of the note's beats) and mapped back with `timing.secondsToBeat`. Returns the result sorted by beat, equal beats in input order. Setup messages carry `mpeSetup: true`. When no event is expressive, returns `events` itself, unchanged. A note whose note-off is missing ends at its start. Other messages pass through.

```typescript fragment: generated from the declarations
function mpeEvents(events: readonly MpeEvent[], timing: MpeTiming): readonly MpeEvent[];
```

One message of a track's arrangement, placed on a beat axis. `mpeEvents` takes and returns these.

```typescript fragment: generated from the declarations
type MpeEvent = Readonly<{
  beat: number;
  data: Uint8Array;
  noteId?: string;
  mpeSetup?: true;
  expressive?: Readonly<{
    detune: number;
    expression?: HitExpression;
  }>;
}>;
```

| Member       | What it does                                                                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beat`       | Beats on the caller's axis (for example quarter notes from the song's start).                                                                            |
| `data`       | MIDI wire bytes.                                                                                                                                         |
| `noteId`     | The note a note-on or note-off belongs to; a note-off is paired with its note-on by this id.                                                             |
| `mpeSetup`   | True on the messages that set an MPE channel's bend range (RPN 0). A caller that starts playing mid-song sends these again for a channel already in use. |
| `expressive` | On the note-on of a note with detune or expression: its cents and curves, times in seconds from the note's start.                                        |

The two-way mapping between a caller's beats and seconds that `mpeEvents` needs (a tempo map).

```typescript fragment: generated from the declarations
type MpeTiming = Readonly<{
  beatToSeconds(beat: number): number;
  secondsToBeat(seconds: number): number;
}>;
```

| Member          | What it does                                                   |
| --------------- | -------------------------------------------------------------- |
| `beatToSeconds` | Seconds at a beat.                                             |
| `secondsToBeat` | The beat at a time in seconds; the inverse of `beatToSeconds`. |

Why `note` cannot be a note, or `undefined` when it can: the first failed rule as a short message with no prefix (for example `"pitch must be an integer 0-127"`). Checks the same rules as `MidiClip` and `addNotes`, including `detune` and `expression` against the note's `duration`. Never throws.

```typescript fragment: generated from the declarations
function validateNote(note: NoteInit): string | undefined;
```

The expression of the part of a note from `offset` to `offset + length`: what a cut or trimmed note keeps, with the curve value inserted at the new start. `undefined` when the note has none.

```typescript fragment: generated from the declarations
function sliceExpression(expression: NoteExpression | undefined, offset: number, length: number): NoteExpression | undefined;
```

<!-- /api -->

### Recording

<!-- api: midi/web MidiRecorder MidiRecordOptions MidiSource -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/midi. Edit the JSDoc in packages/midi/src, not this block. -->

Records one `MidiSource`: a Web MIDI input, or a `MidiKeyboard` (every input and the on-screen keys). Note-on with velocity 0 counts as note-off; each message's Web MIDI timestamp (performance.now() based) is mapped onto the AudioContext clock. It is also a clock scheduler: `clock.attach(recorder)` lets `record({ quantize, length })` start on a bar line and run for bars, like `AudioRecorder`. The app obtains permission, chooses the device and resumes the context; the recorder adds its own `midimessage` listener and makes no sound. It makes repeated takes, one per `record()`. Sustain pedal messages stay in the take's `events` and do not lengthen notes. The timestamp mapping is an estimate, not sample-accurate input timing or a device-latency correction; calibrate any monitor offset when placing the take.

```typescript fragment: generated from the declarations
class MidiRecorder {
  readonly context: AudioContext;
  readonly input: MidiSource;
  readonly cells: Readonly<{
    state: ReadonlyCell<MidiRecorderState>;
    startsAt: ReadonlyCell<number | null>;
    startedAt: ReadonlyCell<number | null>;
  }>;
  constructor(
    context: AudioContext,
    input: MidiSource,
    options?: {
      signal?: AbortSignal;
    },
  );
  schedule(): void;
  reset(reason: RecorderResetReason): void;
  attached(handle: RecorderTransport): () => void;
  record(options?: MidiRecordOptions): Promise<MidiTake>;
  stop(options?: { when?: number }): Promise<MidiTake>;
  cancel(): void;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `context`          | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `input`            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `cells`            | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `schedule()`       | Clock scheduler contract, called by `clock.attach(recorder)`; a recorder schedules nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `reset()`          | Clock scheduler contract: leaving the transport (stop, pause, seek, detach) while a take is armed, quantized or scheduled with `when`, cancels it (`record()` rejects with `AbortError`); a take already recording continues. A take that is running or armed when the transport stops, pauses, seeks or restarts keeps the beat mapping the clock had until then, so closing it later (`stop()`) still reports the beats it was played at and its real length.                                                                                                                                                                        |
| `attached()`       | Clock scheduler contract, called by `clock.attach(recorder)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `record()`         | Records one take and resolves with it after it ends, at `length` or at `stop()`. A quantized start waits for the clock's next boundary, and the take reports it as `startBeat`. While the recorder is attached to a clock, a take that is armed but has not started (a `quantize` boundary or a future `when` ahead) is cancelled when the clock stops, pauses, seeks or the recorder detaches, rejecting with `AbortError`; a running take is not affected. With `quantize` (or a note-value `length`) it rejects with `InvalidStateError` when the recorder is not attached to a Clock or, for `quantize`, the clock is not playing. |
| `stop()`           | Ends the current take at `when` (default now) and resolves it, the same take `record()` resolves; `cancel()` instead discards it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `cancel()`         | Discards the active take and rejects its `record()` with `AbortError` (use `stop()` to end it early and keep what was captured).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `dispose()`        | Cancels an active take and releases the input. Safe to call twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `[Symbol.dispose]` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

```typescript fragment: generated from the declarations
interface MidiRecordOptions {
  when?: number;
  quantize?: Quantize;
  length?: number | NoteLength;
  signal?: AbortSignal;
}
```

| Member     | What it does                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `when`     | Absolute AudioContext seconds the take starts at (`clock.timeline.beatToTime(beat)` for a beat); a past time starts now, as audible (a notes played just after `record()` count). Default: now. Not with `quantize`.                                                                                                                                                        |
| `quantize` | Start at the next boundary of the attached, playing clock (`"1m"` the next bar line); a call exactly on a boundary starts there, not on the next one, otherwise the first boundary at least 50 ms ahead. Default `"none"`. `record()` rejects with `InvalidStateError` when the recorder is not attached to a Clock (`clock.attach(recorder)`) or the clock is not playing. |
| `length`   | Take length: seconds, or a note value from the start (`"4m"` four bars at the clock's tempo, which needs the playing clock). Default: until `stop()`.                                                                                                                                                                                                                       |
| `signal`   | Aborting discards the take and rejects `record()` with `AbortError`, like `cancel()`.                                                                                                                                                                                                                                                                                       |

Anything that emits `midimessage` events: a `MIDIInput`, a `MidiInputs`, or a `MidiKeyboard` (which re-emits hardware messages and its own `press`, `release` and `setSustain`). A `MidiRecorder` records from one.

```typescript fragment: generated from the declarations
interface MidiSource {
  addEventListener(type: "midimessage", listener: EventListener): void;
  removeEventListener(type: "midimessage", listener: EventListener): void;
}
```

| Member                  | What it does                                                                       |
| ----------------------- | ---------------------------------------------------------------------------------- |
| `addEventListener()`    | Subscribes to raw midimessage events using the browser EventTarget contract.       |
| `removeEventListener()` | Removes the same midimessage listener previously registered with addEventListener. |

<!-- /api -->

<!-- api: midi MidiTake MidiTakeEvent compileMidiPlaybackEvents MidiPlaybackSource MidiPlaybackSourceEvent MidiPlaybackEvent -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/midi. Edit the JSDoc in packages/midi/src, not this block. -->

One recorded take.

```typescript fragment: generated from the declarations
type MidiTake = Readonly<{
  notes: readonly MidiNote[];
  duration: number;
  startBeat: number | null;
  startTime: number;
  endTime: number;
  events: readonly MidiTakeEvent[];
}>;
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `notes`     | Notes in beats from the take's start (at the clock's tempo; 120 BPM when no clock is attached), velocity 0..1. Overlapping note-ons of one channel and pitch pair with note-offs first in, first out; a note-off with no note-on yields no note. Notes still held at the end are closed there; anything played before the start or after the end is left out. Ready for `new MidiClip(take.notes)`. |
| `duration`  | Take length in beats.                                                                                                                                                                                                                                                                                                                                                                               |
| `startBeat` | The clock beat at `startTime` when the recorder was attached to a playing clock at the start, else null.                                                                                                                                                                                                                                                                                            |
| `startTime` | AudioContext seconds of the take's start.                                                                                                                                                                                                                                                                                                                                                           |
| `endTime`   | AudioContext seconds of the take's end.                                                                                                                                                                                                                                                                                                                                                             |
| `events`    | Every other accepted message (controllers, pitch bend, program change) with its beat from the take's start.                                                                                                                                                                                                                                                                                         |

A message other than a note, at a beat from the take's start.

```typescript fragment: generated from the declarations
type MidiTakeEvent = Readonly<{
  beat: number;
  data: Uint8Array;
}>;
```

| Member | What it does                                                                            |
| ------ | --------------------------------------------------------------------------------------- |
| `beat` | Take event position in quarter-note beats.                                              |
| `data` | Raw non-note MIDI message bytes, including controllers, pitch bend and program changes. |

Use the current note snapshot for note bytes/beats and the recorded take for other messages (velocity 0..1 becomes a 1-127 data byte). Original same-time order follows the source event array; newly inserted note endpoints follow it. This does not schedule audio, apply pedal semantics, or place a clip on a transport. `source.events` holds only the non-note messages of a take, so a control message recorded at the same instant as a note release comes first. A source event that is a note-on must carry a `noteId`. Recompile after an edit and do not replay the raw events beside the result. Playing notes through `MidiClip` needs no compile step; use this only when controllers must follow edited notes.

```typescript fragment: generated from the declarations
function compileMidiPlaybackEvents(source: MidiPlaybackSource, sequence: MidiData): readonly MidiPlaybackEvent[];
```

```typescript fragment: generated from the declarations
type MidiPlaybackSource = Readonly<{
  events: readonly MidiPlaybackSourceEvent[];
}>;
```

| Member   | What it does                                                              |
| -------- | ------------------------------------------------------------------------- |
| `events` | Source messages in quarter-note beats; an empty list schedules no events. |

A message captured with a take: a beat from the take's start, MIDI bytes and, for a note message, the note it belongs to.

```typescript fragment: generated from the declarations
type MidiPlaybackSourceEvent = Readonly<{
  beat: number;
  data: Uint8Array;
  noteId?: string;
}>;
```

| Member   | What it does                                                                 |
| -------- | ---------------------------------------------------------------------------- |
| `beat`   | Source event position in quarter-note beats.                                 |
| `data`   | Raw MIDI message bytes; wire velocity is converted at the playback boundary. |
| `noteId` | Optional stable note identity for pairing note-on and note-off events.       |

```typescript fragment: generated from the declarations
type MidiPlaybackEvent = Readonly<{
  beat: number;
  data: Uint8Array;
  noteId?: string;
  expressive?: Readonly<{
    detune: number;
    expression?: NoteExpression;
  }>;
}>;
```

| Member       | What it does                                                                                                                                              |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beat`       | Beats from the source start.                                                                                                                              |
| `data`       | MIDI bytes. A caller sending to an external device may use these directly.                                                                                |
| `noteId`     | Stable voice identity for matched notes; absent for retained control messages.                                                                            |
| `expressive` | On a note-on of a note with `detune` or `expression`: the cents and curves, in the note's own beats. Absent for a plain note and for every other message. |

<!-- /api -->

### Live input

<!-- api: midi/web MidiKeyboard MidiKeyboardOptions MidiInputs MidiInputsOptions MidiInputMessageEvent -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/midi. Edit the JSDoc in packages/midi/src, not this block. -->

Plays every Web MIDI input live into an instrument: note-on (velocity / 127), note-off and note-on with velocity 0 on any channel; other messages are ignored except the sustain pedal. `press`, `release` and `setSustain` are the same path for on-screen keys. Inputs plugged in later join; unplugging an input releases the notes it held or sustained; `dispose()` releases every note. It is also a `MidiSource`: a recorder can record every input and the on-screen keys at once; each re-emitted `midimessage` event carries `input` (the `MIDIInput`, or `null` for an on-screen key). The inputs are managed by a `MidiInputs`; use that directly when no instrument should sound.

```typescript fragment: generated from the declarations
class MidiKeyboard extends EventTarget implements MidiSource {
  readonly access: MIDIAccess | null;
  readonly inputs: ReadonlyCell<readonly MIDIInput[]>;
  readonly held: ReadonlyCell<readonly number[]>;
  readonly sustain: ReadonlyCell<boolean>;
  static open(context: BaseAudioContext, options: MidiKeyboardOptions): Promise<MidiKeyboard>;
  press(
    note: number,
    options?: Readonly<{
      velocity?: number;
      when?: number;
      channel?: number;
    }>,
  ): void;
  release(note: number, when?: number): void;
  setSustain(down: boolean, when?: number): void;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                       |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access`           | The `MIDIAccess` in use, or null for on-screen keys only.                                                                                                                                                                                                                                                                          |
| `inputs`           | The connected inputs, updated on hot-plug. Empty with `access: null`.                                                                                                                                                                                                                                                              |
| `held`             | Notes sounding now (held or sustained), lowest first.                                                                                                                                                                                                                                                                              |
| `sustain`          | True while a sustain pedal is down.                                                                                                                                                                                                                                                                                                |
| `open()`           | Resolves listening to every input of `access` (default: requests Web MIDI access, call it from a click; `null` is on-screen only). Rejects with the DOMException of `navigator.requestMIDIAccess` (`NotAllowedError`, `NotSupportedError`).                                                                                        |
| `press()`          | Strikes `note` (0-127) like a key on a keyboard (a note the pedal alone is holding is released at `when` first, so a pitch has one voice): `velocity` 0..1 (default 1) on `channel` 0-15 (default 0), sounding at `when` (audio-context seconds, default now). The same path as hardware: `held`, sustain and the recorder see it. |
| `release()`        | Lets go of an on-screen key at `when` (default now), on every channel it was pressed on.                                                                                                                                                                                                                                           |
| `setSustain()`     | Presses (`true`) or lifts the sustain pedal for the on-screen keys, on every channel, at `when` (default now). Ignored with `sustain: false`.                                                                                                                                                                                      |
| `dispose()`        | Releases every held and sustained note, removes the listeners and stops following the inputs. Safe to call twice.                                                                                                                                                                                                                  |
| `[Symbol.dispose]` | —                                                                                                                                                                                                                                                                                                                                  |

```typescript fragment: generated from the declarations
interface MidiKeyboardOptions {
  instrument: Instrument;
  sustain?: boolean;
  access?: MIDIAccess | null;
  signal?: AbortSignal;
}
```

| Member       | What it does                                                                                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instrument` | Where played notes go, at the current audio time (no look-ahead, lowest latency).                                                                                          |
| `sustain`    | Hold released keys while the sustain pedal (CC 64, value >= 64, or `setSustain(true)`) is down. Default true.                                                              |
| `access`     | A `MIDIAccess` you already hold, or `null` for on-screen keys only (no permission prompt). Default: request one with `navigator.requestMIDIAccess()`, which needs a click. |
| `signal`     | Aborting the signal calls `dispose()`.                                                                                                                                     |

Listens to every connected Web MIDI input and re-emits each message as a `midimessage` event that says which input sent it. It decodes nothing and plays nothing: use it for a controller (knobs, faders, pads), and `MidiKeyboard` when the notes should sound. Inputs plugged in later join; unplugged ones are dropped. It is a `MidiSource`, so `new MidiRecorder(context, inputs)` records every input at once.

```typescript fragment: generated from the declarations
class MidiInputs extends EventTarget implements MidiSource {
  readonly access: MIDIAccess | null;
  readonly inputs: ReadonlyCell<readonly MIDIInput[]>;
  static open(options?: MidiInputsOptions): Promise<MidiInputs>;
  addEventListener(type: "midimessage", listener: (event: MidiInputMessageEvent) => void, options?: AddEventListenerOptions | boolean): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean): void;
  removeEventListener(type: "midimessage", listener: (event: MidiInputMessageEvent) => void, options?: EventListenerOptions | boolean): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean): void;
  dispose(): void;
  [Symbol.dispose](): void;
}
```

| Member                  | What it does                                                                                                                                                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access`                | The `MIDIAccess` in use, or null for none.                                                                                                                                                                                                   |
| `inputs`                | The connected inputs, updated on hot-plug. Empty with `access: null`.                                                                                                                                                                        |
| `open()`                | Resolves listening to every input of `access` (default: requests Web MIDI access, call it from a click; `null` listens to nothing). Rejects with the DOMException of `navigator.requestMIDIAccess` (`NotAllowedError`, `NotSupportedError`). |
| `addEventListener()`    | Subscribes to `midimessage` events, whose `input` says which `MIDIInput` sent the message.                                                                                                                                                   |
| `removeEventListener()` | Removes a listener added with `addEventListener`.                                                                                                                                                                                            |
| `dispose()`             | Removes the listeners and stops following the inputs; `inputs` becomes empty. Safe to call twice.                                                                                                                                            |
| `[Symbol.dispose]`      | —                                                                                                                                                                                                                                            |

```typescript fragment: generated from the declarations
interface MidiInputsOptions {
  access?: MIDIAccess | null;
  signal?: AbortSignal;
}
```

| Member   | What it does                                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access` | A `MIDIAccess` you already hold, or `null` for no inputs (no permission prompt). Default: request one with `navigator.requestMIDIAccess()`, which needs a click. |
| `signal` | Aborting the signal calls `dispose()`.                                                                                                                           |

The `midimessage` event of a `MidiInputs`: the raw bytes, the Web MIDI timestamp (`performance.now()` based) and the input that sent them.

```typescript fragment: generated from the declarations
interface MidiInputMessageEvent extends Event {
  readonly data: Uint8Array;
  readonly input: MIDIInput | null;
}
```

| Member  | What it does                                                                             |
| ------- | ---------------------------------------------------------------------------------------- |
| `data`  | The raw message: status byte first, as sent by the device.                               |
| `input` | The input the message came from; `null` when a `MidiKeyboard` re-emits an on-screen key. |

<!-- /api -->

### Control signals

<!-- api: midi/web MidiToCv MidiToCvOptions MidiToCvScale MidiToCvNote -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/midi. Edit the JSDoc in packages/midi/src, not this block. -->

A module that plays notes into control signals and is an `Instrument`: `MidiKeyboard`, a `MidiClip` or a DAW track can play into it. Outputs (jacks): `pitch`, `gate`, `velocity`, `trig` and `timbre` carry one channel per voice (`voices` of the instance); `bend`, `mod`, `ccA` and `ccB` are mono. `pitch` is 1 per octave with 0 at C4 (MIDI note 60) and `velocity` stays where it was after the gate falls; `ccA` and `ccB` follow the controllers numbered by the `ccA` and `ccB` params (default 74 and 71); `gate` is 0 or 1; `velocity` is 0 to 1; `trig` is 1 for 5 ms at every new note; `bend` is the wheel position times the `bend` param (semitones), in octaves; `mod`, `ccA` and `ccB` are 0 to 1. `options.scale` multiplies each, for a rack with another convention. A note's own `detune` and `expression` (`appliesExpression` is true, so a `MidiClip` hands them to `noteOn`) move only the voice that plays it: `pitch` is the key (with its glide) plus `detune` and the pitch curve, `velocity` is the velocity times the gain curve, and `timbre` is the timbre curve (0 without one). `bend`, `mod`, `ccA` and `ccB` are shared by all voices and no note's curves move them. The curves belong to the strike a voice gives the pitch and velocity of, and count from that strike's start (from the call, for a `when` in the past). A later strike on the voice replaces them when its own pitch arrives; with one active voice, going back to a held note goes on with that note's curves where they are by then, and `velocity` keeps the released note's velocity times the held note's gain. Curves run on through the release, also while the sustain pedal holds the note, and hold their last value. The `voices` param (1 to 16, default 16) is how many of the instance's voices (`options.voices`) are live, changeable while it plays: it sets `activeVoices`, so a rack's patch can state it and a knob can move it; a value above the instance's voices means all of them. Allocation follows the event time (`when`), not the order of the calls: a note goes to the lowest voice whose gate is low at its `when` (a voice in its release tail counts as free), given the notes and note-offs scheduled so far. A note and its note-off may be scheduled together, and a chord scheduled ahead gets one voice per note. When every voice is held at `when` the voice struck longest ago is stolen, and its gate drops for about 4 ms so an envelope retriggers. A note already sounding at `when` is struck again on its own voice, also when the two differ in `detune`. A voice that already has a note scheduled after `when` is used only when no other voice is free; the later note then steals it. A note keeps the voice it was given, whatever is scheduled afterwards. Only the first `activeVoices` voices are used. With one active voice the notes stack, last note priority: releasing the top note returns to the one below it, gate held. `noteOn` returns a `MidiToCvNote`: its `cancel()` retracts a note that has not started (see `MidiToCvNote`), so an app that schedules ahead can take back a late edit. The sustain pedal (controller 64, through `scheduleMidi`) holds the notes released while it is down, by event time; `MidiKeyboard` holds them itself and never sends the controller on.

```typescript fragment: generated from the declarations
class MidiToCv extends Base implements Instrument {
  readonly appliesExpression = true;
  readonly voiceNotes: ReadonlyCell<readonly number[]>;
  constructor(context: BaseAudioContext, options?: MidiToCvOptions);
  noteOn(
    note: number,
    options?: Readonly<{
      velocity?: number;
      when?: number;
      channel?: number;
      detune?: number;
      expression?: HitExpression;
    }>,
  ): MidiToCvNote;
  noteOff(note: number, when?: number, since?: number): void;
  allNotesOff(when?: number): void;
  scheduleMidi(data: Uint8Array, when: number): void;
  get activeVoices(): number;
  set activeVoices(n: number);
  dispose(): void;
}
```

| Member              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appliesExpression` | `noteOn` applies `detune` and `expression` to the voice that plays the note, so a `MidiClip` hands them over instead of sending MPE messages.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `voiceNotes`        | The note each voice plays once every note-on and note-off scheduled so far has happened, -1 for a free voice. Tracked.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `noteOn()`          | Strikes `note` (0-127) at `options.when` (default now) with `options.velocity` 0..1 (default 1); returns a `MidiToCvNote`: the voice it went to (0-based) and a `cancel()` that retracts it before it starts. The voice is chosen for `when` (see the class), not for the moment of the call. `options.detune` (cents) and `options.expression` (curves in seconds from `when`: `pitch` in cents on top of `detune`, `gain` a multiplier of the velocity, `timbre` 0 to 1) move this note's voice only, for as long as this strike speaks on it (see the class). A `detune` or a point that is not finite, or a point before 0, throws and changes nothing. |
| `noteOff()`         | Releases `note` at `when` (default now): the note-on of it that sounds then, given the notes scheduled so far; one scheduled after this call keeps sounding. `since` is when the note-on this release answers started: a voice that began later (the same pitch struck again by another source) keeps sounding. While the sustain pedal is down at `when` the release waits for the pedal.                                                                                                                                                                                                                                                                  |
| `allNotesOff()`     | Releases every voice at `when` (default now) and forgets the pedal's held notes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `scheduleMidi()`    | One raw MIDI message at audio-context time `when`: note on and off, pitch bend (the `bend` output), the mod wheel (controller 1), the two controllers numbered by the `ccA` and `ccB` params, the sustain pedal (64), all sound off (120) and all notes off (123). Other messages are ignored.                                                                                                                                                                                                                                                                                                                                                              |
| `activeVoices`      | How many voices are live (see `Module.activeVoices`); lowering it releases the voices above the new limit now.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `dispose()`         | Stops the sources, releases the jacks and leaves the engine. Safe to call twice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `params.voices`     | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `params.glide`      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `params.bend`       | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `params.ccA`        | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `params.ccB`        | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Options of `new MidiToCv(context, options)`: the module options plus the output scale.

```typescript fragment: generated from the declarations
interface MidiToCvOptions extends ModuleOptions<MidiToCvParams> {
  scale?: MidiToCvScale;
}
```

| Member  | What it does                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `scale` | The sample value of one unit on each output, for a rack whose cables use another convention than 1 per octave and 0 or 1 gates. |

The sample value of one unit on each output of a `MidiToCv`; every entry defaults to 1.

```typescript fragment: generated from the declarations
interface MidiToCvScale {
  pitch?: number;
  gate?: number;
  velocity?: number;
  timbre?: number;
  trig?: number;
  bend?: number;
  mod?: number;
  cc?: number;
}
```

| Member     | What it does                                        |
| ---------- | --------------------------------------------------- |
| `pitch`    | One octave on `pitch` (default 1).                  |
| `gate`     | A high `gate` (default 1).                          |
| `velocity` | A velocity of 1 on `velocity` (default 1).          |
| `timbre`   | A timbre of 1 on `timbre` (default 1).              |
| `trig`     | A high `trig` (default 1).                          |
| `bend`     | One octave on `bend` (default 1).                   |
| `mod`      | A fully raised `mod` (default 1).                   |
| `cc`       | A controller at 127 on `ccA` and `ccB` (default 1). |

The note event `MidiToCv.noteOn` returns: a `CancellableEvent` that also names the voice the note went to. `cancel(time?)` retracts a note that has not started yet (its start is at or after `time`, default now, and after now), with its pending note-off, and hands back the voice and any note it cut short. A note that has started is not retracted: cancelling it does nothing, and `noteOff` ends it. `onEnded` listeners are called when the note is retracted.

```typescript fragment: generated from the declarations
interface MidiToCvNote extends CancellableEvent {
  readonly voice: number;
}
```

| Member  | What it does                          |
| ------- | ------------------------------------- |
| `voice` | The voice the note went to (0-based). |

<!-- /api -->

### MIDI files

<!-- api: midi parseMidi ParsedMidi ParsedMidiTrack writeMidi WriteMidiInput MidiWriteTrack midiGrid visibleMidiNotes -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/midi. Edit the JSDoc in packages/midi/src, not this block. -->

Parses a standard MIDI file (format 0 or 1, PPQ division). Notes are in beats and velocity 0..1; the file's own tempo is not applied, so the notes follow the transport. To follow the file's tempo, set the transport tempo from `tempos[0].bpm` yourself. Format 2 and SMPTE division are rejected. A note-on with velocity 0 is a note-off; overlapping notes of one track, channel and pitch pair first in, first out; an unmatched note-off is ignored and an unclosed note-on ends at the file's end. `tracks` keeps each track's name, notes and non-note channel messages; sysex, text and key signatures are dropped. Running status and Latin-1 or UTF-8 track names are read. Fetching a URL or reading a File is the caller's job. Throws `Invalid MIDI file.` on malformed bytes.

```typescript fragment: generated from the declarations
function parseMidi(input: ArrayBuffer | Uint8Array): ParsedMidi;
```

A standard MIDI file.

```typescript fragment: generated from the declarations
type ParsedMidi = Readonly<{
  notes: readonly MidiNote[];
  duration: number;
  ppq: number;
  tempos: readonly Readonly<{
    beat: number;
    bpm: number;
  }>[];
  signatures: readonly Readonly<{
    beat: number;
    numerator: number;
    denominator: number;
  }>[];
  tracks: readonly ParsedMidiTrack[];
}>;
```

| Member       | What it does                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `notes`      | Every note of every track, in beats from the file's start (ticks / ppq): the file's own tempo is not applied, so the notes follow the transport. |
| `duration`   | Beats to the end of the last note or end-of-track.                                                                                               |
| `ppq`        | Ticks per quarter note.                                                                                                                          |
| `tempos`     | The file's tempo map, for display: BPM from a beat on.                                                                                           |
| `signatures` | The file's time signatures from a beat on.                                                                                                       |
| `tracks`     | Every track chunk in file order, each with its name, notes and non-note channel messages.                                                        |

One track chunk of a standard MIDI file.

```typescript fragment: generated from the declarations
type ParsedMidiTrack = Readonly<{
  index: number;
  name?: string;
  notes: readonly MidiNote[];
  events: readonly MidiFileEvent[];
  end: number;
}>;
```

| Member   | What it does                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------ |
| `index`  | Position of the chunk in the file (0 is the first, often a tempo-only conductor track).                |
| `name`   | The track-name meta event; absent when the track has none.                                             |
| `notes`  | This track's notes (the same objects as in `ParsedMidi.notes`), channels kept.                         |
| `events` | This track's controller, pitch-bend, program-change and pressure messages as raw bytes, in file order. |
| `end`    | Beats to this track's end-of-track.                                                                    |

Encodes a Standard MIDI File, format 1: a conductor track (title, tempo steps, time signatures) followed by one chunk per entry of `tracks`. Beats become ticks by rounding at `ppq`. At one tick note-offs come first, then other messages, then note-ons, so a note that ends where the next starts stays two notes. Throws `writeMidi ...` RangeErrors on values a file cannot hold. Only the semitone `pitch` is written: `detune` and `expression` are not. Pure bytes: saving them is the caller's job.

```typescript fragment: generated from the declarations
function writeMidi(input: WriteMidiInput): Uint8Array<ArrayBuffer>;
```

```typescript fragment: generated from the declarations
type WriteMidiInput = Readonly<{
  ppq?: number;
  tempos?: readonly Readonly<{
    beat: number;
    bpm: number;
  }>[];
  signatures?: readonly Readonly<{
    beat: number;
    numerator: number;
    denominator: number;
  }>[];
  title?: string;
  tracks: readonly MidiWriteTrack[];
  runningStatus?: boolean;
}>;
```

| Member          | What it does                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `ppq`           | Ticks per quarter note, integer 1..32767. Default 960.                                                                   |
| `tempos`        | Tempo steps from a beat on; one at beat 0 sets the starting tempo (default 120 BPM).                                     |
| `signatures`    | Time signatures from a beat on; one at beat 0 sets the first (default 4/4). The denominator is a power of two up to 128. |
| `title`         | Name of the conductor track (the first chunk, which carries tempo and meter).                                            |
| `tracks`        | Tracks written in input order; each track retains its own messages and notes.                                            |
| `runningStatus` | Omit repeated status bytes. Default false.                                                                               |

One track chunk to write.

```typescript fragment: generated from the declarations
type MidiWriteTrack = Readonly<{
  name?: string;
  notes?: readonly NoteInit[];
  events?: readonly MidiFileEvent[];
  end?: number;
}>;
```

| Member   | What it does                                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`   | Written as the track-name meta event.                                                                                                                   |
| `notes`  | Notes in beats (velocity 0..1). A note shorter than one tick is written one tick long; a note with velocity 0 is skipped.                               |
| `events` | Raw channel messages in beats: note on/off, controllers, pitch bend, program change, pressure. Status 0x80-0xEF with its data bytes, no running status. |
| `end`    | Beats where the track ends (its end-of-track meta event); default the last event. A later value keeps trailing silence.                                 |

Denominator-beat (`beats`) and bar (`downbeats`) positions, in beats from the file's start up to its end. Beats follow each time signature's denominator, and a signature change starts a new bar. Throws `RangeError` for more than 100,000 points.

```typescript fragment: generated from the declarations
function midiGrid(data: ParsedMidi): Readonly<{
  beats: readonly number[];
  downbeats: readonly number[];
}>;
```

The notes that intersect the inclusive beat interval `range`, including a sustained note that starts before it, for display. `pitches` limits the result to `{ low, high }`, inclusive. Notes must be sorted by start and immutable.

```typescript fragment: generated from the declarations
function visibleMidiNotes(
  notes: readonly MidiNote[],
  range: MidiRange,
  pitches?: Readonly<{
    low: number;
    high: number;
  }>,
): readonly MidiNote[];
```

<!-- /api -->

### Piano roll

<!-- api: widgets/piano-roll PianoRollOptions PianoRollHandle PianoRollNoteEdit PianoRollNewNote PianoRollRenderFrame PianoRollLayoutFrame PianoRollControls -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

```typescript fragment: generated from the declarations
type PianoRollOptions = {
  model: PianoRollModel;
  label?: string;
  pitches?: PitchRange;
  grid?: Readonly<{
    beats: readonly number[];
    downbeats: readonly number[];
  }>;
  snap?: SnapMode;
  renderer?: PianoRollRenderer;
  layout?: PianoRollLayout;
  onNoteEdit?: (edit: PianoRollNoteEdit) => void;
  onNoteAdd?: (note: PianoRollNewNote) => void;
  onNoteDelete?: (note: MidiNote) => void;
  velocityLane?: boolean;
  onNoteClick?: (note: MidiNote) => void;
  onCommit?: (commit: SelectionCommit) => void;
};
```

| Member         | What it does                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `model`        | Borrowed note/selection model; widget edits are committed through caller callbacks.                                                   |
| `label`        | Accessible editor caption; defaults to "Piano roll".                                                                                  |
| `pitches`      | Inclusive MIDI-note bounds; defaults to the content span expanded to at least 46..74 and clamped to 0..127.                           |
| `grid`         | Optional quarter-note beat and downbeat positions; omitted means no supplied grid lines.                                              |
| `snap`         | Initial gesture-snapping rule; defaults to "off".                                                                                     |
| `renderer`     | Optional drawing factory; omitted to use the built-in note renderer.                                                                  |
| `layout`       | Optional surrounding-controls factory; omitted to use the built-in layout.                                                            |
| `onNoteEdit`   | Enables move/resize gestures. Commit once on release; update the borrowed model here.                                                 |
| `onNoteAdd`    | Enables adding: double-click empty space. Add the note to the borrowed model here.                                                    |
| `onNoteDelete` | Enables deleting: double-click a note, or press Delete or Backspace on the note last clicked. Remove it from the borrowed model here. |
| `velocityLane` | Show a lane under the notes where dragging a bar sets velocity, reported to `onNoteEdit` as kind `"velocity"`. Default false.         |
| `onNoteClick`  | Optional callback after note activation; does not enable editing by itself.                                                           |
| `onCommit`     | Optional callback after selection commit; ranges use quarter-note beats.                                                              |

```typescript fragment: generated from the declarations
interface PianoRollHandle extends PluginTarget<TimeViewPluginContext> {
  readonly error: ReadonlyCell<Error | null>;
  setPlayhead(time: number | null): void;
  setActiveNote(noteId: string | null): void;
  setZoom(factor: number): void;
  scrollTo(time: number): void;
  setPitchRange(pitches: PitchRange): void;
  getViewport(): PianoRollViewport;
  setSnap(mode: SnapMode): void;
  setGrid(
    grid: Readonly<{
      beats: readonly number[];
      downbeats: readonly number[];
    }>,
  ): void;
  dispose(): void;
}
```

| Member            | What it does                                                                                                                                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `error`           | The latest error thrown by `onNoteAdd`, `onNoteEdit` or `onNoteDelete`; null until one throws. The gesture ends normally and the console still logs it. A thrown non-`Error` is wrapped with the value as `cause`. |
| `setPlayhead()`   | Moves the external playhead to `time` in beats, or hides it with null.                                                                                                                                             |
| `setActiveNote()` | Tell the view which note the app has selected, so Delete and a chord's velocity drag act on it.                                                                                                                    |
| `setZoom()`       | Sets a positive dimensionless horizontal zoom factor, with 1 as the base scale.                                                                                                                                    |
| `scrollTo()`      | Scrolls so `time` (beats) is at the left edge of the view.                                                                                                                                                         |
| `setPitchRange()` | Replaces the inclusive visible MIDI-note bounds, within 0..127.                                                                                                                                                    |
| `getViewport()`   | Returns the current viewport; horizontal scale and extent use quarter-note beats.                                                                                                                                  |
| `setSnap()`       | Replaces the gesture-snapping rule; "off" disables snapping.                                                                                                                                                       |
| `setGrid()`       | Replaces quarter-note beat and downbeat grid positions without rebuilding the widget.                                                                                                                              |
| `dispose()`       | Releases resources owned by this attachment or view; safe to call twice.                                                                                                                                           |

One committed gesture. `"velocity"` comes from the velocity lane and changes only `note.velocity`.

```typescript fragment: generated from the declarations
type PianoRollNoteEdit = Readonly<{
  kind: PianoRollEditKind | "velocity";
  previous: MidiNote;
  note: MidiNote;
}>;
```

| Member     | What it does                                                                         |
| ---------- | ------------------------------------------------------------------------------------ |
| `kind`     | Committed edit operation; velocity changes only the normalized strike strength.      |
| `previous` | Note before the gesture, retaining its identifier and quarter-note beat coordinates. |
| `note`     | Note after the gesture, retaining its identifier and normalized 0..1 velocity.       |

A note drawn by the user, in beats with velocity 0..1. It has no `id` until the model adds it.

```typescript fragment: generated from the declarations
type PianoRollNewNote = Readonly<{
  pitch: number;
  start: number;
  duration: number;
  velocity: number;
}>;
```

| Member     | What it does                                |
| ---------- | ------------------------------------------- |
| `pitch`    | MIDI note number, 0..127; 60 is middle C.   |
| `start`    | Inclusive onset in quarter-note beats.      |
| `duration` | Positive note extent in quarter-note beats. |
| `velocity` | Normalized strike strength, 0..1.           |

```typescript fragment: generated from the declarations
type PianoRollRenderFrame = Readonly<{
  notes: readonly MidiNote[];
  width: number;
  height: number;
  duration: number;
  window?: MidiRange;
  pitches: PitchRange;
  viewport: PianoRollViewport;
  timeToX(time: number): number;
  pitchToY(pitch: number): number;
  readonly editable: boolean;
  onNotePointerDown(note: MidiNote, event: PointerEvent, kind?: PianoRollEditKind): void;
  onNoteClick(note: MidiNote): void;
}>;
```

| Member              | What it does                                                                       |
| ------------------- | ---------------------------------------------------------------------------------- |
| `notes`             | Notes to draw, using quarter-note beats and normalized 0..1 velocity.              |
| `width`             | Drawing width in CSS pixels.                                                       |
| `height`            | Drawing height in CSS pixels.                                                      |
| `duration`          | Length of the content in beats.                                                    |
| `window`            | The part of the content that plays, in beats, when the model has one.              |
| `pitches`           | Inclusive visible MIDI-note bounds; notes outside them are not shown.              |
| `viewport`          | Current scroll and scale snapshot; horizontal units are quarter-note beats.        |
| `timeToX`           | Pixel x of `time` in beats.                                                        |
| `pitchToY`          | Maps a MIDI note number to its vertical CSS-pixel coordinate.                      |
| `editable`          | Whether note gestures are enabled by the caller's edit callbacks.                  |
| `onNotePointerDown` | Forward a note press; widget owns capture, preview, snap, cancellation and commit. |
| `onNoteClick`       | Forwards activation of a note; does not itself mutate the borrowed model.          |

```typescript fragment: generated from the declarations
type PianoRollLayoutFrame = Readonly<
  Pick<PianoRollRenderFrame, "duration" | "height" | "pitches" | "viewport" | "pitchToY"> & {
    zoom: number;
    snap: SnapMode;
  }
>;
```

| Member     | What it does                                                                |
| ---------- | --------------------------------------------------------------------------- |
| `duration` | Length of the content in beats.                                             |
| `height`   | Drawing height in CSS pixels.                                               |
| `pitches`  | Inclusive visible MIDI-note bounds; notes outside them are not shown.       |
| `viewport` | Current scroll and scale snapshot; horizontal units are quarter-note beats. |
| `pitchToY` | Maps a MIDI note number to its vertical CSS-pixel coordinate.               |
| `zoom`     | Positive dimensionless horizontal zoom factor; 1 is the base scale.         |
| `snap`     | Current gesture-snapping rule; "off" leaves positions unsnapped.            |

```typescript fragment: generated from the declarations
type PianoRollControls = Pick<PianoRollHandle, "setZoom" | "scrollTo" | "setPitchRange" | "setSnap" | "setGrid">;
```

| Member          | What it does                                                                          |
| --------------- | ------------------------------------------------------------------------------------- |
| `setZoom`       | Sets a positive dimensionless horizontal zoom factor, with 1 as the base scale.       |
| `scrollTo`      | Scrolls so `time` (beats) is at the left edge of the view.                            |
| `setPitchRange` | Replaces the inclusive visible MIDI-note bounds, within 0..127.                       |
| `setSnap`       | Replaces the gesture-snapping rule; "off" disables snapping.                          |
| `setGrid`       | Replaces quarter-note beat and downbeat grid positions without rebuilding the widget. |

<!-- /api -->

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

### `@audiorective/midi/internal`

For the toolkit's own packages only; apps do not import it. It may change without notice.

```text
values: KEY_KERNEL, advance, allNotesOff, heldSince, newKeys, noteOff, noteOn, pickVoice, setPedal, setVoices, settle,
  strikeOn
types: Keys
```

## Common errors

| Message                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Cause and fix                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `Invalid MIDI file.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Invalid or truncated header, track or event, zero PPQ or tempo, or an unsupported signature. Supply intact supported SMF bytes.                                                                                                                                                                                                                                              |
| `writeMidi …` (`ppq must be an integer from 1 to 32767.`, `tempo needs positive BPM.`, `tempo must be between 3.6 and 60000000 BPM.`, `time signature needs …`, `note pitch must be an integer 0-127.`, `note velocity must be 0..1.`, `events need one channel message (status 0x80-0xEF) with 7-bit data bytes.`, `holds at most 65534 tracks.`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | A value a Standard MIDI File cannot hold: fix the input named in the message. Time signatures need an integer numerator 1-255 and a power-of-two denominator up to 128.                                                                                                                                                                                                      |
| `Only MIDI format 0 and 1 are supported.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Type 2 is not supported; convert the file upstream.                                                                                                                                                                                                                                                                                                                          |
| `SMPTE MIDI time division is not supported.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Use a PPQ-based file.                                                                                                                                                                                                                                                                                                                                                        |
| `MIDI grid needs a valid duration and time signatures.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Pass a `ParsedMidi` or an object with a finite non-negative `duration` and positive signatures.                                                                                                                                                                                                                                                                              |
| `MIDI grid exceeds 100000 points.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Use a bounded caller-supplied grid or omit grid generation for very long data.                                                                                                                                                                                                                                                                                               |
| `MIDI needs a note value such as "4n" or "1m", got "…".`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | A `length` or `quantize` string is not `"<n>m"` (bars) or `"<n>n"` (note value). Use `"2m"`, `"4n"`, `"8n"`.                                                                                                                                                                                                                                                                 |
| `MidiClip note pitch must be an integer 0-127.` / `MidiClip note velocity must be 0..1.` / `MidiClip note start must be finite beats >= 0.` / `MidiClip note duration must be finite beats >= 0.` / `MidiClip note channel must be an integer 0-15.` / `MidiClip note id must be a non-empty string.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | A note field is outside its range. Pitch is 0-127, velocity 0..1 (not 0-127), start and duration are beats, channel 0-15. Fix the value; no commit happened.                                                                                                                                                                                                                 |
| `MidiClip note detune must be finite cents from -1200 to 1200.` / `MidiClip note expression must be an object with pitch, gain and timbre points.` / `MidiClip note expression has an unknown curve "…" (use pitch, gain or timbre).` / `MidiClip note expression.pitch must be a list of { time, value } points.` / `MidiClip note expression.pitch points must be { time, value } objects.` / `MidiClip note expression.pitch points hold only time and value.` / `MidiClip note expression.pitch point time must be finite and from 0 to the note's duration.` / `MidiClip note expression.pitch point value must be finite cents from -4800 to 4800.` / `MidiClip note expression.gain point value must be a finite gain of 0 or more.` / `MidiClip note expression.timbre point value must be from 0 to 1.` / `MidiClip note expression.pitch point times must be sorted and unique.` (the same for `gain` and `timbre`) | A `detune` or an `expression` curve is out of range or malformed (`expression.pitch`, `expression.gain`, `expression.timbre`). Detune is -1200..1200 cents, pitch points -4800..4800 cents, gain points 0 or more, timbre points 0 to 1, point times sorted, unique and inside the note. No commit happened; after shortening a note, cut its curves with `sliceExpression`. |
| `MidiToCv note needs finite cents for detune.` / `MidiToCv note needs expression curves of finite points with times from 0.` (`RangeError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `noteOn` got a `detune` or a curve point that is not a finite number, or a point before 0. The voices did not change.                                                                                                                                                                                                                                                        | Check the numbers you compute, such as a division by a length of 0. |
| `MidiClip notes need unique ids.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Two notes share an `id`. Omit `id` to have one generated, or make them unique.                                                                                                                                                                                                                                                                                               |
| `MidiClip length must be positive beats or a note value.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `length` is zero, negative or not finite. Pass beats above 0 or `"2m"`/`"4n"`.                                                                                                                                                                                                                                                                                               |
| `MidiClip is disposed.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `setNotes`, `edit` or `attach` after `dispose()`. Create another clip.                                                                                                                                                                                                                                                                                                       |
| `MidiClip messages must be a list of { beat, data }.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `setMessages` or the `messages` option got something that is not an array.                                                                                                                                                                                                                                                                                                   |
| `MidiClip messages need a finite, non-negative beat.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | A message has a missing, negative or non-finite `beat`.                                                                                                                                                                                                                                                                                                                      |
| `MidiClip messages must be controller, pitch bend, program change or pressure bytes, not notes.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `data` is not a `Uint8Array` of at least two bytes with status 0xA0, 0xB0, 0xC0, 0xD0 or 0xE0. Notes go in `notes`.                                                                                                                                                                                                                                                          |
| `MidiRecorder is disposed.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `record()` after `dispose()`. Construct a new recorder.                                                                                                                                                                                                                                                                                                                      |
| `MidiRecorder already has an active take.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `record()` while a take is armed or recording. Await it, `stop()` or `cancel()` first.                                                                                                                                                                                                                                                                                       |
| `MidiRecorder needs a running AudioContext.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Resume the caller-owned context from a user gesture before `record()`.                                                                                                                                                                                                                                                                                                       |
| `MidiRecorder record() takes \`when\` or \`quantize\`, not both.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Pass one start rule: an absolute `when`, or a `quantize` boundary.                                                                                                                                                                                                                                                                                                           |
| `MidiRecorder length must be positive seconds or a note value.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `length` is zero, negative or not finite. Pass seconds above 0 or `"4m"`/`"4n"`.                                                                                                                                                                                                                                                                                             |
| `MidiRecorder time must be finite, non-negative seconds.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `when` (or `stop({ when })`) is not an absolute finite AudioContext time.                                                                                                                                                                                                                                                                                                    |
| `MidiRecorder quantize needs clock.attach(recorder).` / `MidiRecorder length needs clock.attach(recorder).` (`InvalidStateError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | A boundary or note-value length needs a clock. Call `clock.attach(recorder)`, or use seconds.                                                                                                                                                                                                                                                                                |
| `MidiRecorder quantize needs a playing clock.` / `MidiRecorder length needs a playing clock.` (`InvalidStateError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The attached clock is stopped or paused. Start it, or record with `quantize: "none"` and a length in seconds.                                                                                                                                                                                                                                                                |
| `MidiRecorder has no active take to stop.` (`InvalidStateError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | `stop()` with no take in progress. Call `record()` first.                                                                                                                                                                                                                                                                                                                    |
| `MidiRecorder recording was cancelled.` (`AbortError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `cancel()`, the `signal`, a clock stop, pause or seek before a quantized start, or `dispose()` ended the take. Catch it; nothing was captured.                                                                                                                                                                                                                               |
| `MidiKeyboard note must be an integer 0-127.` / `MidiKeyboard velocity must be 0..1.` / `MidiKeyboard channel must be an integer 0-15.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `press` or `release` got a value outside its range. Note 0-127, velocity 0..1 (not 0-127), channel 0-15. Nothing sounded.                                                                                                                                                                                                                                                    |
| `MidiClip transform needs a function.` (`TypeError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | The `transform` option is not a function. Pass `(note, random) => note \| null`.                                                                                                                                                                                                                                                                                             |
| `Event transform "transform" returned an event without a finite "beat"` (likewise `when`, `durationBeats`) / `... whose "velocity" is not a finite number from 0 to 1.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | A `MidiClip` `transform` returned a bad field. Return the note with finite `beat`/`when`, `durationBeats` above 0 and `velocity` 0..1, or `null` to drop it.                                                                                                                                                                                                                 |
| `MidiKeyboard needs an instrument.` (`TypeError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `MidiKeyboard.open` was called without `instrument`. Pass a `Sampler`, a `WebClapHost` or a two-method adapter.                                                                                                                                                                                                                                                              |
| `Web MIDI is not supported in this browser.` (`NotSupportedError`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | The browser has no `navigator.requestMIDIAccess`. Offer another input; `NotAllowedError` from the same call means the user denied access.                                                                                                                                                                                                                                    |
| `MIDI playback needs finite, non-negative times and valid MIDI notes.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | A source event beat or a note is invalid, a note extends past `duration`, or ids repeat. Pass the current `clip.notes.value` and a finite duration.                                                                                                                                                                                                                          |
| `MIDI playback needs note IDs on recorded note-ons.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | A source note-on has no `noteId`. Tag note messages, or leave them out and pass only non-note events.                                                                                                                                                                                                                                                                        |
| `Piano roll zoom must be between 1 and 64.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Pass a finite zoom factor in that interval.                                                                                                                                                                                                                                                                                                                                  |
| `Piano roll pitches must satisfy 0 <= low <= high <= 127.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Pass ordered integer MIDI pitches.                                                                                                                                                                                                                                                                                                                                           |
| `Piano roll scroll time must be finite.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Use a finite beat.                                                                                                                                                                                                                                                                                                                                                           |
| `Playhead must be finite or null.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Use a finite beat, or null to hide it.                                                                                                                                                                                                                                                                                                                                       |
| `Piano roll layout must mount its viewport inside the supplied root.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Layout omitted/cloned the supplied viewport. Append the supplied viewport inside the layout root; retain its identity.                                                                                                                                                                                                                                                       |
| `Piano roll is disposed.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Attaching after view cleanup. Mount another view; keep the borrowed model if still needed.                                                                                                                                                                                                                                                                                   |
| `Plugin is already attached to this piano roll.`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Same object attached twice to one view. Dispose its attachment first, or create another plugin instance.                                                                                                                                                                                                                                                                     |
