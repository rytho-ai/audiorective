import { expect, it, vi } from "vitest";
import { openMidi } from "../src/input";
import type { Body } from "../src/voice/singer.js";

const context = { currentTime: 0 } as BaseAudioContext;

/** A Web MIDI access with one keyboard that can be played and unplugged. */
function keyboard() {
  const port = Object.assign(new EventTarget(), { id: "keys", name: "Keys", state: "connected" });
  const inputs = new Map([[port.id, port]]);
  const access = Object.assign(new EventTarget(), { inputs, outputs: new Map() });
  return {
    access: access as unknown as MIDIAccess,
    send: (...data: number[]) => port.dispatchEvent(Object.assign(new Event("midimessage"), { data: new Uint8Array(data) })),
    unplug() {
      port.state = "disconnected";
      inputs.delete(port.id);
      access.dispatchEvent(new Event("statechange"));
    },
  };
}

async function sing() {
  const keys = keyboard();
  let singer: Body = "woman";
  const press = vi.fn((midi: number) => midi);
  const lift = vi.fn();
  const changed = vi.fn();
  await openMidi(context, { press, lift, singer: () => singer }, changed, keys.access);
  return { ...keys, press, lift, changed, choose: (next: Body) => (singer = next) };
}

it("ends a note with the singer who began it", async () => {
  const { send, lift, choose } = await sing();
  send(0x90, 60, 100);
  choose("man");
  send(0x80, 60, 0);
  expect(lift.mock.calls).toEqual([[60, "woman"]]);
});

it("ends what an unplugged keyboard still held, and says no device is left", async () => {
  const { send, unplug, lift, changed } = await sing();
  send(0x90, 60, 100);
  unplug();
  expect(lift.mock.calls).toEqual([[60, "woman"]]);
  expect(changed.mock.calls).toEqual([[1], [0]]);
});

it("holds the note while the pedal is down", async () => {
  const { send, lift } = await sing();
  send(0xb0, 64, 127);
  send(0x90, 60, 100);
  send(0x80, 60, 0);
  expect(lift).not.toHaveBeenCalled();
  send(0xb0, 64, 0);
  expect(lift).toHaveBeenCalledTimes(1);
});
