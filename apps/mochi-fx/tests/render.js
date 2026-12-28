// Exercise each actual worklet in 128-frame blocks without a browser or a sound device.
import { vi } from "vitest";
export const rate = 32000;
export async function renderer(load) {
  let Processor;
  vi.stubGlobal("sampleRate", rate);
  vi.stubGlobal(
    "AudioWorkletProcessor",
    class {
      port = {};
    },
  );
  vi.stubGlobal("registerProcessor", (_, type) => {
    Processor = type;
  });
  await load();
  return () => {
    const processor = new Processor();
    const send = (data) => processor.port.onmessage({ data });
    function render(input) {
      const left = new Float32Array(input.length),
        right = new Float32Array(input.length);
      const zero = new Float32Array(128);
      for (let i = 0; i < input.length; i += 128) {
        const block = input.subarray(i, i + 128);
        processor.process([[block, zero]], [[left.subarray(i, i + 128), right.subarray(i, i + 128)]]);
      }
      return { left, right };
    }
    return { send, render };
  };
}
