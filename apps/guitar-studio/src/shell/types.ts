import type { PedalType } from "./defs";

export type { PedalType } from "./defs";

export interface ChainItem {
  id: string;
  type: PedalType;
}

export type InputSource = "live" | "test";
export type StatusKind = "info" | "ok" | "warn" | "error";

export interface KnobReading {
  /** In the knob's own unit (see SHELL.md). */
  value: number;
  /** 0..1 knob position. */
  norm: number;
  unit: string;
}

export interface InputSettings {
  source: InputSource;
  deviceId: string | null;
  /** dB. */
  gain: number;
  /** dBFS threshold; -90 means the gate is off. */
  gate: number;
}

export interface MicReading {
  /** 0 = at a cone centre, 1 = at the grille edge. */
  position: number;
  /** Raw spot on the grille, 0..1 (left to right / top to bottom). */
  x: number;
  y: number;
}

export interface RigState {
  chain: ChainItem[];
  pedals: Record<string, { type: PedalType; on: boolean; knobs: Record<string, KnobReading> }>;
  amp: Record<string, KnobReading>;
  mic: MicReading;
  input: InputSettings;
  selected: string;
  riff: boolean;
}

export type ChainChange =
  | { kind: "reorder"; id: string; from: number; to: number }
  | { kind: "add"; id: string; type: PedalType; at: number }
  | { kind: "remove"; id: string; type: PedalType; from: number };

export interface RigEvents {
  chain: { order: ChainItem[]; change: ChainChange };
  bypass: { id: string; type: PedalType; on: boolean; bypassed: boolean };
  knob: { target: string; name: string; value: number; norm: number; unit: string };
  mic: MicReading;
  input: InputSettings & { changed: "source" | "device" | "gain" | "gate" };
  pluck: { note: string | null };
  riff: { on: boolean };
  select: { id: string };
}

/** Return `false` (or a promise that resolves `false` / rejects) to refuse; the shell rolls the action back. */
export type Handler<T> = (payload: T) => void | boolean | Promise<void | boolean>;

export interface DeviceInfo {
  id: string;
  label: string;
}

export interface LatencyParts {
  input?: number | null;
  processing?: number | null;
  output?: number | null;
  total?: number | null;
}

export interface RigOptions {
  /** Starting chain (default compressor, chorus, echo, reverb). */
  chain?: PedalType[];
  /** Pedals that start bypassed (default: echo). */
  bypassed?: PedalType[];
}

export interface RigHandle {
  // reads
  getState(): RigState;
  // events
  on<K extends keyof RigEvents>(event: K, cb: Handler<RigEvents[K]>): () => void;
  // show live state (never emit events)
  setMeter(which: "in" | "out", level: number, opts?: { unit?: "dbfs" | "linear" }): void;
  setLatency(parts: LatencyParts): void;
  setInputDevices(list: DeviceInfo[]): void;
  setInputStatus(text: string, kind?: StatusKind): void;
  setLed(id: string, on: boolean | null): void;
  setTuner(reading: { note: string; hz: number; cents: number } | null): void;
  toast(text: string): void;
  // move the shell without emitting (use these to roll back or to restore)
  setChain(types: PedalType[]): void;
  setBypass(id: string, on: boolean): void;
  setKnob(target: string, name: string, v: { value?: number; norm?: number }): void;
  setMic(p: { x: number; y: number } | { position: number }): void;
  setInput(p: Partial<InputSettings>): void;
  select(id: string): void;
  setRiff(on: boolean): void;
  destroy(): void;
}
