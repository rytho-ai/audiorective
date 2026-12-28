/**
 * For the toolkit's own packages (`daw`, `widgets`, `plugin`) only; apps do not import this entry. No stability promise: these helpers may change or go in any release.
 * They are the point-slicing and normalizing steps behind curved automation, kept out of `@audiorective/core/automation` so that entry holds only the documented building blocks.
 */
export { leadPoints, normalizeAutomationPoint, windowPoints } from "./automation-points";
export { curveKnots } from "./automation-curve";

// what `@audiorective/plugin/build` turns into C
export { dspSpecOf } from "./module";
export type { DspMod, DspParam, DspPort, DspSpec } from "./dsp";
