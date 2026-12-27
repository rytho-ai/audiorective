import type { LoudnessResult } from "@audiorective/analysis";
import { measureLoudness } from "@audiorective/analysis/loudness";
import { pcmFromAudioBuffer, resamplePCM, type PCMData } from "@audiorective/core";
import { decodeWav } from "./internal/wav";
import { xmlSafeName } from "./midi-file";
import { mergeWarningEntries, RenderControl, renderSnapshotFrames } from "./offline-render";
import { makeWarning, type WorkspaceWarning } from "./workspace-warning";
import { instrumentDevice, renderSnapshot, type Project, type ProjectAudio, type ProjectTrack } from "./model";
import type { ProjectVersion, TimeRange } from "./project-edits";
import { timeRangeKind } from "./ripple-delete";
import type { Workspace } from "./runtime";

/** A file to import: a `File` or `Blob` from an input or a drop, or bytes with the name to give the track. */
export type AudioFileInput =
  | Blob
  | File
  | Readonly<{
      name: string;
      /** Encoded audio file bytes, decoded and resampled to the Workspace sample rate on import. */
      bytes: Uint8Array;
    }>;

export type ImportAudioFilesOptions = Readonly<{
  /** The project beat where every clip starts. Default 0. */
  atBeat?: number;
}>;

export type ImportAudioFilesResult = Readonly<{
  /** The new audio tracks in file order, as the project holds them after the import. */
  tracks: readonly ProjectTrack[];
  /** Workspace sample rate in hertz, shared by all imported clips. */
  sampleRate: number;
}>;

async function decode(workspace: Workspace, bytes: Uint8Array, label: string): Promise<ProjectAudio> {
  const riff =
    bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WAVE";
  if (riff) {
    try {
      return decodeWav(bytes);
    } catch {
      // A WAV flavour we do not read ends up with the browser's decoder, like any other format.
    }
  }
  try {
    const buffer = await workspace.context.decodeAudioData(bytes.slice().buffer);
    return pcmFromAudioBuffer(buffer, { copy: true });
  } catch {
    throw new Error(`importAudioFiles could not decode "${label}": the browser does not read this audio format.`);
  }
}

/**
 * Adds one audio track and one clip per file to the Workspace's project, named after the file without its extension, all starting at `atBeat`, as one undoable edit.
 * WAV files (8/16/24/32-bit integer, 32/64-bit float) are read directly and resampled to the Workspace's sample rate with core's `resamplePCM` (a Kaiser-windowed sinc), frame 0 to frame 0, so files that start together stay together and their leading silence is kept.
 * Other formats go through the browser's decoder, which already resamples to the Workspace's rate.
 * The new tracks join the running Workspace by themselves, without stopping playback; `await workspace.flush()` waits until they are in it. The edit is labelled `Import audio files`. Entries are `Blob`, `File` or `{ name, bytes }`, and the result is `{ tracks, sampleRate }`.
 * A 44.1 kHz and a 48 kHz file of the same length end up with the same number of frames, so nothing drifts over a long song. `resamplePCM` is a deterministic Kaiser-windowed sinc (about -90 dB aliasing), so a 4-minute stereo file takes a couple of seconds on the main thread; open the Workspace at the file's rate to skip resampling.
 */
export async function importAudioFiles(
  workspace: Workspace,
  files: readonly AudioFileInput[],
  options: ImportAudioFilesOptions = {},
): Promise<ImportAudioFilesResult> {
  const atBeat = options.atBeat ?? 0;
  if (!Number.isFinite(atBeat) || atBeat < 0) throw new RangeError("importAudioFiles atBeat must be finite beats >= 0.");
  if (!Array.isArray(files)) throw new TypeError("importAudioFiles needs a list of files.");
  const rate = workspace.context.sampleRate;
  const decoded: { name: string; audio: ProjectAudio }[] = [];
  for (const [index, file] of files.entries()) {
    const given = (file as { name?: unknown }).name;
    const raw = typeof given === "string" ? given : "";
    const bytes =
      file instanceof Blob
        ? new Uint8Array(await file.arrayBuffer())
        : file && (file as { bytes?: unknown }).bytes instanceof Uint8Array
          ? (file as { bytes: Uint8Array }).bytes
          : undefined;
    if (!bytes) throw new TypeError("importAudioFiles takes Blobs, Files or { name, bytes }.");
    const label = raw || `file ${index + 1}`;
    const audio = resamplePCM(await decode(workspace, bytes, label), rate);
    if (!audio.channels[0]?.length) throw new Error(`importAudioFiles found no audio in "${label}".`);
    decoded.push({ name: xmlSafeName(raw.replace(/\.[^./\\]+$/, "")) || `Audio ${index + 1}`, audio });
  }
  const project = workspace.project;
  const created: string[] = [];
  project.edit("Import audio files", () => {
    const seconds = project.tempoMap.beatToSeconds(atBeat);
    for (const { name, audio } of decoded) {
      const track = project.addTrack(name, "audio");
      project.addAudioClip(track.id, audio, seconds, { name });
      created.push(track.id);
    }
  });
  return Object.freeze({ tracks: project.tracks.filter((track) => created.includes(track.id)), sampleRate: rate });
}

export type RenderStemsOptions = Readonly<{
  /** Half-open beats or seconds to render. Default: from 0 to the end of the last clip. */
  range?: TimeRange;
  /** Seconds added after the range so reverbs and delays ring out. Default 2. */
  tailSeconds?: number;
  /** Also return the full mix, rendered the same way. Default true. */
  includeMix?: boolean;
  /** Version to render; a mismatch returns conflict without rendering, while omission uses the current version. */
  expectedVersion?: ProjectVersion;
  /** Pass every stem and the mix through the master stage (the master volume). Default true. `false` returns them before that stage, as the exported stems are taken, so the master volume does not apply to any of them. */
  includeMaster?: boolean;
  /** Cancels the offline render with AbortError; omitted to render until completion. */
  signal?: AbortSignal;
  /** Receives render progress from 0 to 1 across every stem and the mix, at most about once per percent and never backward; 1 is sent once, when the last render is done. Omitted for no notifications. A cancelled or failed render never sends 1. */
  onProgress?: (fraction: number) => void;
}>;

export type StemsResult = Readonly<
  | {
      /** Outcome tag; rendered carries audio and conflict carries the current version without rendering. */
      status: "rendered";
      /** Project version captured for rendering, or the current version when a conflict prevents rendering. */
      version: ProjectVersion;
      /** Sample rate in hertz shared by every returned stem and the optional mix. */
      sampleRate: number;
      /** One entry per audio and MIDI track, in track order. A muted track, or a MIDI track with no instrument plug-in, `instruments` entry, patch or saved sampler, has a silent stem. */
      stems: readonly Readonly<{
        /** Opaque ID of the source audio or MIDI track. */
        trackId: string;
        name: string;
        /** Stereo PCM after the track chain, output buses and master (unless `includeMaster` is false); excludes send returns. */
        audio: PCMData;
        /** Integrated loudness, true peak and sample peak of `audio` (BS.1770-4); each is null where undefined (a silent stem, or under 0.4 seconds for loudness). */
        loudness: LoudnessResult;
      }>[];
      /** The full mix as heard (mute, solo, sends, buses, master); absent when `includeMix` is false. */
      mix?: PCMData;
      /** The loudness of `mix` (BS.1770-4), same fields as a stem's `loudness`; absent when `includeMix` is false. */
      mixLoudness?: LoudnessResult;
      /** Duration in seconds of every stem and the optional mix, including the effect tail. */
      durationSeconds: number;
      /** One sentence per silent stem with its reason (muted, or a MIDI track with no instrument or plug-in), then one per custom insert that passed dry in the render (no definition in the Workspace, a failing `create` or load, a lane it cannot follow); empty when every stem can sound and every insert played. */
      warnings: readonly string[];
      /** The same warnings as `warnings`, in the same order and count (`warningEntries[i].message === warnings[i]`), each with a stable `code` and a `severity` (see `WORKSPACE_WARNING_CODES`): `stem.muted`, `stem.no-instrument`, `effect.insert-dry`. */
      warningEntries: readonly WorkspaceWarning[];
    }
  | {
      /** Outcome tag; rendered carries audio and conflict carries the current version without rendering. */
      status: "conflict";
      /** Project version captured for rendering, or the current version when a conflict prevents rendering. */
      version: ProjectVersion;
      /** Human-readable explanation of the version conflict; no audio was rendered. */
      reason: string;
    }
>;

/**
 * Render each audio and MIDI track of the song to a file of its own, all with the same start and the same length, plus the full mix. The live song keeps playing and is not changed.
 * A stem is the track alone through its own chain (clips, volume and automation, pan, inserts, devices and instruments) and on through the bus it outputs to,
 * so a submix bus's processing and the master volume are in it. Its sends are not: send returns (effect buses) are only in `mix`. Mute applies (a muted track has a silent stem), solo is ignored.
 * Because buses and sends are shared, the stems add up to the mix only when no send, effect bus or non-linear master or bus processing is involved.
 * The result's `audio` is stereo PCM; save it with `encodeWav`. Every stem carries `loudness` and the result carries `mixLoudness` (absent without the mix): `{ integratedLUFS, truePeakDbTP, samplePeakDbFS }` of that PCM (`null` where a level does not exist: a silent stem, or under 0.4 seconds for loudness).
 * All stems and the mix start at the same frame and have the same length. Bus tracks have no stem. A muted track, or a MIDI track with nothing to play its notes, has a silent stem of the same length (it is listed, so the file set is complete); `result.warnings` holds one sentence for each (`warningEntries` the same list with codes `stem.muted` and `stem.no-instrument`), followed by one for each custom insert that passed dry in the render.
 * A muted track is not rendered, so it adds no time. A 3-minute song with several tracks takes minutes, so pass `onProgress` and `signal` to a progress bar with a Cancel button.
 */
export async function renderStems(workspace: Workspace, options: RenderStemsOptions = {}): Promise<StemsResult> {
  const { expectedVersion, signal } = options;
  const tailSeconds = options.tailSeconds ?? 2;
  const includeMix = options.includeMix ?? true;
  if (!Number.isFinite(tailSeconds) || tailSeconds < 0) throw new RangeError("renderStems tailSeconds must be finite seconds >= 0.");
  if (options.range !== undefined && !timeRangeKind(options.range))
    throw new RangeError("renderStems needs a range with 0 <= startBeat < endBeat or 0 <= startSeconds < endSeconds.");
  const control = new RenderControl("renderStems", signal);
  const { checkAbort } = control;
  const snapshots: Project[] = [];
  try {
    checkAbort();
    const live = await workspace.renderCheckpoint();
    checkAbort();
    const version = live.cells.version.value;
    if (expectedVersion !== undefined && version !== expectedVersion)
      return { status: "conflict", version, reason: "The project changed since this version was read." };
    const sampleRate = workspace.context.sampleRate;
    const tempo = live.tempoMap;
    let startSeconds = 0;
    let endSeconds = 0;
    if (options.range) {
      const range = options.range;
      if ("startSeconds" in range) [startSeconds, endSeconds] = [range.startSeconds, range.endSeconds];
      else [startSeconds, endSeconds] = [tempo.beatToSeconds(range.startBeat), tempo.beatToSeconds(range.endBeat)];
    } else {
      for (const track of live.tracks)
        for (const clip of track.clips)
          endSeconds = Math.max(
            endSeconds,
            clip.kind === "midi" && clip.timeBase === "beats" ? tempo.beatToSeconds(clip.time + clip.duration) : clip.time + clip.duration,
          );
    }
    const startFrame = Math.round(startSeconds * sampleRate);
    const frames = Math.round(endSeconds * sampleRate) - startFrame + Math.round(tailSeconds * sampleRate);
    if (frames < 1) throw new RangeError("renderStems needs at least one frame to render: the song is empty and tailSeconds is 0.");
    const passedDry: WorkspaceWarning[] = [];
    const renderCount = live.tracks.filter((track) => track.kind !== "bus" && !track.muted).length + (includeMix ? 1 : 0);
    let rendersDone = 0;
    let reported = 0;
    const report = (fraction: number) => {
      // A render's last step stops short of its final frame, so this stays below 1 until every render is done.
      const overall = (rendersDone + fraction) / Math.max(renderCount, 1);
      if (overall - reported < 0.01) return;
      reported = overall;
      options.onProgress?.(overall);
    };
    const render = async (prepare?: (copy: Project) => void) => {
      const copy = renderSnapshot(live);
      snapshots.push(copy);
      if (options.includeMaster === false) copy.setMasterVolume(1);
      prepare?.(copy);
      const { channels, warningEntries: dry } = await renderSnapshotFrames(workspace, copy, control, startFrame, frames, report);
      checkAbort();
      rendersDone++;
      snapshots.pop();
      copy.dispose();
      passedDry.push(...dry);
      return { sampleRate, channels } satisfies PCMData;
    };
    const stems: { trackId: string; name: string; audio: PCMData; loudness: LoudnessResult }[] = [];
    const warnings: WorkspaceWarning[] = [];
    const { instruments } = workspace.deviceOptions;
    for (const track of live.tracks) {
      if (track.kind === "bus") continue;
      if (track.muted) warnings.push(makeWarning(`Track "${track.name}" is muted, so its stem is silent.`, "stem.muted"));
      else if (
        track.kind === "midi" &&
        !instrumentDevice(track) &&
        !track.sampler &&
        !track.patch &&
        !(typeof instruments === "function" ? instruments(track) : instruments?.[track.id])
      )
        warnings.push(makeWarning(`Track "${track.name}" has no instrument or plug-in, so its stem is silent.`, "stem.no-instrument"));
      const audio = track.muted
        ? { sampleRate, channels: [new Float32Array(frames), new Float32Array(frames)] }
        : await render((copy) => {
            for (const other of copy.tracks) if (other.solo && other.id !== track.id) copy.setTrackSolo(other.id, false);
            copy.setTrackSolo(track.id, true);
            copy.setTrackRouting(track.id, { outputBusId: track.routing.outputBusId, sends: [] });
          });
      stems.push({ trackId: track.id, name: track.name, audio, loudness: measureLoudness(audio) });
    }
    const mix = includeMix ? await render() : undefined;
    checkAbort();
    options.onProgress?.(1);
    const all = [...warnings, ...mergeWarningEntries(passedDry)];
    return {
      status: "rendered",
      version,
      sampleRate,
      stems,
      ...(mix ? { mix, mixLoudness: measureLoudness(mix) } : {}),
      durationSeconds: frames / sampleRate,
      warnings: all.map((entry) => entry.message),
      warningEntries: all,
    };
  } finally {
    control.dispose();
    for (const copy of snapshots) copy.dispose();
  }
}
