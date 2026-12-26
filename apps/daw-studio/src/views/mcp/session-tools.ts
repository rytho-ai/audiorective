/**
 * The agent's tools for playing: read the Session, launch and stop its clips, and run the transport. They drive the launcher and the
 * transport the way the Session view does (../session/play.ts). Playing is runtime state: nothing here is saved or goes into Undo.
 * Tools never change the person's view, selected track, quantize setting or Loop / One-shot choice.
 */
import type { McpTool, McpToolResult } from "@audiorective/daw/mcp";
import { sessionFor, type ProjectTrack } from "@audiorective/daw/project";
import type { ClipEvent, QueuedChange } from "@audiorective/launcher";
import { audioBlockedResult } from "@audiorective/mcp/page";
import type { App } from "../../app";
import { recordPhase } from "../record/state";
import { chosenQuantize, clipLoop, ensurePlaying, launchScene, launchSlots, slotRec, type Quantize, type SlotClip } from "../session/play";
import { fail, isRecord, ok, unknownFields } from "./tools";

const QUANTIZE_IDS = ["none", "4n", "2n", "1m", "2m", "4m", "8m"] as const;
const NEXT = ["4n", "1m", "4m", "8m"] as const;
const ACTIONS = ["play", "pause", "stop"] as const;
/** How long a launch waits for the audio of a file-backed clip to be read into memory. */
const READY_WAIT_MS = 2000;
/** A beat this close before a bar line is that line: the slack of a round trip through audio time. */
const BEAT_SLACK = 1e-4;

/** A slot of the Session grid that holds a clip. */
interface Slot {
  trackId: string;
  sceneId: string;
  clipId: string;
}

const round = (v: number) => Math.round(v * 100) / 100;
const recording = () => recordPhase.value !== "idle" || slotRec.value !== null;
const startScreen = () => document.body.dataset.start === "open";
const START_SCREEN = "No song is open: the start screen is showing. Ask the person to open or create a song, then call again.";
const RECORDING =
  "A recording is in progress, and this would start, pause or stop the transport under it. Wait until session_status reports recording: false, then call again.";

const launchableTracks = (app: App): ProjectTrack[] => app.project.tracks.filter((t): t is ProjectTrack => t.kind === "midi" || t.kind === "audio");

function slots(app: App): Slot[] {
  const session = sessionFor(app.project);
  const tracks = launchableTracks(app);
  return session.scenes.flatMap((scene) =>
    tracks.flatMap((track) => {
      const clip = session.clipAt({ trackId: track.id, sceneId: scene.id });
      return clip ? [{ trackId: track.id, sceneId: scene.id, clipId: clip.id }] : [];
    }),
  );
}

const sceneList = (app: App) =>
  sessionFor(app.project)
    .scenes.map((s) => `${s.id} (${s.name})`)
    .join(", ") || "none";
const trackList = (app: App) =>
  launchableTracks(app)
    .map((t) => `${t.id} (${t.name})`)
    .join(", ") || "none";

/** 1-based bar at a beat of the transport. */
const barAt = (app: App, beat: number) => app.ws.transport.bars.barAt(beat + BEAT_SLACK).bar + 1;
const secondsUntil = (app: App, when: number) => round(Math.max(0, when - app.ctx.currentTime));

/** Where the boundary at audio time `when` is; null when the transport is not playing. */
function landing(app: App, when: number | null | undefined) {
  return when === null || when === undefined
    ? null
    : { bar: barAt(app, app.ws.transport.timeline.timeToBeat(when)), inSeconds: secondsUntil(app, when) };
}

/** A waiting launch or stop as the agent reads it. */
function waiting(app: App, change: QueuedChange) {
  const clip = change.clip;
  return {
    trackId: change.track.name,
    action: clip ? ("launch" as const) : ("stop" as const),
    ...(clip ? { clipId: clip.name, sceneId: sessionFor(app.project).scenes[clip.index]?.id } : {}),
    atBar: change.beat === null ? null : barAt(app, change.beat),
    inSeconds: change.when === null || app.ws.transport.state.value !== "playing" ? null : secondsUntil(app, change.when),
  };
}

/** Runs `command` and returns the launches and stops it queued. */
async function queuedBy(app: App, command: () => unknown): Promise<ClipEvent[]> {
  const launcher = app.ws.cells.session.value;
  const events: ClipEvent[] = [];
  const hear = (e: Event) => void events.push(e as ClipEvent);
  launcher.addEventListener("queued", hear);
  try {
    await command();
  } finally {
    launcher.removeEventListener("queued", hear);
  }
  return events;
}

/** Calls `run` at the next bar line the transport passes, also after a jump or a tempo change. Returns a stop function. */
function onBar(app: App, run: () => void): () => void {
  const { transport } = app.ws;
  let from = transport.beat + BEAT_SLACK;
  return transport.attach({
    // Looking at every tick is close enough: the answer takes the agent seconds to act on.
    schedule() {
      if (transport.bars.barAt(transport.beat).barStart >= from) run();
    },
    transport({ type, beat }) {
      if (type === "seek" || type === "start") from = beat + BEAT_SLACK;
    },
  });
}

/** What plays and waits on each track, and the transport, as comparable strings. */
function glance(app: App): Map<string, string> {
  const { tracks } = app.ws.cells.session.value;
  return new Map([
    [TRANSPORT, app.ws.transport.state.value],
    ...Object.values(tracks).map(({ name, playing, queued }): [string, string] => {
      const change = queued.value;
      return [name, JSON.stringify([playing.value?.name, change && [change.clip?.name, change.beat]])];
    }),
  ]);
}
const TRANSPORT = " transport";

/** The tracks that an answer to a launch or a stop tells about. */
function named(data: unknown): string[] {
  const { launched, stopping, replaced, dropped, withdrawn } = data as Record<string, ReadonlyArray<string | { trackId: string }> | undefined>;
  return [launched, stopping, replaced, dropped, withdrawn].flatMap((list) =>
    (list ?? []).map((item) => (typeof item === "string" ? item : item.trackId)),
  );
}

/** Resolves true when the timeout ended the wait, false when what was waited for happened. */
function waitFor(app: App, what: "bar" | "change", seconds: number): Promise<boolean> {
  return new Promise((resolve) => {
    const transport = app.ws.transport;
    const cleanups: Array<() => void> = [];
    const done = (timedOut: boolean) => {
      cleanups.splice(0).forEach((stop) => stop());
      resolve(timedOut);
    };
    const changed = () => done(false);
    const timer = setTimeout(() => done(true), seconds * 1000);
    cleanups.push(() => clearTimeout(timer), transport.state.subscribe(changed));
    if (what === "change") {
      const launcher = app.ws.cells.session.value;
      cleanups.push(launcher.playing.subscribe(changed), launcher.queued.subscribe(changed), app.ws.cells.session.subscribe(changed));
    } else if (transport.state.value === "playing") cleanups.push(onBar(app, changed));
  });
}

function status(app: App) {
  const { transport } = app.ws;
  const launcher = app.ws.cells.session.value;
  const session = sessionFor(app.project);
  const state = transport.state.value;
  const playing = state === "playing";
  // a stopped or paused clock does not follow a seek: the playhead does
  const beat = playing ? transport.beat : app.project.tempoMap.secondsToBeat(app.ws.position);
  const bar = (playing ? transport.bars : transport.meterMap.value).barAt(beat);
  const bpm = playing ? transport.bpm.value : app.project.tempoMap.bpmAtBeat(beat);
  const next = (q: (typeof NEXT)[number]) => {
    // the launcher's boundaries: a quarter note is one beat, "Nm" is a bar line of the clock
    const bars = Number.parseInt(q, 10);
    const line = q === "4n" ? Math.ceil(transport.beat - BEAT_SLACK) : transport.bars.ceilToBar(transport.beat, bars);
    // a loop shorter than that many bars may never pass such a line
    if (q !== "4n" && (barAt(app, line) - 1) % bars !== 0) return null;
    return { bar: barAt(app, line), inSeconds: secondsUntil(app, transport.timeline.beatToTime(line)) };
  };
  return {
    status: "read",
    audio: app.ctx.state,
    transport: state,
    recording: recording(),
    position: { bar: bar.bar + 1, beat: round((bar.beatInBar * bar.denominator) / 4 + 1) },
    bpm: round(bpm),
    signature: `${bar.numerator}/${bar.denominator}`,
    barSeconds: round((((bar.numerator * 4) / bar.denominator) * 60) / bpm),
    quantize: chosenQuantize.value,
    clipPlayback: clipLoop.value ? "loop" : "once",
    next: playing ? Object.fromEntries(NEXT.map((q) => [q, next(q)])) : null,
    tracks: launchableTracks(app).map((track) => {
      const column = launcher.tracks[track.id];
      const clip = column?.playing.value;
      const scene = clip ? session.scenes[clip.index] : undefined;
      const queued = column?.queued.value;
      const { trackId: _, ...change } = queued ? waiting(app, queued) : { trackId: track.id };
      return {
        trackId: track.id,
        name: track.name,
        sounding: clip ? "session" : "arrangement",
        playing:
          clip && scene
            ? {
                clipId: clip.name,
                sceneId: scene.id,
                scene: scene.name,
                sinceBar: !playing || clip.startedAt.value === null ? null : barAt(app, transport.timeline.timeToBeat(clip.startedAt.value)),
              }
            : null,
        queued: queued ? change : null,
      };
    }),
  };
}

/** What a launch asks for, checked against the song. A string says what is wrong with it. */
function request(app: App, args: Record<string, unknown>): { sceneId: string | null; wanted: Slot[] } | string {
  const { sceneId, clipIds } = args;
  if ((sceneId === undefined) === (clipIds === undefined)) return `Give exactly one of "sceneId" (a whole scene) or "clipIds" (single clips).`;
  const all = slots(app);
  if (sceneId !== undefined) {
    const scene = sessionFor(app.project).scenes.find((s) => s.id === sceneId);
    if (!scene) return `No scene ${JSON.stringify(sceneId)}. Scenes: ${sceneList(app)}.`;
    return { sceneId: scene.id, wanted: all.filter((s) => s.sceneId === scene.id) };
  }
  const known = () => all.map((s) => `${s.clipId} (track ${s.trackId}, scene ${s.sceneId})`).join(", ") || "none";
  if (!Array.isArray(clipIds) || !clipIds.length) return `"clipIds" must be a list of at least one Session clip id. Session clips: ${known()}.`;
  const wanted: Slot[] = [];
  for (const id of clipIds) {
    const slot = all.find((s) => s.clipId === id);
    if (!slot) return `No Session clip ${JSON.stringify(id)}. Session clips: ${known()}.`;
    if (wanted.some((w) => w.trackId === slot.trackId))
      return `A track plays one clip at a time: give at most one clip of track ${slot.trackId} in "clipIds".`;
    wanted.push(slot);
  }
  return { sceneId: null, wanted };
}

const launcherClip = (app: App, slot: Slot): SlotClip | null => app.ws.sessionClip(slot.trackId, slot.clipId);

function whyNotReady(app: App, slot: Slot): string {
  if (!app.ws.cells.session.value.tracks[slot.trackId])
    return "the track is not playing yet: its instrument or plug-in is still loading, or failed to load; call again in a few seconds";
  const track = launchableTracks(app).find((t) => t.id === slot.trackId);
  return track?.kind === "midi"
    ? "the track has no instrument or device to play MIDI; give it one, then call again"
    : "its audio is still being read into memory; call again in a few seconds";
}

/** A file-backed audio clip has no launcher clip until its audio is read: give it a moment. */
async function whenRead(app: App, wanted: readonly Slot[]): Promise<void> {
  const audio = new Set(launchableTracks(app).flatMap((t) => (t.kind === "audio" ? [t.id] : [])));
  const reading = () => wanted.some((s) => audio.has(s.trackId) && app.ws.cells.session.value.tracks[s.trackId] && !launcherClip(app, s));
  for (const end = Date.now() + READY_WAIT_MS; reading() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 100));
}

async function launch(app: App, args: Record<string, unknown>): Promise<McpToolResult> {
  const extra = unknownFields(args, ["sceneId", "clipIds", "quantize", "replaceQueued"]);
  if (extra) return fail(extra);
  if (args.quantize !== undefined && !(QUANTIZE_IDS as readonly unknown[]).includes(args.quantize))
    return fail(`"quantize" must be one of: ${QUANTIZE_IDS.join(", ")}; leave it out to use the person's setting.`);
  if (args.replaceQueued !== undefined && typeof args.replaceQueued !== "boolean") return fail(`"replaceQueued" must be true or false.`);
  const first = request(app, args);
  if (typeof first === "string") return fail(first);
  if (startScreen()) return fail(START_SCREEN);
  const startsTransport = () => app.ws.transport.state.value !== "playing";
  if (startsTransport() && recording()) return fail(RECORDING);
  const blocked = await audioBlockedResult(app.ctx);
  if (blocked) return blocked;
  // an edit just made (a new track, a new scene) goes first; one that failed or still loads does not keep the others from playing
  await app.ws.flush({ loading: false }).catch(() => {});
  void app.ws.cells.session.value; // built before the transport starts, or the first launch lands a boundary late
  await whenRead(app, first.wanted);
  // the song may have changed during the waits
  const asked = request(app, args);
  if (typeof asked === "string") return fail(asked);
  const { sceneId, wanted } = asked;
  const ready = wanted.filter((s) => launcherClip(app, s));
  const notReady = wanted.filter((s) => !launcherClip(app, s)).map((s) => ({ clipId: s.clipId, reason: whyNotReady(app, s) }));
  if (wanted.length && !ready.length) return fail(`Nothing can be launched: ${notReady.map((n) => `${n.clipId}: ${n.reason}`).join("; ")}.`);
  const launcher = app.ws.cells.session.value;
  const running = app.ws.transport.state.value === "playing";
  if (!wanted.length && !(running && (launcher.playing.value.length || launcher.queued.value.length)))
    return ok({ status: "noop", reason: "the scene has no clips and no Session clip is playing or waiting" });
  // a scene launch also reaches the tracks with an empty slot (it stops them), and a start lets everything that waits go at once: then every waiting change is in its way
  const replaced = launcher.queued.value.filter((q) => !running || sceneId !== null || ready.some((s) => s.trackId === q.track.name));
  if (replaced.length && args.replaceQueued !== true) {
    const conflict = {
      status: "conflict",
      reason: "changes are already waiting on tracks this launch touches; wait for them, or call again with replaceQueued: true",
      queued: replaced.map((q) => waiting(app, q)),
    };
    return { content: JSON.stringify(conflict, null, 2), data: conflict, isError: true };
  }
  const withdrawn = replaced.map((q) => waiting(app, q));
  if (!running) replaced.forEach((q) => q.track.cancelQueued());
  // a start from pause begins afresh: what was paused on the other tracks does not come back
  const dropped = running ? [] : launcher.playing.value.filter((clip) => !ready.some((s) => s.trackId === clip.track.name));
  const quantize = (args.quantize as Quantize | undefined) ?? chosenQuantize.value;
  const events = await queuedBy(app, () => (sceneId === null ? launchSlots(app, ready, { quantize }) : launchScene(app, sceneId, { quantize })));
  const launched = ready.filter((s) => events.some((e) => e.clip?.name === s.clipId));
  if (ready.length && !launched.length)
    return fail("The song changed before the launch, so nothing was launched. Call read_project, then try again.");
  // launched while stopped, a clip got its time only when the transport started
  const lead = launched[0] && launcherClip(app, launched[0]);
  return ok({
    status: "ok",
    startedTransport: !running,
    lands: landing(app, events[0]?.when ?? lead?.track.queued.value?.when ?? lead?.startedAt.value),
    launched: launched.map(({ trackId, clipId, sceneId }) => ({ trackId, clipId, sceneId })),
    stopping: events.filter((e) => !e.clip).map((e) => e.track.name),
    replaced: withdrawn,
    dropped: dropped.map((clip) => ({ trackId: clip.track.name, clipId: clip.name })),
    notReady,
  });
}

async function stop(app: App, args: Record<string, unknown>): Promise<McpToolResult> {
  const extra = unknownFields(args, ["trackIds", "quantize", "queuedOnly"]);
  if (extra) return fail(extra);
  const { trackIds, queuedOnly } = args;
  if (args.quantize !== undefined && !(QUANTIZE_IDS as readonly unknown[]).includes(args.quantize))
    return fail(`"quantize" must be one of: ${QUANTIZE_IDS.join(", ")}; leave it out to use the person's setting.`);
  if (queuedOnly !== undefined && typeof queuedOnly !== "boolean") return fail(`"queuedOnly" must be true or false.`);
  if (trackIds !== undefined) {
    const known = new Set(launchableTracks(app).map((t) => t.id));
    if (!Array.isArray(trackIds) || !trackIds.length || !trackIds.every((id) => known.has(id as string)))
      return fail(`"trackIds" must be a list of MIDI or audio track ids. Tracks: ${trackList(app)}.`);
  }
  if (startScreen()) return fail(START_SCREEN);
  const launcher = app.ws.cells.session.value;
  const only = trackIds as string[] | undefined;
  const chosen = Object.values(launcher.tracks).filter((t) => !only || only.includes(t.name));
  const withdrawn = chosen.flatMap((t) => (t.queued.value ? [waiting(app, t.queued.value)] : []));
  if (queuedOnly) {
    if (only) chosen.forEach((t) => t.cancelQueued());
    else launcher.cancelQueued();
    return ok({ status: withdrawn.length ? "ok" : "noop", withdrawn });
  }
  if (!chosen.some((t) => t.playing.value || t.queued.value)) return ok({ status: "noop", stopping: [], withdrawn, lands: null });
  const quantize = (args.quantize as Quantize | undefined) ?? chosenQuantize.value;
  // where nothing plays, a stop would only wait in the way of the next launch
  const events = await queuedBy(app, () => chosen.forEach((t) => (t.playing.value ? t.stop({ quantize }) : t.cancelQueued())));
  return ok({ status: "ok", stopping: events.map((e) => e.track.name), withdrawn, lands: landing(app, events[0]?.when) });
}

async function transport(app: App, args: Record<string, unknown>): Promise<McpToolResult> {
  const extra = unknownFields(args, ["action"]);
  if (extra) return fail(extra);
  const action = args.action as (typeof ACTIONS)[number];
  if (!ACTIONS.includes(action)) return fail(`"action" must be one of: ${ACTIONS.join(", ")}.`);
  if (startScreen()) return fail(START_SCREEN);
  const state = app.ws.transport.state.value;
  const done = action === "play" ? state === "playing" : action === "pause" ? state !== "playing" : state === "stopped";
  if (done) return ok({ status: "noop", transport: state });
  if (recording()) return fail(RECORDING);
  if (action === "play") {
    const blocked = await audioBlockedResult(app.ctx);
    if (blocked) return blocked;
    await ensurePlaying(app);
  } else if (action === "pause") app.ws.pause();
  else app.ws.stop();
  return ok({ status: "applied", transport: app.ws.transport.state.value });
}

export function sessionTools(app: App): McpTool[] {
  /** What the agent was last told, by track. A change that came before it could ask for one ends its wait at once, so it does not sit out the timeout. */
  let seen: Map<string, string> | undefined;
  const tell = (name: string, { data }: McpToolResult) => {
    const now = glance(app);
    const { status } = data as { status: string };
    // the status shows everything, and a start or stop of the song touches everything; a launch or stop of clips tells about its own tracks
    if (name === "session_status" || (name === "transport" && status !== "noop")) seen = now;
    else if (status === "ok") for (const key of [TRANSPORT, ...named(data)]) seen?.set(key, now.get(key) ?? "");
  };
  /** Every tool takes an object, and none may reject. */
  const tool = (
    name: string,
    category: McpTool["category"],
    description: string,
    inputSchema: McpTool["inputSchema"],
    run: (args: Record<string, unknown>) => Promise<McpToolResult>,
  ): McpTool => ({
    name,
    category,
    description,
    inputSchema,
    async call(raw) {
      const args = raw === undefined ? {} : raw;
      if (!isRecord(args)) return fail("Arguments must be an object.");
      try {
        const result = await run(args);
        if (!result.isError) tell(name, result);
        return result;
      } catch (error) {
        return fail(`${name} failed: ${error instanceof Error ? error.message : String(error)}. Call session_status, then try again.`);
      }
    },
  });
  const quantize = {
    type: "string",
    enum: [...QUANTIZE_IDS],
    description: `The boundary it happens on: "none" at once, "4n" the next quarter note, "2n" half note, "1m" bar line, "2m" / "4m" / "8m" the next line of every 2nd, 4th or 8th bar. Leave out to use the person's setting.`,
  };
  return [
    tool(
      "session_status",
      "read",
      'Read the Session and the transport: whether the song is playing, the position (bars are 1-based), tempo, the person\'s quantize and Loop / One-shot choice, `next` (for each boundary, its bar and the seconds until it; null when not playing, or for a line that a short loop never passes) and, per track, whether its Session clip or the Arrangement is sounding, the playing clip and the waiting launch or stop. `waitFor` delays the answer: "bar" until the next bar line (or until the transport starts or stops), "change" until what is playing or waiting, or the transport, is different from what you were last told (at once if it already is). It always answers by `timeoutSeconds`, with `timedOut: true` if that ended the wait. Clip and scene ids are the ones read_project reports.',
      {
        type: "object",
        properties: {
          waitFor: { type: "string", enum: ["bar", "change"] },
          timeoutSeconds: { type: "number", minimum: 1, maximum: 30, description: "Longest wait; default 10. Needs waitFor." },
        },
      },
      async (args) => {
        const extra = unknownFields(args, ["waitFor", "timeoutSeconds"]);
        if (extra) return fail(extra);
        const { waitFor: what, timeoutSeconds: seconds = 10 } = args;
        if (what !== undefined && what !== "bar" && what !== "change") return fail(`"waitFor" must be "bar" or "change".`);
        if (typeof seconds !== "number" || !(seconds >= 1 && seconds <= 30)) return fail(`"timeoutSeconds" must be a number from 1 to 30.`);
        if (what === undefined) return ok(status(app));
        const missed = what === "change" && !!seen && [...glance(app)].some(([key, now]) => seen!.get(key) !== now);
        const timedOut = !missed && (await waitFor(app, what, seconds));
        return ok({ ...status(app), ...(timedOut ? { timedOut } : {}) });
      },
    ),
    tool(
      "session_launch",
      "edit",
      'Launch Session clips on a boundary: a whole scene (`sceneId`; tracks with an empty slot in it stop their Session clip) or single clips (`clipIds`, at most one per track; other tracks are left alone). Ids come from read_project. It starts the transport if needed. Aim at a boundary far enough away for your own reaction time: read `next` in session_status. Returns `lands` (bar and seconds) for when it happens. If a track it touches already has a waiting change, nothing happens and it answers status "conflict"; pass `replaceQueued: true` only to drop that change. From a pause the song starts afresh: clips that were paused on other tracks are not taken up again and are listed in `dropped`. Playing is not in the Undo history: session_stop takes it back.',
      {
        type: "object",
        properties: {
          sceneId: { type: "string", description: "Scene to launch; use this or clipIds." },
          clipIds: { type: "array", items: { type: "string" }, minItems: 1, description: "Session clip ids to launch; use this or sceneId." },
          quantize,
          replaceQueued: { type: "boolean", description: "Replace changes already waiting on those tracks." },
        },
      },
      (args) => launch(app, args),
    ),
    tool(
      "session_stop",
      "edit",
      "Stop Session clips on a boundary, on all tracks or on `trackIds`. A stopped track is not silent: it goes back to playing the Arrangement, and the transport keeps running (stop it with the transport tool to silence the song). It also drops the launches waiting on those tracks. `queuedOnly: true` only withdraws waiting launches and stops and leaves what plays alone. Playing is not in the Undo history.",
      {
        type: "object",
        properties: {
          trackIds: { type: "array", items: { type: "string" }, minItems: 1, description: "Tracks to stop; leave out for all." },
          quantize,
          queuedOnly: { type: "boolean", description: "Withdraw waiting changes instead of stopping." },
        },
      },
      (args) => stop(app, args),
    ),
    tool(
      "transport",
      "edit",
      'Play, pause or stop the song at once, like the person\'s buttons (no waiting for a bar). Asking for the state it is already in answers "noop". Pause followed by play drops the running Session clips: launch them again. Stop also clears them. Playing is not in the Undo history.',
      { type: "object", properties: { action: { type: "string", enum: [...ACTIONS] } }, required: ["action"] },
      (args) => transport(app, args),
    ),
  ];
}
