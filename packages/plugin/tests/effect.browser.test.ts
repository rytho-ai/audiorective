import { expect, it } from "vitest";
import { definePlugin, wirePlugin } from "../src/index";

it("routes the track channels independently and leaves the instrument graph alone", async () => {
  const effect = definePlugin({
    kind: "effect",
    id: "test.example.swap",
    name: "Swap",
    voices: 1,
    modules: {},
    params: {},
    cables: ({ input, out }) => [
      [input.left, out.right],
      [input.right, out.left],
    ],
  });
  const context = new OfflineAudioContext(2, 1024, 48000);
  const graph = await wirePlugin(effect, context);
  const data = context.createBuffer(2, 1024, 48000);
  data.getChannelData(0).fill(0.25);
  data.getChannelData(1).fill(-0.5);
  const source = new AudioBufferSourceNode(context, { buffer: data });
  source.connect(graph.input!);
  source.start();
  await graph.settled();
  const audio = await context.startRendering();
  expect(audio.getChannelData(0)[512]).toBe(-0.5);
  expect(audio.getChannelData(1)[512]).toBe(0.25);
  graph.dispose();
});
