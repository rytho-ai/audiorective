import { ManualTickSource } from "@audiorective/clock";
import { warpStartLead } from "./clip-scheduler";
import { isEffectInsertWarning } from "./internal/effect-warning";
import { awaitsPitchRender, type Project } from "./model";
import { allClips } from "./project-lookup";
import { Workspace } from "./runtime";
import { makeWarning, type WorkspaceWarning } from "./workspace-warning";

const RENDER_QUANTUM = 128;
const TICK_INTERVAL = 0.025;

/**
 * Frames an offline render of `project` may start after frame 0: a warped `"stretch"` clip needs a lead of its own before it sounds, as live (`warpStartLead`), so a render that holds one
 * runs that many frames more and drops them from the front. Zero for a project without one.
 */
export function warpLeadFrames(project: Project, sampleRate: number): number {
  const stretches = project.tracks.some((track) => track.clips.some((clip) => clip.kind === "audio" && clip.warp?.mode === "stretch"));
  return stretches ? Math.ceil(warpStartLead * sampleRate) + RENDER_QUANTUM : 0;
}

/** Abort handling shared by the offline mix renders: `hold` makes any wait reject the moment the signal aborts. */
export class RenderControl {
  private readonly interrupted: Promise<never>;
  private readonly cancel: () => void;

  constructor(
    readonly name: string,
    readonly signal?: AbortSignal,
  ) {
    let interrupt!: (error: unknown) => void;
    this.interrupted = new Promise<never>((_, reject) => (interrupt = reject));
    this.interrupted.catch(() => undefined);
    this.cancel = () => interrupt(new DOMException(`${name} was cancelled.`, "AbortError"));
    signal?.addEventListener("abort", this.cancel, { once: true });
  }

  readonly checkAbort = (): void => {
    if (this.signal?.aborted) throw new DOMException(`${this.name} was cancelled.`, "AbortError");
  };

  hold = <T>(promise: Promise<T>): Promise<T> => Promise.race([promise, this.interrupted]);

  dispose(): void {
    this.signal?.removeEventListener("abort", this.cancel);
  }
}

/**
 * What `renderSnapshotFrames` returns: the stereo frames and the warnings of the render's own Workspace that did not stop it (a custom insert that passed dry), as sentences and,
 * in the same order and count, as the `WorkspaceWarning` entries they come from.
 */
export type RenderedFrames = Readonly<{ channels: Float32Array[]; warnings: readonly string[]; warningEntries: readonly WorkspaceWarning[] }>;

/** The warnings of several renders as one list, each sentence once, in order. */
export const mergeWarnings = (...lists: readonly (readonly string[])[]): readonly string[] => [...new Set(lists.flat())];

/** The warning entries of several renders as one list, each sentence once (the first entry for it wins), in order: the entries of `mergeWarnings` for the same lists. */
export const mergeWarningEntries = (...lists: readonly (readonly WorkspaceWarning[])[]): readonly WorkspaceWarning[] => {
  const seen = new Set<string>();
  return lists.flat().filter((entry) => !seen.has(entry.message) && !!seen.add(entry.message));
};

/**
 * Render `frameCount` stereo frames of `snapshot` from frame `from`, on a fresh OfflineAudioContext with the live workspace's devices. Frame 0 of the result is the timeline frame `from`
 * even when tracks carry latency: the context runs `workspace.cells.latency` extra frames and the render workspace's own lag is dropped from the front. A render workspace that reports more
 * latency than the live one throws, because the context could not be sized for it. `onProgress` receives the share of this render done so far, after each tick step.
 *
 * A custom insert that cannot be built (no definition, a failing `create` or load, a lane it cannot follow) passes dry in the render exactly as it does live, and its warning is returned in `warnings`.
 * Every other warning (a WebCLAP plug-in with no bundle, one that fails to load, a missing generator, a clamped compensation) still refuses the render, because the result would silently lack that part of the song.
 */
export async function renderSnapshotFrames(
  workspace: Workspace,
  snapshot: Project,
  control: RenderControl,
  from: number,
  frameCount: number,
  onProgress?: (fraction: number) => void,
): Promise<RenderedFrames> {
  const { hold, checkAbort, name } = control;
  const { signal } = control;
  const sampleRate = workspace.context.sampleRate;
  // The audible output lags the timeline by the workspace's latency: render that many frames more, then drop the lag.
  const allowed = Math.ceil(workspace.cells.latency.value);
  const lead = warpLeadFrames(snapshot, sampleRate);
  const length = frameCount + allowed + lead;
  const context = new OfflineAudioContext(2, length, sampleRate);
  const ticks = new ManualTickSource();
  let render: Workspace | undefined;
  let lag = 0;
  let rendering: Promise<AudioBuffer> | undefined;
  try {
    const creating = Workspace.create(context as unknown as AudioContext, snapshot, {
      ...workspace.deviceOptions,
      pitchFilters: workspace.cells.pitchFilters.value,
      destination: context.destination,
      tickSource: ticks,
    });
    creating.then((created) => (signal?.aborted ? created.dispose() : undefined)).catch(() => undefined);
    render = await hold(creating);
    // A sidechain with no source renders silent keys, as playing does: it is reported by the Workspace, not a reason to refuse the render.
    const sidechains = new Set(
      render.cells.warningEntries.value.filter((entry) => entry.code.startsWith("sidechain.")).map((entry) => entry.message),
    );
    const unresolved = render.cells.warnings.value.filter((message) => !isEffectInsertWarning(message) && !sidechains.has(message));
    if (unresolved.length) throw new Error(`${name} has unresolved devices: ${unresolved.join(" ")}`);
    lag = Math.ceil(render.cells.latency.value);
    if (lag > allowed)
      throw new Error(
        `${name} needs ${lag} frames of latency compensation but the workspace reported ${allowed}; an edit arrived meanwhile: await flush() (or sync() after a failed one), then render again.`,
      );
    // Before the first window is scheduled, so a stretch node holds a change before rendering starts.
    await hold(render.prepareRender());
    render.seek(from / sampleRate);
    await hold(render.play());
    // The frame the timeline frame `from` starts at: a warped stretch clip at the start moves it by its lead.
    const start = Math.round(render.transport.timeline.beatToTime(render.project.tempoMap.secondsToBeat(from / sampleRate)) * sampleRate);
    ticks.tick();
    await hold(render.renderSettled());
    let tickIndex = 1;
    let previous = 0;
    const nextStop = (): number | undefined => {
      previous = Math.max(Math.ceil((tickIndex++ * TICK_INTERVAL * sampleRate) / RENDER_QUANTUM) * RENDER_QUANTUM, previous + RENDER_QUANTUM);
      return previous < length ? previous : undefined;
    };
    const suspendAt = (frame: number) => context.suspend((frame - RENDER_QUANTUM / 2) / sampleRate);
    let stop = nextStop();
    let suspended = stop === undefined ? undefined : suspendAt(stop);
    suspended?.catch(() => undefined);
    rendering = context.startRendering();
    void rendering.catch(() => undefined);
    while (stop !== undefined && suspended) {
      await hold(Promise.race([suspended, rendering]));
      checkAbort();
      ticks.tick();
      await hold(render.renderSettled());
      onProgress?.(Math.min(1, stop / length));
      stop = nextStop();
      suspended = stop === undefined ? undefined : suspendAt(stop);
      suspended?.catch(() => undefined);
      await context.resume();
    }
    const buffer = await hold(rendering);
    checkAbort();
    const channels = [buffer.getChannelData(0), buffer.getChannelData(1)];
    // What the render workspace says about how it played a warped clip (a stretch clip that played by repitch) is reported with the dry inserts.
    const reported = (message: string, code: string) => isEffectInsertWarning(message) || code.startsWith("warp.");
    const entries = render.cells.warningEntries.value.filter((entry) => reported(entry.message, entry.code));
    // The live Workspace waited for these renders, so a clip still on its stand-in is one that could not be stretched.
    const changed = [...allClips(snapshot)].filter(awaitsPitchRender);
    if (changed.length)
      entries.push(
        makeWarning(
          `${changed.length} audio ${changed.length === 1 ? "clip whose warp was turned off is" : "clips whose warp was turned off are"} rendered with a changed pitch (varispeed), because the stretch could not be rendered.`,
          "stretch.varispeed",
        ),
      );
    return {
      channels:
        lag === 0 && allowed === 0 && start === 0 ? channels : channels.map((channel) => channel.slice(start + lag, start + lag + frameCount)),
      warnings: entries.map((entry) => entry.message),
      warningEntries: entries,
    };
  } finally {
    render?.dispose();
    if (rendering && context.state === "suspended") await context.resume().catch(() => undefined);
  }
}
