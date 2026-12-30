import { dsp } from "../src";

// A declared table is on `io.tables` by name; an undeclared one is a type error.
dsp({
  tables: { wave: { length: 8 }, ir: { length: 16, init: (i: number) => i } },
  sample({ outputs, tables }) {
    outputs.out = tables.wave.read(0.5) + tables.ir.at(3) + tables.wave.length;
    // @ts-expect-error `wavee` is not a declared table
    tables.wavee.read(0);
  },
});

// Without `tables` the kernel still compiles.
dsp({
  sample({ outputs }) {
    outputs.out = 0;
  },
});

// Both steps infer the same tables and shared state, but the body has no voice.
dsp({
  tables: { shape: { length: 8 } },
  state: () => ({ count: 0 }),
  shared: ({ sampleRate }) => ({ sum: 0, rate: sampleRate }),
  sample({ state, shared, tables }) {
    shared.sum += tables.shape.at(state.count++);
  },
  body(io) {
    io.outputs.out = io.shared.sum / io.shared.rate + io.tables.shape.at(0);
    // @ts-expect-error the body runs outside the voice loop
    io.state.count++;
    // @ts-expect-error the shared state has no per-voice count
    io.shared.count++;
    // @ts-expect-error only the declared table is available
    io.tables.missing.at(0);
  },
});

// A direct caller of an independent kernel can still supply the original frame.
const frame = {
  state: undefined,
  tables: {},
  inputs: {},
  outputs: {},
  params: {},
  connected: {},
  voice: 0,
  sampleRate: 48000,
  report() {},
};
dsp({ sample() {} }).sample(frame);
const coupled = dsp({
  shared: () => ({ sum: 0 }),
  sample({ shared }) {
    shared.sum++;
  },
});
// @ts-expect-error coupled voices need the shared object on direct calls
coupled.sample(frame);
coupled.sample({ ...frame, shared: { sum: 0 } });
// A body may also run without a shared factory.
dsp({ sample() {}, body() {} }).body!(frame);
