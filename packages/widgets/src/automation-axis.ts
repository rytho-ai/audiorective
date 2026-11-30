/** How a value maps onto the height of an automation lane or overlay: evenly, or by ratio (frequencies, where each octave gets the same height). */
export type AutomationScale = "linear" | "log";

/** The shape of a point added by a click, double-click or the add button: a ramp to the next point, or a step that holds until it. */
export type AutomationPointShape = "linear" | "hold";

export interface AutomationAxis {
  readonly min: number;
  readonly max: number;
  /** A value's place on the axis, 0 at `min` and 1 at `max`; values outside the range are clamped. */
  position(value: number): number;
  /** The value at a place on the axis (0 to 1, clamped). */
  valueAt(position: number): number;
  /** Clamps a value into `[min, max]`. */
  clamp(value: number): number;
  /** Rounds a value picked with the pointer: to hundredths on a linear axis (as before `minValue` existed), to four significant digits on a log axis. */
  pick(position: number): number;
}

/** Builds the vertical axis of an automation editor, or null when the range is not usable (callers throw their own documented error). */
export function automationAxis(min: number | undefined, max: number, scale: AutomationScale | undefined): AutomationAxis | null {
  const low = min ?? 0;
  const log = scale === "log";
  if (!Number.isFinite(low) || !Number.isFinite(max) || !(max > low) || (log && !(low > 0)) || (scale !== undefined && scale !== "linear" && !log))
    return null;
  const clamp = (value: number) => Math.max(low, Math.min(value, max));
  const unit = (position: number) => Math.max(0, Math.min(position, 1));
  const span = log ? Math.log(max / low) : max - low;
  return {
    min: low,
    max,
    position: (value) => (log ? Math.log(clamp(value) / low) / span : (clamp(value) - low) / span),
    valueAt: (position) => (log ? low * Math.exp(unit(position) * span) : low + unit(position) * span),
    clamp,
    pick: (position) => {
      const value = log ? low * Math.exp(unit(position) * span) : low + unit(position) * span;
      return clamp(log ? Number(value.toPrecision(4)) : Math.round(value * 100) / 100);
    },
  };
}
