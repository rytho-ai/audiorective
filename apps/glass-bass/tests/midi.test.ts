import { expect, it, vi } from "vitest";
import { openMidi } from "../src/input";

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

async function play() {
  const keys = keyboard();
  const press = vi.fn();
  const lift = vi.fn();
  const changed = vi.fn();
  await openMidi(context, { press, lift, position: () => 1 }, changed, keys.access);
  return { ...keys, press, lift, changed };
}

it("plays a key on a string and folds a note the bass cannot reach into its range", async () => {
  const { send, press, lift } = await play();
  send(0x90, 28, 127);
  send(0x80, 28, 0);
  send(0x90, 100, 127);
  expect(press.mock.calls[0]).toEqual([0, 0, 1, true]);
  expect(lift.mock.calls).toEqual([[0, 0]]);
  expect(press).toHaveBeenCalledTimes(2);
});

it("lifts what an unplugged keyboard still held, and says no device is left", async () => {
  const { send, unplug, lift, changed } = await play();
  send(0x90, 28, 100);
  send(0x90, 40, 100);
  unplug();
  expect(lift).toHaveBeenCalledTimes(2);
  expect(changed.mock.calls).toEqual([[1], [0]]);
});

it("lets the notes ring while the pedal is down", async () => {
  const { send, lift } = await play();
  send(0xb0, 64, 127);
  send(0x90, 28, 100);
  send(0x80, 28, 0);
  expect(lift).not.toHaveBeenCalled();
  send(0xb0, 64, 0);
  expect(lift).toHaveBeenCalledTimes(1);
});
