import { afterEach, expect, test } from "vitest";
import { MidiRecorder } from "@audiorective/midi/web";
import { AudioRecorder } from "@audiorective/recorder";
import { Project, Workspace } from "../src";
import { played } from "./helpers/live-capture";

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function open() {
  const project = new Project({ bpm: 120 });
  const midi = project.addTrack("keys", "midi");
  const audio = project.addTrack("vox", "audio");
  const context = new AudioContext({ latencyHint: "interactive" });
  const ws = await Workspace.create(context, project);
  await context.resume();
  cleanups.push(() => {
    ws.dispose();
    project.dispose();
    return context.close();
  });
  return { project, ws, context, midi, audio };
}

/** A MIDI input the test plays by hand: a note's Web MIDI timestamp is the moment it is sent. */
function keys() {
  const input = new EventTarget();
  const send = (data: number[]) => {
    const event = new Event("midimessage");
    Object.defineProperties(event, { data: { value: new Uint8Array(data) }, timeStamp: { value: performance.now() } });
    input.dispatchEvent(event);
  };
  return { input: input as MIDIInput, send };
}

/** The app's order: start recording, play, stop the transport, and only then close and place the take. */
test.each([0, 8])("a MIDI take closed after ws.stop() keeps its notes, length and place (record from beat %i)", async (fromBeat) => {
  const { project, ws, context, midi } = await open();
  const { input, send } = keys();
  const recorder = new MidiRecorder(context, input);
  cleanups.push(() => recorder.dispose());
  cleanups.push(ws.transport.attach(recorder));
  ws.seek((fromBeat * 60) / 120);
  await ws.play();
  const when = ws.transport.timeline.beatToTime(fromBeat); // the take starts on the beat it was asked for, like the app's
  const anchor = ws.takeAnchor(when);
  const take = recorder.record({ when });
  await played(context, 300);
  send([0x90, 60, 100]);
  await played(context, 500);
  send([0x80, 60, 0]);
  await played(context, 300);
  ws.stop(); // the transport stops first
  await played(context, 100);
  await recorder.stop();
  const result = await take;
  // about 1.2 s at 120 bpm is 2.4 beats; the first note sounds about 0.6 beats after the take began and lasts 1 beat.
  // Where the note lands inside the take depends on when the take actually began on the audio clock, which a loaded
  // runner delays against the wall-clock sleeps (a CI run measured 0.27 beats instead of about 0.6), so the lower bound
  // only asks that the note falls after the take's start; its length and the take's placement are the contract.
  expect(result.duration).toBeGreaterThan(2);
  expect(result.duration).toBeLessThan(3.2);
  expect(result.notes).toHaveLength(1);
  expect(result.notes[0]!.start).toBeGreaterThan(0);
  expect(result.notes[0]!.start).toBeLessThan(1.1);
  expect(result.notes[0]!.duration).toBeCloseTo(1, 0);
  const at = ws.takePosition(anchor, result);
  expect(at).toBeGreaterThanOrEqual((fromBeat * 60) / 120 - 0.05);
  const clip = project.addMidiTake(midi.id, result, (at * 120) / 60);
  expect(clip.duration).toBe(result.duration);
});

test("an audio take closed after ws.stop() keeps its length and place", async () => {
  const { ws, context } = await open();
  const recorder = new AudioRecorder(context, { channels: 1 });
  cleanups.push(() => recorder.dispose());
  const source = new ConstantSourceNode(context, { offset: 0.25 });
  source.connect(recorder.input);
  source.start();
  cleanups.push(() => source.stop());
  cleanups.push(ws.transport.attach(recorder));
  await recorder.ready;
  ws.seek(4);
  await ws.play();
  const anchor = ws.takeAnchor();
  const take = recorder.record();
  await played(context, 900);
  ws.stop();
  await played(context, 100);
  await recorder.stop();
  const result = await take;
  expect(result.channels[0]!.length / result.sampleRate).toBeGreaterThan(0.9);
  const at = ws.takePosition(anchor, result);
  expect(at).toBeGreaterThan(3.9);
  expect(at).toBeLessThan(4.3);
});
