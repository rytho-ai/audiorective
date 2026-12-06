// The channel fader taper, written once. It is a log scale from 0.01 (-40 dB) to 1 (unity) that @audiorective/core maps both ways;
// the only app rule left is that the bottom of the travel is silence, which a log curve cannot reach.
import { fromNormalized, toNormalized, type NormalizedSpec } from "@audiorective/core";

const TAPER: NormalizedSpec = { min: 0.01, max: 1, scale: "log" };

/** fader position 0..1 -> linear gain; 1 is unity, 0.5 is -20 dB, the bottom of the travel is silent */
export const faderGain = (n: number) => (n <= 0.001 ? 0 : fromNormalized(TAPER, n));
/** linear gain -> fader position 0..1; silence and gain below -40 dB read 0 */
export const faderPos = (g: number) => (g <= 0 ? 0 : toNormalized(TAPER, g));
