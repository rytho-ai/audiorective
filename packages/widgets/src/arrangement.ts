import { untracked } from "@audiorective/core";
import { effect } from "./detached-effect";
import type { ClipGestureHandle } from "./clip";
export { mountBarRuler } from "./bar-ruler";
export type { BarRulerHandle, BarRulerOptions, BarRulerTempoMap } from "./bar-ruler";

/** Timeline zoom and range gestures. Clip gestures live in `@audiorective/widgets/clip`. */

export type TimelineZoomOptions = Readonly<{
  /** Scrollable container whose horizontal position anchors zoom gestures. */
  viewport: HTMLElement;
  /** The time-axis element inside the viewport; it may be replaced during onScale. */
  ruler(): HTMLElement | null;
  /** Tracked pixels per second; external changes synchronize the native slider and cancel pending zoom. */
  getScale(): number;
  /** Applies a positive pixels-per-second scale before the viewport anchor is restored. */
  onScale(pixelsPerSecond: number): void;
  /** Optional native range input synchronized to the logarithmic zoom scale. */
  slider?: HTMLInputElement;
  /** Smallest positive pixels-per-second scale; defaults to 2. */
  minScale?: number;
  /** Largest pixels-per-second scale, greater than minScale; defaults to 2000. */
  maxScale?: number;
  /** Slider text for the current scale. Default: "<n> px/s". */
  labels?: Partial<{
    /** Formats pixels per second for the slider; defaults to rounded "<n> px/s". */
    scale(pixelsPerSecond: number): string;
  }>;
}>;

export interface TimelineZoomHandle {
  /** Queues a clamped pixels-per-second scale, anchored at clientX pixels or the viewport center. */
  zoomTo(pixelsPerSecond: number, clientX?: number): void;
  /** Multiplies the current scale by a positive factor, preserving the pointer or center anchor. */
  zoomBy(factor: number, clientX?: number): void;
  /** Discards pending zoom work without changing the current scale. */
  cancel(): void;
  /** Releases resources owned by this attachment or view; safe to call twice. */
  dispose(): void;
}

export type TimelineRange = readonly [start: number, end: number];

export type TimeRangeGestureOptions = Readonly<{
  /** Map pointer X to timeline time, including any duration limits and grid snapping. */
  timeAt(clientX: number, bypassSnap: boolean): number;
  /** Reports an ordered half-open interval in timeline seconds; undefined clears the preview. */
  onPreview(range: TimelineRange | undefined): void;
  /** Commits a nonempty half-open interval in timeline seconds after pointer release. */
  onSelect(range: TimelineRange): void;
}>;

/**
 * Select a nonempty interval, with an ordered preview regardless of drag direction. It borrows a dedicated time surface.
 * `timeAt(clientX, bypassSnap)` resolves scrolling, zoom, bounds and snapping; Alt sets `bypassSnap`. A click or a canceled gesture clears the preview. Escape, capture loss and disposal select nothing.
 * Use `touch-action: none` on a surface that supports touch drag. The app stores the result and converts seconds to beats itself. Dispose before replacing the element.
 */
export function attachTimeRangeGesture(element: HTMLElement, options: TimeRangeGestureOptions): ClipGestureHandle {
  let drag: { pointerId: number; startX: number; time: number } | undefined;
  let disposed = false;
  const candidate = (event: PointerEvent): TimelineRange | undefined => {
    if (!drag || Math.abs(event.clientX - drag.startX) <= 3) return;
    const from = drag.time;
    const to = options.timeAt(event.clientX, event.altKey);
    if (Number.isFinite(from) && Number.isFinite(to) && from !== to) return [Math.min(from, to), Math.max(from, to)];
  };
  const clear = () => {
    if (!drag) return;
    const { pointerId } = drag;
    drag = undefined;
    doc.removeEventListener("keydown", escape, true);
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
    options.onPreview(undefined);
  };
  const down = (event: PointerEvent) => {
    if (disposed || event.button !== 0 || drag) return;
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, startX: event.clientX, time: options.timeAt(event.clientX, event.altKey) };
    doc.addEventListener("keydown", escape, true);
  };
  const move = (event: PointerEvent) => {
    if (drag?.pointerId === event.pointerId) options.onPreview(candidate(event));
  };
  const up = (event: PointerEvent) => {
    if (drag?.pointerId !== event.pointerId) return;
    const range = candidate(event);
    clear();
    if (range) options.onSelect(range);
  };
  const cancel = (event: PointerEvent) => {
    if (drag?.pointerId === event.pointerId) clear();
  };
  const escape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !drag) return;
    event.preventDefault();
    event.stopPropagation();
    clear();
  };
  const doc = element.ownerDocument;
  element.addEventListener("pointerdown", down);
  element.addEventListener("pointermove", move);
  element.addEventListener("pointerup", up);
  element.addEventListener("pointercancel", cancel);
  element.addEventListener("lostpointercapture", cancel);
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      clear();
      doc.removeEventListener("keydown", escape, true);
      element.removeEventListener("pointerdown", down);
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", up);
      element.removeEventListener("pointercancel", cancel);
      element.removeEventListener("lostpointercapture", cancel);
    },
  };
}

/**
 * Continuous time-axis zoom with pointer anchoring and one redraw per animation frame.
 * Ctrl or Cmd plus wheel keeps the project time under the pointer fixed; the slider keeps the viewport center fixed. `ruler()` returns the current axis element after a redraw. The helper configures the slider's logarithmic coordinate, including native defaults.
 * `getScale` must read tracked owner state: external scale changes then update the slider and ARIA in place without losing focus, while a plain local variable is not reactive. `zoomTo` and `zoomBy` take an optional browser client X anchor.
 */
export function attachTimelineZoom(options: TimelineZoomOptions): TimelineZoomHandle {
  const { viewport, slider } = options;
  const minimum = options.minScale ?? 2;
  const maximum = options.maxScale ?? 2000;
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum <= 0 || maximum <= minimum)
    throw new RangeError("Timeline zoom needs a positive increasing scale range.");
  let pending: { scale: number; time: number; x: number } | undefined;
  let frame: number | undefined;
  let disposed = false;
  const clamp = (value: number) => Math.max(minimum, Math.min(maximum, value));
  const sliderBounds = () => {
    const min = slider ? Number.parseFloat(slider.min) : NaN;
    const max = slider ? Number.parseFloat(slider.max) : NaN;
    return { min: Number.isFinite(min) ? min : 0, max: Number.isFinite(max) ? max : 100 };
  };
  const sync = (scale: number) => {
    if (!slider) return;
    const bounds = sliderBounds();
    const fraction = Math.log(clamp(scale) / minimum) / Math.log(maximum / minimum);
    slider.value = String(bounds.min + fraction * Math.max(0, bounds.max - bounds.min));
    slider.setAttribute("aria-valuetext", (options.labels?.scale ?? ((scale: number) => `${Math.round(scale)} px/s`))(scale));
  };
  let applying = false;
  const cancel = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    pending = undefined;
  };
  const zoomTo = (scale: number, clientX?: number) => {
    if (disposed || !Number.isFinite(scale)) return;
    const ruler = options.ruler();
    if (!ruler) return;
    const x = clientX ?? viewport.getBoundingClientRect().left + viewport.clientWidth / 2;
    const time = Math.max(0, (x - ruler.getBoundingClientRect().left) / options.getScale());
    pending = { scale: clamp(scale), time, x };
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      const zoom = pending;
      pending = undefined;
      if (!zoom || disposed) return;
      applying = true;
      try {
        options.onScale(zoom.scale);
      } finally {
        applying = false;
      }
      const nextRuler = options.ruler();
      if (nextRuler) viewport.scrollLeft += nextRuler.getBoundingClientRect().left + zoom.time * options.getScale() - zoom.x;
      sync(options.getScale());
    });
  };
  const zoomBy = (factor: number, clientX?: number) => {
    if (Number.isFinite(factor) && factor > 0) zoomTo((pending?.scale ?? options.getScale()) * factor, clientX);
  };
  const onSlider = () => {
    if (!slider) return;
    const bounds = sliderBounds();
    const span = bounds.max - bounds.min;
    if (span > 0) zoomTo(minimum * Math.pow(maximum / minimum, (slider.valueAsNumber - bounds.min) / span));
  };
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    zoomBy(Math.exp(-event.deltaY * 0.002), event.clientX);
  };
  slider?.addEventListener("input", onSlider);
  viewport.addEventListener("wheel", onWheel, { passive: false });
  let observedScale: number | undefined;
  const stopScale = untracked(() =>
    effect(() => {
      const scale = options.getScale();
      const previous = observedScale;
      observedScale = scale;
      untracked(() => {
        if (!applying && previous !== undefined && scale !== previous) cancel();
        sync(scale);
      });
    }),
  );
  return {
    zoomTo,
    zoomBy,
    cancel,
    dispose() {
      if (disposed) return;
      disposed = true;
      stopScale();
      cancel();
      slider?.removeEventListener("input", onSlider);
      viewport.removeEventListener("wheel", onWheel);
    },
  };
}
