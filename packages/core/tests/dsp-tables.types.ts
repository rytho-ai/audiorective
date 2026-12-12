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
