import { AMP, INPUT_KNOBS, PEDALS, formatKnob, knobValue, type KnobSpec, type PedalType } from "./defs";
import type { ChainItem, Handler, InputSource, RigEvents, StatusKind } from "./types";

export interface InternalState {
  chain: ChainItem[];
  on: Record<string, boolean>;
  knobs: Record<string, number[]>;
  amp: number[];
  mic: { x: number; y: number };
  input: { source: InputSource; deviceId: string | null; gain: number; gate: number };
  sel: string;
  riff: boolean;
  leds: Record<string, boolean | undefined>;
  devices: { id: string; label: string }[];
  status: { text: string; kind: StatusKind };
  latency: { input: number | null; processing: number | null; output: number | null; total: number | null };
  tuner: { note: string; hz: number; cents: number } | null;
}

export interface Ctx {
  root: HTMLElement;
  state: InternalState;
  /** Rebuild row, editor and library. */
  render(): void;
  renderChrome(): void;
  /** Re-read every knob's value (during drags, `setKnob`). */
  repaintKnobs(): void;
  registerKnob(paint: () => void, persistent: boolean): void;
  toast(text: string): void;
  emit<K extends keyof RigEvents>(event: K, payload: RigEvents[K], rollback?: () => void): void;
  emitKnob(target: string, spec: KnobSpec, norm: number): void;
  renderReadout(): void;
  /** Select a gear (pedal id or "amp"), re-render and emit `select` when it changed. */
  select(id: string): void;
}

type AnyHandler = Handler<never>;

export function createBus(toast: (t: string) => void) {
  const listeners = new Map<keyof RigEvents, Set<AnyHandler>>();
  const on = <K extends keyof RigEvents>(event: K, cb: Handler<RigEvents[K]>): (() => void) => {
    const set = listeners.get(event) ?? new Set<AnyHandler>();
    listeners.set(event, set);
    set.add(cb as AnyHandler);
    return () => set.delete(cb as AnyHandler);
  };
  const emit = <K extends keyof RigEvents>(event: K, payload: RigEvents[K], rollback?: () => void) => {
    const set = listeners.get(event) as Set<Handler<RigEvents[K]>> | undefined;
    if (!set) return;
    let refused = false;
    const refuse = (why?: unknown) => {
      if (refused) return;
      refused = true;
      rollback?.();
      toast(why instanceof Error ? `App refused: ${why.message}` : "App refused; rolled back");
    };
    for (const cb of [...set]) {
      try {
        const r = cb(payload);
        if (r === false) refuse();
        else if (r && typeof (r as Promise<unknown>).then === "function") (r as Promise<void | boolean>).then((v) => v === false && refuse(), refuse);
      } catch (e) {
        console.error(e);
        refuse(e);
      }
    }
  };
  return { on, emit };
}

export const pedalSpec = (id: string, i: number): KnobSpec => PEDALS[id as PedalType].knobs[i]!;
export const knobSpecs = (target: string): KnobSpec[] =>
  target === "amp" ? AMP.knobs : target === "input" ? INPUT_KNOBS : PEDALS[target as PedalType].knobs;
export const reading = (spec: KnobSpec, norm: number) => ({ value: knobValue(spec, norm), norm, unit: spec.unit });
export { formatKnob };
