/** Every Web MIDI input as one `MidiSource`, with no instrument: for controllers whose messages an app reads itself (CC, pads, wheels).
 * Reads: ./MidiKeyboard for the MidiSource contract.
 */
import { batch, cell, readonlyCell, type Cell, type ReadonlyCell } from "@audiorective/core";
import type { MidiSource } from "./MidiKeyboard";

export interface MidiInputsOptions {
  /** A `MIDIAccess` you already hold, or `null` for no inputs (no permission prompt). Default: request one with `navigator.requestMIDIAccess()`, which needs a click. */
  access?: MIDIAccess | null;
  /** Aborting the signal calls `dispose()`. */
  signal?: AbortSignal;
}

/** The `midimessage` event of a `MidiInputs`: the raw bytes, the Web MIDI timestamp (`performance.now()` based) and the input that sent them. */
export interface MidiInputMessageEvent extends Event {
  /** The raw message: status byte first, as sent by the device. */
  readonly data: Uint8Array;
  /** The input the message came from; `null` when a `MidiKeyboard` re-emits an on-screen key. */
  readonly input: MIDIInput | null;
}

/**
 * Listens to every connected Web MIDI input and re-emits each message as a `midimessage` event that says which input sent it. It decodes nothing and
 * plays nothing: use it for a controller (knobs, faders, pads), and `MidiKeyboard` when the notes should sound. Inputs plugged in later join;
 * unplugged ones are dropped. It is a `MidiSource`, so `new MidiRecorder(context, inputs)` records every input at once.
 */
export class MidiInputs extends EventTarget implements MidiSource {
  /** The connected inputs, updated on hot-plug. Empty with `access: null`. */
  readonly inputs: ReadonlyCell<readonly MIDIInput[]>;

  private readonly inputsStore: Cell<readonly MIDIInput[]> = cell<readonly MIDIInput[]>(Object.freeze([]));
  private readonly listeners = new Map<string, { input: MIDIInput; listener: (event: Event) => void }>();
  private readonly signal: AbortSignal | undefined;
  private disposed = false;
  private readonly onState = () => this.sync();
  private readonly onAbort = () => this.dispose();

  /** Resolves listening to every input of `access` (default: requests Web MIDI access, call it from a click; `null` listens to nothing). Rejects with the DOMException of `navigator.requestMIDIAccess` (`NotAllowedError`, `NotSupportedError`). */
  static async open(options: MidiInputsOptions = {}): Promise<MidiInputs> {
    let access = options.access;
    if (access === undefined) {
      if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function")
        throw new DOMException("Web MIDI is not supported in this browser.", "NotSupportedError");
      access = await navigator.requestMIDIAccess();
    }
    return new MidiInputs(access, options.signal);
  }

  private constructor(
    /** The `MIDIAccess` in use, or null for none. */
    readonly access: MIDIAccess | null,
    signal: AbortSignal | undefined,
  ) {
    super();
    this.inputs = readonlyCell(this.inputsStore);
    access?.addEventListener("statechange", this.onState);
    this.sync();
    this.signal = signal;
    if (signal) {
      if (signal.aborted) this.dispose();
      else signal.addEventListener("abort", this.onAbort, { once: true });
    }
  }

  /** Subscribes to `midimessage` events, whose `input` says which `MIDIInput` sent the message. */
  override addEventListener(type: "midimessage", listener: (event: MidiInputMessageEvent) => void, options?: AddEventListenerOptions | boolean): void;
  override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean): void;
  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | ((event: MidiInputMessageEvent) => void) | null,
    options?: AddEventListenerOptions | boolean,
  ): void {
    super.addEventListener(type, listener as EventListenerOrEventListenerObject | null, options);
  }

  /** Removes a listener added with `addEventListener`. */
  override removeEventListener(type: "midimessage", listener: (event: MidiInputMessageEvent) => void, options?: EventListenerOptions | boolean): void;
  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean): void;
  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | ((event: MidiInputMessageEvent) => void) | null,
    options?: EventListenerOptions | boolean,
  ): void {
    super.removeEventListener(type, listener as EventListenerOrEventListenerObject | null, options);
  }

  /** Adds listeners to inputs that connected, drops inputs that went away. */
  private sync(): void {
    if (this.disposed || !this.access) return;
    const connected = new Map<string, MIDIInput>();
    this.access.inputs.forEach((input) => {
      if (input.state !== "disconnected") connected.set(input.id, input);
    });
    for (const [id, entry] of [...this.listeners]) {
      if (connected.get(id) === entry.input) continue;
      entry.input.removeEventListener("midimessage", entry.listener);
      this.listeners.delete(id);
    }
    for (const [id, input] of connected) {
      if (this.listeners.has(id)) continue;
      const listener = (event: Event) => this.onMessage(input, event as MIDIMessageEvent);
      input.addEventListener("midimessage", listener);
      this.listeners.set(id, { input, listener });
    }
    batch(() => {
      this.inputsStore.value = Object.freeze([...connected.values()]);
    });
  }

  private onMessage(input: MIDIInput, event: MIDIMessageEvent): void {
    if (this.disposed || !event.data) return;
    const out = new Event("midimessage");
    Object.defineProperties(out, { data: { value: event.data }, timeStamp: { value: event.timeStamp }, input: { value: input } });
    this.dispatchEvent(out);
  }

  /** Removes the listeners and stops following the inputs; `inputs` becomes empty. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.access?.removeEventListener("statechange", this.onState);
    this.signal?.removeEventListener("abort", this.onAbort);
    for (const { input, listener } of this.listeners.values()) input.removeEventListener("midimessage", listener);
    this.listeners.clear();
    this.inputsStore.value = Object.freeze([]);
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}
