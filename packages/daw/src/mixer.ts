import { smoothGain } from "./internal/playback-gain";
import { batch, cell, readonlyCell, type Cell, type ReadonlyCell } from "@audiorective/core";
import { Channel, SendBus } from "@audiorective/effects";
import { soloRouting } from "./mixer-routing";
import { solveLatency, type KeyEdge, type LatencyEdge } from "./mixer-latency";
import { trackSidechains, type SidechainSource } from "./sidechain";
import type { Project, ProjectTrack } from "./model";
import { mixerDeviceId } from "./device-parameters";
import { laneId } from "./lane-targets";
import type { TrackRuntime } from "./track-runtime";
import type { WarnFn } from "./workspace-warning";

const isOffline = (context: BaseAudioContext): boolean => typeof OfflineAudioContext !== "undefined" && context instanceof OfflineAudioContext;

/** Seconds a key fades in or out when it is connected or disconnected while the context runs. */
const KEY_FADE_SECONDS = 0.015;

/** Why a sidechain of an insert does not play: its source track is gone, or the live insert has no such input. */
export type SidechainProblem = Readonly<{
  /** The track that has the insert. */
  trackId: string;
  /** The insert. */
  slotId: string;
  /** The insert's input name. */
  jack: string;
  /** The source the slot names. */
  source: SidechainSource;
  /** `"source-missing"`: the source track is not in the song (deleted); the input is silent. `"input-missing"`: the live insert has no input of that name; nothing is connected. */
  reason: "source-missing" | "input-missing";
  /** A sentence naming the tracks and the insert. */
  message: string;
}>;

/** One live key connection: the source's tap, a fade gain, an optional compensation delay and the insert's input. */
type KeyWire = {
  readonly trackId: string;
  readonly slotId: string;
  readonly jack: string;
  readonly source: SidechainSource;
  readonly from: TrackRuntime;
  readonly to: TrackRuntime;
  readonly tap: AudioNode;
  readonly dest: AudioNode;
  readonly gain: GainNode;
  delay?: DelayNode;
};

/** The mixer strip a track plays through: its Channel and its receive point on the shared SendBus. */
export type MixerStrip = Pick<TrackRuntime, "channel" | "sendName">;

const wireKey = (trackId: string, slotId: string, jack: string) => `${trackId}\u0000${slotId}\u0000${jack}`;

/** Longest compensation one edge can carry, in seconds: the `maxDelayTime` of its DelayNode. */
const MAX_COMPENSATION_SECONDS = 1;

/** What the mixer reports to its Workspace: a warning message, and the master output's total lag in samples. */
export type MixerReport = Readonly<{ warn: WarnFn; latency(samples: number, own: ReadonlyMap<string, number>): void }>;

/** A track's own processing latency in samples: its WebCLAP hosts plus its effects. The sound of an instrument plug-in does not pass the hosts in front of it. Tracked. */
export function ownLatency(runtime: Pick<TrackRuntime, "hosts" | "effects" | "midi">): number {
  const hosts = [...runtime.hosts.values()];
  const player = hosts.findIndex((host) => host === runtime.midi);
  return hosts.slice(Math.max(0, player)).reduce((total, host) => total + host.latency.value, runtime.effects.latency);
}

/**
 * Owns the Channel and SendBus strips and the routing between them. Project is the only owner of
 * mixer state: this writes its values into Channel params and nothing reads them back. It reads the
 * workspace's track map and the current Project through the handles it is given.
 */
export class Mixer {
  private readonly sendBus: SendBus;
  private sendSerial = 0;
  private masterVolume?: number;
  /** Compensation delays, created the first time an edge needs more than 0 samples: a project with no latency has none. */
  private readonly outputDelays = new Map<TrackRuntime, DelayNode>();
  /** Tracks whose compensation is currently clamped to the limit, so each is warned about once. */
  private readonly clamped = new Set<TrackRuntime>();
  /** The live sidechain connections, by `trackId`, `slotId` and `jack` (NUL-separated). */
  private readonly keyWires = new Map<string, KeyWire>();
  private readonly problemCell: Cell<readonly SidechainProblem[]> = cell(Object.freeze([]) as readonly SidechainProblem[]);
  /** Sidechains that do not play now: a gone source track or a missing input, in track and insert order. Tracked. */
  readonly sidechainProblems: ReadonlyCell<readonly SidechainProblem[]> = readonlyCell(this.problemCell);
  private readonly reported = new Set<string>();
  /** Tracks that have had a lead delay, so one that is no longer needed is set back to 0. */
  private readonly leading = new Set<TrackRuntime>();
  private readonly fades = new Set<ReturnType<typeof setTimeout>>();

  constructor(
    private readonly context: AudioContext,
    private readonly output: GainNode,
    private readonly tracks: ReadonlyMap<string, TrackRuntime>,
    private readonly project: () => Project,
    private readonly report: MixerReport,
  ) {
    this.sendBus = new SendBus(context);
  }

  /** Build a strip whose Channel input is fed by `automationGain`. Releases what it built if it throws. */
  createStrip(trackId: string, automationGain: GainNode, track: Pick<ProjectTrack, "volume" | "pan">): MixerStrip {
    // "max" keeps a mono source mono into the panner, so it gets the mono equal-power law.
    // Project owns gain, pan, mute and solo; applyMixer writes them into the Channel params and nothing reads them back.
    // The strip starts at the track's own gain and pan, so a new strip never ramps in from the defaults.
    const channel = new Channel(this.context, { channelCountMode: "max", gain: track.volume, pan: track.pan });
    try {
      automationGain.connect(channel.input);
      const sendName = `${trackId}#${this.sendSerial++}`;
      this.sendBus.define(sendName);
      return { channel, sendName };
    } catch (error) {
      channel.dispose();
      throw error;
    }
  }

  /** Feed a strip's receive point into the track's input. */
  connectReceive(strip: MixerStrip, input: AudioNode): void {
    this.sendBus.receive(strip.sendName).connect(input);
  }

  /** Release a strip that never became part of a track runtime. */
  releaseStrip(strip: MixerStrip): void {
    strip.channel.dispose();
    this.sendBus.undefine(strip.sendName);
  }

  /** Release a track's routing, Channel and receive point. */
  disposeStrip(runtime: TrackRuntime): void {
    for (const [key, wire] of this.keyWires) {
      if (wire.from !== runtime && wire.to !== runtime) continue;
      this.keyWires.delete(key);
      this.releaseWire(wire, false);
    }
    runtime.channel.output.disconnect();
    this.outputDelays.get(runtime)?.disconnect();
    this.outputDelays.delete(runtime);
    this.clamped.delete(runtime);
    this.leading.delete(runtime);
    runtime.outputDestination = undefined;
    for (const { send } of runtime.sends.values()) send.dispose();
    runtime.sends.clear();
    this.releaseStrip(runtime);
  }

  /** Borrow a post-fader track output for the mixer's meter. */
  tap(trackId: string): AudioNode | undefined {
    return this.tracks.get(trackId)?.channel.tap;
  }

  applyRouting(tracks: readonly ProjectTrack[]): void {
    const inputFor = (id: string | null) => (id === null ? this.output : this.tracks.get(id)!.input);
    // Remove obsolete edges first so reversing a bus chain never introduces a temporary cycle.
    for (const track of tracks) {
      const runtime = this.tracks.get(track.id)!;
      if (runtime.outputDestination !== inputFor(track.routing.outputBusId)) {
        runtime.channel.output.disconnect();
        this.outputDelays.get(runtime)?.disconnect();
        runtime.outputDestination = undefined;
      }
      for (const [id, entry] of runtime.sends) {
        if (track.routing.sends.some(({ busId }) => busId === id) && entry.target === this.tracks.get(id)) continue;
        entry.send.dispose();
        runtime.sends.delete(id);
      }
    }
    for (const track of tracks) {
      const runtime = this.tracks.get(track.id)!;
      if (!runtime.outputDestination) {
        runtime.outputDestination = inputFor(track.routing.outputBusId);
        const delay = this.outputDelays.get(runtime);
        if (delay) {
          runtime.channel.output.connect(delay);
          delay.connect(runtime.outputDestination);
        } else runtime.channel.output.connect(runtime.outputDestination);
      }
      for (const { busId, gain } of track.routing.sends) {
        if (runtime.sends.has(busId)) continue;
        const target = this.tracks.get(busId)!;
        runtime.sends.set(busId, { target, send: runtime.channel.send(this.sendBus, target.sendName, gain) });
      }
    }
  }

  /**
   * Connect each insert's sidechains: the source track's tap (pre-fader is the end of its inserts, post-fader its channel's `tap`) feeds the live insert's named input through a fade gain. A sidechain whose source
   * is not in `tracks` (deleted) or whose insert lacks the input connects nothing and is listed in `sidechainProblems` and warned about once. A track in `tracks` that has no runtime yet is left for the next call.
   * Run it wherever the routing is applied, before `applyLatency`.
   */
  applySidechains(tracks: readonly ProjectTrack[]): void {
    const problems: SidechainProblem[] = [];
    const wanted = new Map<string, Omit<KeyWire, "gain" | "delay">>();
    const names = new Map(tracks.map((track) => [track.id, track.name]));
    for (const track of tracks) {
      const to = this.tracks.get(track.id);
      if (!to) continue;
      for (const { slotId, jack, source } of trackSidechains(track)) {
        const key = wireKey(track.id, slotId, jack);
        const from = this.tracks.get(source.trackId);
        const problem = (reason: SidechainProblem["reason"], message: string) =>
          problems.push({ trackId: track.id, slotId, jack, source, reason, message });
        if (!names.has(source.trackId)) {
          problem(
            "source-missing",
            `Sidechain "${jack}" of insert "${slotId}" on track "${track.name}" is keyed by a track that is gone (${source.trackId}); the input is silent.`,
          );
          continue;
        }
        if (!from || !to.effects.hasEffect(slotId)) continue;
        const dest = to.effects.keyInput(slotId, jack);
        if (!dest) {
          const have = to.effects.keyJacks(slotId);
          problem(
            "input-missing",
            `Insert "${slotId}" on track "${track.name}" has no sidechain input "${jack}" (${have.length ? `it has ${have.map((name) => `"${name}"`).join(", ")}` : "it has none"}); the key from "${names.get(source.trackId)}" connects nothing.`,
          );
          continue;
        }
        const tap = source.tap === "pre-fader" ? from.effects.output : from.channel.tap;
        wanted.set(key, { trackId: track.id, slotId, jack, source, from, to, tap, dest });
      }
    }
    for (const [key, wire] of this.keyWires) {
      const next = wanted.get(key);
      if (next && next.from === wire.from && next.to === wire.to && next.tap === wire.tap && next.dest === wire.dest) continue;
      this.keyWires.delete(key);
      this.releaseWire(wire, true);
    }
    for (const [key, next] of wanted) if (!this.keyWires.has(key)) this.keyWires.set(key, this.connectWire(next));
    // the problems are readable before their warnings are written, so a view can localize a warning from them
    const before = this.problemCell.value;
    if (before.length !== problems.length || before.some((item, index) => item.message !== problems[index]!.message))
      this.problemCell.value = Object.freeze(problems.map((item) => Object.freeze(item)));
    const live = new Set(problems.map(({ trackId, slotId, jack, reason }) => `${wireKey(trackId, slotId, jack)}\u0000${reason}`));
    for (const id of [...this.reported]) if (!live.has(id)) this.reported.delete(id);
    for (const problem of problems) {
      const id = `${wireKey(problem.trackId, problem.slotId, problem.jack)}\u0000${problem.reason}`;
      if (this.reported.has(id)) continue;
      this.reported.add(id);
      this.report.warn(problem.message, problem.reason === "source-missing" ? "sidechain.source-missing" : "sidechain.input-missing");
    }
  }

  private connectWire(wire: Omit<KeyWire, "gain" | "delay">): KeyWire {
    const running = !isOffline(this.context) && this.context.state === "running" && this.context.currentTime > 0;
    const gain = new GainNode(this.context, { gain: running ? 0 : 1 });
    wire.tap.connect(gain);
    gain.connect(wire.dest);
    if (running) {
      const now = this.context.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(1, now + KEY_FADE_SECONDS);
    }
    return { ...wire, gain };
  }

  /** Disconnects a key; with `fade` (a live change) the gain ramps to silence first and the nodes go a little later, so the detector never sees a step. */
  private releaseWire(wire: KeyWire, fade: boolean): void {
    const finish = () => {
      try {
        wire.tap.disconnect(wire.gain);
      } catch {
        // already disconnected
      }
      wire.gain.disconnect();
      wire.delay?.disconnect();
    };
    if (!fade || isOffline(this.context) || this.context.state !== "running") return finish();
    const now = this.context.currentTime;
    wire.gain.gain.cancelScheduledValues(now);
    wire.gain.gain.setValueAtTime(wire.gain.gain.value, now);
    wire.gain.gain.linearRampToValueAtTime(0, now + KEY_FADE_SECONDS);
    const timer = setTimeout(
      () => {
        this.fades.delete(timer);
        finish();
      },
      KEY_FADE_SECONDS * 1000 + 60,
    );
    this.fades.add(timer);
  }

  private setKeyDelay(wire: KeyWire, samples: number): void {
    if (!wire.delay) {
      if (samples <= 0) return;
      wire.delay = new DelayNode(this.context, { maxDelayTime: MAX_COMPENSATION_SECONDS });
      wire.gain.disconnect(wire.dest);
      wire.gain.connect(wire.delay);
      wire.delay.connect(wire.dest);
    }
    wire.delay.delayTime.value = samples / this.context.sampleRate;
  }

  /**
   * Align the tracks: solve the routing for each edge's compensation and set it on that edge's delay. A track's output edge delays between its channel output and its
   * destination; a send edge delays inside the Send. An edge gets a delay node the first time it needs more than 0 samples. An edge that needs more than one second
   * is clamped and its track is warned about once. Meters and taps read before these delays. Reports the master's total lag.
   */
  applyLatency(): void {
    const tracks = this.project().tracks.filter((track) => this.tracks.has(track.id));
    const own = new Map(tracks.map((track) => [track.id, ownLatency(this.tracks.get(track.id)!)]));
    const live = (id: string | null) => id === null || this.tracks.has(id);
    const edges: LatencyEdge[] = [];
    for (const track of tracks) {
      if (live(track.routing.outputBusId)) edges.push({ id: `${track.id}>`, from: track.id, to: track.routing.outputBusId });
      for (const { busId } of track.routing.sends) if (live(busId)) edges.push({ id: `${track.id}>${busId}`, from: track.id, to: busId });
    }
    const keys: KeyEdge[] = [];
    for (const [id, wire] of this.keyWires)
      keys.push({
        id,
        from: wire.from.id,
        to: wire.to.id,
        offset: ownLatency(wire.to) - wire.to.effects.latency + wire.to.effects.latencyBefore(wire.slotId),
      });
    const { delays, total, leads } = solveLatency({ own, edges, keys });
    const limit = MAX_COMPENSATION_SECONDS * this.context.sampleRate;
    const capped = (samples: number) => (samples > limit ? limit : samples);
    for (const track of tracks) {
      const runtime = this.tracks.get(track.id)!;
      const needed = [
        delays.get(`${track.id}>`) ?? 0,
        ...track.routing.sends.map(({ busId }) => delays.get(`${track.id}>${busId}`) ?? 0),
        leads.get(track.id) ?? 0,
        ...[...this.keyWires].filter(([, wire]) => wire.to === runtime).map(([id]) => delays.get(id) ?? 0),
      ];
      if (needed.some((samples) => samples > limit)) {
        if (!this.clamped.has(runtime)) {
          this.clamped.add(runtime);
          this.report.warn(
            `Track "${track.name}" needs ${Math.ceil(Math.max(...needed))} samples of latency compensation, more than the 1 second limit: its compensation is clamped to 1 second.`,
            "latency.clamped",
          );
        }
      } else this.clamped.delete(runtime);
      const lead = capped(leads.get(track.id) ?? 0);
      if (lead > 0 || this.leading.has(runtime)) {
        runtime.effects.setLead(lead);
        this.leading.add(runtime);
      }
      this.setOutputDelay(runtime, capped(delays.get(`${track.id}>`) ?? 0));
      for (const [busId, { send }] of runtime.sends) send.setCompensation(capped(delays.get(`${track.id}>${busId}`) ?? 0));
    }
    for (const [id, wire] of this.keyWires) this.setKeyDelay(wire, capped(delays.get(id) ?? 0));
    this.report.latency(total, own);
  }

  private setOutputDelay(runtime: TrackRuntime, samples: number): void {
    let delay = this.outputDelays.get(runtime);
    if (!delay) {
      if (samples <= 0 || !runtime.outputDestination) return;
      delay = new DelayNode(this.context, { maxDelayTime: MAX_COMPENSATION_SECONDS });
      this.outputDelays.set(runtime, delay);
      runtime.channel.output.disconnect(runtime.outputDestination);
      runtime.channel.output.connect(delay);
      delay.connect(runtime.outputDestination);
    }
    delay.delayTime.value = samples / this.context.sampleRate;
  }

  applyMaster(): void {
    const volume = this.project().masterVolume;
    if (volume === this.masterVolume) return;
    if (this.masterVolume === undefined) this.output.gain.setValueAtTime(volume, this.context.currentTime);
    else smoothGain(this.context, this.output.gain, volume);
    this.masterVolume = volume;
  }

  /** Write Project's master volume, gain, pan, mute, solo and send values into the strips. */
  applyMixer(): void {
    this.applyMaster();
    const tracks = this.project().tracks;
    const solo = soloRouting(tracks);
    for (const track of tracks) {
      const runtime = this.tracks.get(track.id);
      if (!runtime) continue;
      const { params } = runtime.channel;
      batch(() => {
        params.gain.value = track.volume;
        // A parameter an automation lane drives keeps what the lane gives it.
        const driven = (parameterId: string) => runtime.automated.has(laneId(mixerDeviceId(track.id), parameterId));
        if (!driven("pan")) params.pan.value = track.pan;
        params.muted.value = track.muted || !solo.strip(track);
        params.outputEnabled.value = solo.edge(track, track.routing.outputBusId);
        for (const { busId, gain } of track.routing.sends) {
          const send = runtime.sends.get(busId)?.send;
          if (!send) continue;
          if (!driven(`send:${busId}`)) send.params.gain.value = gain;
          send.params.enabled.value = solo.edge(track, busId);
        }
      });
    }
  }
}
