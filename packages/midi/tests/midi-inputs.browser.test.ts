import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { effect } from "@audiorective/core";
import { MidiInputs, MidiKeyboard, MidiRecorder, type MidiInputMessageEvent, type MidiSource } from "../src/web";

class MockInput extends EventTarget {
  state = "connected";
  constructor(readonly id: string) {
    super();
  }
  send(...data: number[]) {
    const event = new Event("midimessage");
    Object.defineProperties(event, { data: { value: new Uint8Array(data) }, timeStamp: { value: performance.now() } });
    this.dispatchEvent(event);
  }
}
class MockAccess extends EventTarget {
  inputs = new Map<string, MockInput>();
  plug(input: MockInput) {
    this.inputs.set(input.id, input);
    this.dispatchEvent(new Event("statechange"));
  }
  unplug(input: MockInput) {
    input.state = "disconnected";
    this.inputs.delete(input.id);
    this.dispatchEvent(new Event("statechange"));
  }
}
const as = (access: MockAccess) => access as unknown as MIDIAccess;
const listeners = (input: MockInput) => {
  // EventTarget does not list its listeners; count them by sending and observing a probe
  let hits = 0;
  const probe = () => hits++;
  input.addEventListener("midimessage", probe);
  input.send(0xf8);
  input.removeEventListener("midimessage", probe);
  return hits;
};

let access: MockAccess;
const original = Object.getOwnPropertyDescriptor(navigator, "requestMIDIAccess");
beforeEach(() => {
  access = new MockAccess();
  Object.defineProperty(navigator, "requestMIDIAccess", { value: async () => access, configurable: true });
});
afterEach(() => {
  if (original) Object.defineProperty(navigator, "requestMIDIAccess", original);
  else delete (navigator as unknown as Record<string, unknown>).requestMIDIAccess;
});

describe("MidiInputs", () => {
  test("re-emits every message of every input with its bytes, timestamp and source input, CC and short messages included", async () => {
    const knob = new MockInput("knob");
    const pads = new MockInput("pads");
    access.inputs.set("knob", knob);
    access.inputs.set("pads", pads);
    const inputs = await MidiInputs.open();
    const seen: { data: number[]; input: unknown; stamp: number }[] = [];
    inputs.addEventListener("midimessage", (event: MidiInputMessageEvent) =>
      seen.push({ data: [...event.data], input: event.input, stamp: event.timeStamp }),
    );
    knob.send(0xb0, 21, 99);
    pads.send(0x99, 36, 100);
    pads.send(0xf8);
    expect(seen.map((m) => m.data)).toEqual([[0xb0, 21, 99], [0x99, 36, 100], [0xf8]]);
    expect(seen[0]!.input).toBe(knob);
    expect(seen[1]!.input).toBe(pads);
    expect(seen[2]!.input).toBe(pads);
    expect(seen[0]!.stamp).toBeGreaterThan(0);
    expect(inputs.inputs.value).toEqual([knob, pads]);
    expect(inputs.access).toBe(access);
    inputs.dispose();
  });

  test("uses a MIDIAccess you hold, and null listens to nothing without asking", async () => {
    Object.defineProperty(navigator, "requestMIDIAccess", {
      value: () => Promise.reject(new DOMException("denied", "NotAllowedError")),
      configurable: true,
    });
    const own = new MockAccess();
    const a = new MockInput("a");
    own.inputs.set("a", a);
    const held = await MidiInputs.open({ access: as(own) });
    expect(held.inputs.value).toEqual([a]);
    const none = await MidiInputs.open({ access: null });
    expect(none.inputs.value).toEqual([]);
    expect(none.access).toBeNull();
    await expect(MidiInputs.open()).rejects.toMatchObject({ name: "NotAllowedError" });
    held.dispose();
    none.dispose();
  });

  test("hot-plug: a plugged input joins, an unplugged one is dropped and goes silent; the inputs cell is tracked", async () => {
    const inputs = await MidiInputs.open();
    const log: string[] = [];
    inputs.addEventListener("midimessage", (event: MidiInputMessageEvent) =>
      log.push(`${(event.input as unknown as MockInput).id}:${event.data[1]}`),
    );
    const runs: number[] = [];
    const stop = effect(() => void runs.push(inputs.inputs.value.length));
    const a = new MockInput("a");
    const b = new MockInput("b");
    access.plug(a);
    access.plug(b);
    a.send(0xb0, 1, 1);
    b.send(0xb0, 2, 2);
    access.unplug(a);
    a.send(0xb0, 3, 3);
    b.send(0xb0, 4, 4);
    expect(log).toEqual(["a:1", "b:2", "b:4"]);
    expect(runs).toEqual([0, 1, 2, 1]);
    expect(listeners(a)).toBe(1); // only the probe: the unplugged input has no listener of ours
    // the same id plugged again as a new object is followed again
    const again = new MockInput("a");
    access.plug(again);
    again.send(0xb0, 5, 5);
    expect(log.at(-1)).toBe("a:5");
    stop();
    inputs.dispose();
  });

  test("dispose removes every listener, empties inputs, stops following hot-plug and is safe twice; the signal disposes too", async () => {
    const a = new MockInput("a");
    access.inputs.set("a", a);
    const inputs = await MidiInputs.open();
    const log: number[] = [];
    inputs.addEventListener("midimessage", (event: MidiInputMessageEvent) => log.push(event.data[1]!));
    a.send(0xb0, 1, 1);
    inputs.dispose();
    inputs.dispose();
    a.send(0xb0, 2, 2);
    access.plug(new MockInput("late"));
    expect(log).toEqual([1]);
    expect(inputs.inputs.value).toEqual([]);
    expect(listeners(a)).toBe(1);

    const controller = new AbortController();
    const bound = await MidiInputs.open({ signal: controller.signal });
    expect(bound.inputs.value.length).toBe(2);
    controller.abort();
    expect(bound.inputs.value).toEqual([]);
    const already = await MidiInputs.open({ signal: controller.signal });
    expect(already.inputs.value).toEqual([]);
  });

  test("a MidiRecorder can record it, and a MidiKeyboard's events carry the input too", async () => {
    const pad = new MockInput("pad");
    access.inputs.set("pad", pad);
    const inputs = await MidiInputs.open();
    const source: MidiSource = inputs; // the type a recorder takes
    expect(new MidiRecorder({ currentTime: 0 } as AudioContext, source).input).toBe(inputs);

    const keyboard = await MidiKeyboard.open({ currentTime: 0 } as BaseAudioContext, { instrument: { noteOn() {}, noteOff() {} } });
    const from: unknown[] = [];
    keyboard.addEventListener("midimessage", (event) => from.push((event as MidiInputMessageEvent).input));
    pad.send(0xb0, 7, 64);
    keyboard.press(60);
    expect(from).toEqual([pad, null]);
    keyboard.dispose();
    inputs.dispose();
  });
});
