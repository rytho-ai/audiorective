// The session's pad bank: four pads played by the library's PadBank (choke groups, cancellable hits) and a four-lane
// StepSequencer attached to the Workspace transport. One engine per app; the Pads tab only draws it, so a pattern keeps
// playing while another tab is open. Nothing here is saved in the project (a drum machine of the session).
import { cell, type Cell } from "@audiorective/core";
import { PadBank } from "@audiorective/pads";
import { StepSequencer } from "@audiorective/sequencer";
import type { SampleLease } from "@audiorective/samples";
import type { App } from "../../app";
import { hat, kick, snare } from "../../demo/sounds";
import { liveOutput } from "../../live-bus";
import { midiService } from "../../midi/service";
import { t, type MsgId } from "../../i18n";
import { sampleLibrary } from "../audition/library";
import { toast } from "../../io/toast";

export interface PadLane {
  id: "kick" | "snare" | "closed" | "open";
  label: MsgId;
  /** Computer key that hits the pad while the pad grid has focus. */
  key: string;
  /** Pads of one group cut each other. */
  group?: string;
  pattern: string;
}

export const PAD_LANES: readonly PadLane[] = [
  { id: "kick", label: "pads.kick", key: "a", pattern: "x.......x......." },
  { id: "snare", label: "pads.snare", key: "s", pattern: "....x.......x..." },
  { id: "closed", label: "pads.closed", key: "d", group: "hat", pattern: "..x...x...x...x." },
  { id: "open", label: "pads.open", key: "f", group: "hat", pattern: "......x.......x." },
];
/** GM drum-map note of the first pad: notes FIRST..FIRST+3 hit the pads. */
export const PAD_FIRST_NOTE = 36;

export interface Rhythm {
  readonly bank: PadBank;
  readonly sequence: StepSequencer;
  /** Pad id -> the library sample assigned to it (null = built-in sound). */
  readonly assigned: Cell<Record<string, { id: string; name: string } | null>>;
  /** True while the pattern is attached to the transport. */
  readonly enabled: Cell<boolean>;
  /** Assigns a ready library sample (or null = built-in) to a pad. Throws when the sample is not ready. */
  assign(padId: string, sampleId: string | null): void;
  /** A manual hit (resumes the context first). */
  hit(padId: string, velocity?: number): void;
  setEnabled(on: boolean): Promise<void>;
}

const engines = new WeakMap<App, Rhythm>();

function buffer(ctx: AudioContext, pcm: Float32Array): AudioBuffer {
  const b = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
  b.copyToChannel(new Float32Array(pcm), 0);
  return b;
}

export function rhythm(app: App): Rhythm {
  let r = engines.get(app);
  if (!r) engines.set(app, (r = createRhythm(app)));
  return r;
}

function createRhythm(app: App): Rhythm {
  const ctx = app.ctx;
  const sr = ctx.sampleRate;
  const defaults: Record<string, AudioBuffer> = {
    kick: buffer(ctx, kick(sr)),
    snare: buffer(ctx, snare(sr)),
    closed: buffer(ctx, hat(sr, false)),
    open: buffer(ctx, hat(sr, true)),
  };
  const bank = new PadBank(
    ctx,
    PAD_LANES.map((lane) => ({ id: lane.id, sound: defaults[lane.id]!, group: lane.group })),
  );
  bank.connect(liveOutput(app));
  const sequence = new StepSequencer(Object.fromEntries(PAD_LANES.map(({ id, pattern }) => [id, pattern])), {
    context: ctx,
    onHit: ({ lane, velocity, when, pitch }) => {
      const played = bank.trigger(lane, { velocity, when, pitch });
      return played ? () => played.stop() : undefined; // a step edited after it was queued cancels its hit (and its choke)
    },
  });
  const assigned = cell<Record<string, { id: string; name: string } | null>>({});
  const enabled = cell(false);
  const leases = new Map<string, { id: string; lease: SampleLease }>();
  let detach: (() => void) | undefined;

  const rhythm: Rhythm = {
    bank,
    sequence,
    assigned,
    enabled,
    assign(padId, sampleId) {
      const lib = sampleLibrary(app);
      const previous = leases.get(padId);
      if (sampleId) {
        const row = lib.state.value.rows.find(({ id }) => id === sampleId);
        if (!row || row.status !== "ready") throw new Error(t("pads.noSamples"));
        const lease = lib.acquire(sampleId);
        try {
          bank.assign(padId, lease.buffer);
        } catch (error) {
          lease.release();
          throw error;
        }
        leases.set(padId, { id: sampleId, lease });
        assigned.value = { ...assigned.value, [padId]: { id: sampleId, name: row.name } };
      } else {
        bank.assign(padId, defaults[padId]!);
        leases.delete(padId);
        assigned.value = { ...assigned.value, [padId]: null };
      }
      previous?.lease.release();
      app.ws.transport.refresh(); // already queued hits of the old sound are re-queued with the new one
    },
    hit(padId, velocity = 1) {
      void ctx
        .resume()
        .then(() => void bank.trigger(padId, { velocity }))
        .catch((error) => toast(t("pads.playFailed", { error: error instanceof Error ? error.message : String(error) }), "error", 5000));
    },
    async setEnabled(on) {
      if (on === !!detach) return;
      if (!on) {
        detach?.();
        detach = undefined;
        enabled.value = false;
        return;
      }
      detach = app.ws.transport.attach(sequence);
      enabled.value = true;
      try {
        await app.ws.play();
      } catch (error) {
        toast(t("pads.playFailed", { error: error instanceof Error ? error.message : String(error) }), "error", 5000);
      }
    },
  };

  // MIDI: notes FIRST..FIRST+3 hit the pads while the Pads tab is open (the virtual bus carries the filtered, curved messages)
  midiService(app).access.inputs.forEach((input) => {
    input.addEventListener("midimessage", (e: Event) => {
      if (app.ui.dock.value !== "pads") return;
      const data = (e as MIDIMessageEvent).data;
      if (!data || data.length < 3 || (data[0]! & 0xf0) !== 0x90 || data[2]! === 0) return;
      const lane = PAD_LANES[data[1]! - PAD_FIRST_NOTE];
      if (lane) rhythm.hit(lane.id, data[2]! / 127);
    });
  });
  return rhythm;
}
