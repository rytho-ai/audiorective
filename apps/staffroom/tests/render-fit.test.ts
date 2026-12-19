import { expect, it } from "vitest";
import { systemBreaks } from "../src/render-fit";

const lead = (n: number) => Array(n).fill(0);

it("puts as many measures on a line as their narrowest widths allow, up to the cap", () => {
  expect(systemBreaks([100, 100, 100, 100, 100, 100, 100, 100], lead(8), 40, 700, 4)).toEqual([0, 4]);
  expect(systemBreaks([100, 100, 100, 100], lead(4), 40, 700, 3)).toEqual([0, 3]);
});

it("does not fall back to one measure per line when two busy measures still fit", () => {
  // eight busy measures of 300 px on a 700 px line: two fit (40 + 600), three do not
  const breaks = systemBreaks(Array(8).fill(300), lead(8), 40, 700, 4);
  expect(breaks).toEqual([0, 2, 4, 6]);
});

it("breaks only where a pair would not fit, and gives a measure wider than the line a line of its own", () => {
  expect(systemBreaks([300, 300, 500, 300, 300, 900, 100], lead(7), 40, 700, 4)).toEqual([0, 2, 3, 5, 6]);
});

it("counts the room a time signature takes", () => {
  expect(systemBreaks([300, 300], [0, 61], 40, 700, 4)).toEqual([0, 1]);
  expect(systemBreaks([300, 300], [0, 0], 40, 700, 4)).toEqual([0]);
});
