import type { McpTool, McpToolResult } from "@audiorective/daw/mcp";
import type { App } from "../../app";
import { AGENT } from "../assistant/agent";
import { t } from "../../i18n";
import { toast } from "../../io/toast";
import { activeTheme, THEME_IDS } from "../../theme";
import { beatGridsExtension, bpmOf } from "../wave/beat-grid";
import { detectClipBeats } from "../wave/clip-beats";
import { planAutoWarp, putWarp } from "../wave/warp-edit";
import { addComment, allComments, barLabel, replyTo, setResolved, type Comment } from "../comments/model";

/** The studio's own tools next to the library's: the comment tools (one Undo step each, as the assistant), `analyze_beats` and `set_skin`. */

export const ok = (value: unknown): McpToolResult => ({ content: JSON.stringify(value, null, 2), data: value });
export const fail = (message: string): McpToolResult => ({ content: message, isError: true });
export const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Reads `key` as a finite number (or absent); a string is an error message. */
function num(args: Record<string, unknown>, key: string, opts: { min?: number; integer?: boolean } = {}): number | undefined | string {
  const v = args[key];
  if (v === undefined) return undefined;
  if (!finite(v)) return `"${key}" must be a finite number.`;
  if (opts.integer && !Number.isInteger(v)) return `"${key}" must be a whole number.`;
  if (opts.min !== undefined && v < opts.min) return `"${key}" must be at least ${opts.min}.`;
  return v;
}

export const unknownFields = (args: Record<string, unknown>, allowed: readonly string[]): string | undefined => {
  const extra = Object.keys(args).find((k) => !allowed.includes(k));
  return extra === undefined ? undefined : `Unknown field "${extra}"; allowed: ${allowed.join(", ")}.`;
};

/** One comment as the agent reads it: bars are 1-based, beats are quarter notes from the start of the song. */
function view(app: App, c: Comment) {
  return {
    id: c.id,
    author: c.author,
    startBeat: c.start,
    ...(c.end !== undefined ? { endBeat: c.end } : {}),
    bars: barLabel(app.project, c),
    ...(c.trackId ? { trackId: c.trackId } : {}),
    text: c.text,
    resolved: c.resolved,
    replies: c.replies.map((r) => ({ id: r.id, author: r.author, text: r.text })),
  };
}

export function commentTools(app: App): McpTool[] {
  const addComment_: McpTool = {
    name: "add_comment",
    category: "edit",
    description:
      "Leave a comment pinned to song time, as one undoable step the person sees in the assistant's colour. Give the time as `bar` (1-based; with `endBar` for a range of bars, both inclusive) or as `startBeat` (quarter notes from the start; with `endBeat` for a range). Add `trackId` (an id from read_project) to put it on one track's lane; without it the comment belongs to the whole song. Returns the comment id.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", minLength: 1, description: "What to say." },
        bar: { type: "integer", minimum: 1, description: "1-based bar number the comment starts at." },
        endBar: { type: "integer", minimum: 1, description: "Last bar of a range (inclusive); needs `bar`." },
        startBeat: { type: "number", minimum: 0, description: "Quarter-note beat the comment starts at; use instead of `bar`." },
        endBeat: { type: "number", minimum: 0, description: "End beat of a range; needs `startBeat`." },
        trackId: { type: "string", description: "Track to attach the comment to." },
      },
      required: ["text"],
    },
    async call(raw) {
      if (!isRecord(raw)) return fail("Arguments must be an object.");
      const extra = unknownFields(raw, ["text", "bar", "endBar", "startBeat", "endBeat", "trackId"]);
      if (extra) return fail(extra);
      if (typeof raw.text !== "string" || !raw.text.trim()) return fail(`"text" must be a non-empty string.`);
      const read = [
        num(raw, "bar", { min: 1, integer: true }),
        num(raw, "endBar", { min: 1, integer: true }),
        num(raw, "startBeat", { min: 0 }),
        num(raw, "endBeat", { min: 0 }),
      ];
      for (const v of read) if (typeof v === "string") return fail(v);
      const [bar, endBar, startBeat, endBeat] = read as Array<number | undefined>;
      if (bar !== undefined && startBeat !== undefined) return fail(`Give the time as "bar" or as "startBeat", not both.`);
      if (bar === undefined && startBeat === undefined) return fail(`Give the time: "bar" (1-based) or "startBeat".`);
      if (endBar !== undefined && bar === undefined) return fail(`"endBar" needs "bar".`);
      if (endBeat !== undefined && startBeat === undefined) return fail(`"endBeat" needs "startBeat".`);
      if (raw.trackId !== undefined && typeof raw.trackId !== "string") return fail(`"trackId" must be a string.`);
      const trackId = raw.trackId as string | undefined;
      if (trackId !== undefined && !app.project.tracks.some((t) => t.id === trackId))
        return fail(`No track "${trackId}". Tracks: ${app.project.tracks.map((t) => `${t.id} (${t.name})`).join(", ") || "none"}.`);
      const meter = app.project.meterMap;
      let start: number;
      let end: number | undefined;
      if (bar !== undefined) {
        if (endBar !== undefined && endBar < bar) return fail(`"endBar" (${endBar}) is before "bar" (${bar}).`);
        start = meter.barToBeat(bar);
        end = endBar !== undefined && endBar > bar ? meter.barToBeat(endBar + 1) : undefined;
      } else {
        start = startBeat as number;
        if (endBeat !== undefined && endBeat < start) return fail(`"endBeat" (${endBeat}) is before "startBeat" (${start}).`);
        end = endBeat;
      }
      const id = addComment(app, { start, end, trackId, text: raw.text }, AGENT);
      if (!id) return fail("The comment was empty.");
      const made = allComments(app.project).find((c) => c.id === id)!;
      return ok({ status: "applied", comment: view(app, made) });
    },
  };

  const replyComment: McpTool = {
    name: "reply_comment",
    category: "edit",
    description: "Reply under an existing comment (any author), as one undoable step. Get ids from list_comments or read_project.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Comment id." }, text: { type: "string", minLength: 1 } },
      required: ["id", "text"],
    },
    async call(raw) {
      if (!isRecord(raw)) return fail("Arguments must be an object.");
      const extra = unknownFields(raw, ["id", "text"]);
      if (extra) return fail(extra);
      if (typeof raw.id !== "string") return fail(`"id" must be a comment id string.`);
      if (typeof raw.text !== "string" || !raw.text.trim()) return fail(`"text" must be a non-empty string.`);
      if (!allComments(app.project).some((c) => c.id === raw.id)) return fail(`No comment "${raw.id}". Call list_comments for the ids.`);
      replyTo(app, raw.id, raw.text, AGENT);
      return ok({ status: "applied", comment: view(app, allComments(app.project).find((c) => c.id === raw.id)!) });
    },
  };

  const resolveComment: McpTool = {
    name: "resolve_comment",
    category: "edit",
    description: "Mark a comment resolved (`resolved: true`) or reopen it (`resolved: false`), as one undoable step.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Comment id." }, resolved: { type: "boolean" } },
      required: ["id", "resolved"],
    },
    async call(raw) {
      if (!isRecord(raw)) return fail("Arguments must be an object.");
      const extra = unknownFields(raw, ["id", "resolved"]);
      if (extra) return fail(extra);
      if (typeof raw.id !== "string") return fail(`"id" must be a comment id string.`);
      if (typeof raw.resolved !== "boolean") return fail(`"resolved" must be true or false.`);
      const found = allComments(app.project).find((c) => c.id === raw.id);
      if (!found) return fail(`No comment "${raw.id}". Call list_comments for the ids.`);
      if (found.resolved === raw.resolved) return ok({ status: "noop", comment: view(app, found) });
      setResolved(app, raw.id, raw.resolved, AGENT);
      return ok({ status: "applied", comment: view(app, allComments(app.project).find((c) => c.id === raw.id)!) });
    },
  };

  const listComments: McpTool = {
    name: "list_comments",
    category: "read",
    description:
      "List the song's comments in time order with their replies. Filters (all optional, combined with AND): `resolved`, `trackId`, `author` (a person's name or the assistant's id), and `fromBeat` / `toBeat` to keep comments that overlap that stretch.",
    inputSchema: {
      type: "object",
      properties: {
        resolved: { type: "boolean" },
        trackId: { type: "string" },
        author: { type: "string" },
        fromBeat: { type: "number", minimum: 0 },
        toBeat: { type: "number", minimum: 0 },
      },
    },
    async call(raw) {
      const args = raw === undefined ? {} : raw;
      if (!isRecord(args)) return fail("Arguments must be an object.");
      const extra = unknownFields(args, ["resolved", "trackId", "author", "fromBeat", "toBeat"]);
      if (extra) return fail(extra);
      if (args.resolved !== undefined && typeof args.resolved !== "boolean") return fail(`"resolved" must be true or false.`);
      if (args.trackId !== undefined && typeof args.trackId !== "string") return fail(`"trackId" must be a string.`);
      if (args.author !== undefined && typeof args.author !== "string") return fail(`"author" must be a string.`);
      const range = [num(args, "fromBeat", { min: 0 }), num(args, "toBeat", { min: 0 })];
      for (const v of range) if (typeof v === "string") return fail(v);
      const [from, to] = range as Array<number | undefined>;
      const list = allComments(app.project).filter((c) => {
        if (args.resolved !== undefined && c.resolved !== args.resolved) return false;
        if (args.trackId !== undefined && c.trackId !== args.trackId) return false;
        if (args.author !== undefined && c.author !== args.author) return false;
        const end = c.end ?? c.start;
        if (typeof from === "number" && end < from) return false;
        if (typeof to === "number" && c.start > to) return false;
        return true;
      });
      return ok({ count: list.length, comments: list.map((c) => view(app, c)) });
    },
  };

  return [addComment_, replyComment, resolveComment, listComments];
}

const round = (v: number, digits: number) => Number(v.toFixed(digits));

/**
 * `analyze_beats`: the Waveform tab's "Analyze beats" for an external agent. It runs the same detection (Beat This! in the Worker, the same cache and the same
 * snapping and extending), reports what it found and, unless told not to, saves the grid with the song the way the tab does. A confident grid that is saved
 * also warps the clip in the same undo step (`planAutoWarp` + `putWarp`, as the tab does) unless `warp` is false.
 */
export function beatTools(app: App): McpTool[] {
  const analyzeBeats: McpTool = {
    name: "analyze_beats",
    category: "edit",
    description:
      "Find the beats of an audio clip with the studio's beat detector (Beat This!, the same one as the Waveform tab's Analyze beats; the first run of a clip takes a few seconds, repeats are cached). Returns `bpm`, `tempoCandidates` (other readings such as double or half time, most likely first), `beatCount`, `downbeatCount`, `beatsPerBar`, `confidence` (`confident`, or `weak` with a `weakness` of `few` beats, `short` span or `irregular` spacing: then the tempo is a guess, read it as one), `firstBeats` (the first 8 beat times in seconds of the clip's recording) and `saved`. `save` (optional): omitted saves the grid only when the clip has no saved grid yet (`existingGrid` says so), `true` replaces an existing grid, `false` only reports. A save is one undoable step by the assistant and shows as the beat ruler in the Waveform tab. Like the tab, a save of a confident grid also warps the clip onto the song's bars in the same undo step (the song's tempo is not changed; the clip follows it from then on, the clip's warp mode is kept). `warp` (optional): omitted follows the tab, `false` saves the grid without warping. The result has `warped` and, when false, `warpSkipped`: `weak` (a weak grid never warps), `not-saved` (nothing was saved, so nothing is warped), `warp-false`, or the refusal code of warpFromBeats. Errors: the id is not a clip, the clip is not audio, or the model file is missing.",
    inputSchema: {
      type: "object",
      properties: {
        clipId: { type: "string", description: "An audio clip id from read_project." },
        save: {
          type: "boolean",
          description: "Save the grid with the song: omitted = only when the clip has none yet, true = replace, false = report only.",
        },
        warp: {
          type: "boolean",
          description:
            "Warp the clip from a saved confident grid in the same undo step: omitted = like the Waveform tab (warp), false = save the grid only.",
        },
      },
      required: ["clipId"],
    },
    async call(raw) {
      if (!isRecord(raw)) return fail("Arguments must be an object.");
      const extra = unknownFields(raw, ["clipId", "save", "warp"]);
      if (extra) return fail(extra);
      if (typeof raw.clipId !== "string" || !raw.clipId) return fail(`"clipId" must be a clip id string.`);
      if (raw.save !== undefined && typeof raw.save !== "boolean") return fail(`"save" must be true or false.`);
      if (raw.warp !== undefined && typeof raw.warp !== "boolean") return fail(`"warp" must be true or false.`);
      const clip = app.project.tracks.flatMap((track) => track.clips).find((c) => c.id === raw.clipId);
      if (!clip) return fail(`No clip "${raw.clipId}". Call read_project for the clip ids.`);
      if (clip.kind !== "audio") return fail(`Clip "${raw.clipId}" is a ${clip.kind} clip; analyze_beats needs an audio clip.`);
      const modelUrl = app.settings.analysisModelUrl.value;
      let found;
      try {
        found = await detectClipBeats(clip, modelUrl, {}, app.settings.analysisModel.value);
      } catch (error) {
        return fail(`Beat analysis failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (found.status === "model-missing")
        return fail(
          found.reason === "missing"
            ? `The beat model is missing at "${found.url}" (Settings > beat model). Ask the person to install the pinned beat_this_small0.onnx there (huggingface.co/openmirlab/beat-this-onnx) or set the model to small0.`
            : `The beat model at "${found.url}" could not be fetched (network).`,
        );
      if (found.status === "needs-approval")
        return fail(
          `The beat model at "${found.url}" is ${Math.round(found.bytes / 1e6)} MB. Ask the person to press Analyze beats once in the Waveform tab to approve the download, then call again.`,
        );
      const grids = app.project.extension(beatGridsExtension);
      const existing = !!grids.value.clips[clip.id];
      const save = raw.save ?? !existing;
      const track = app.project.tracks.find((tr) => tr.clips.some((c) => c.id === clip.id));
      let warpSkipped: string | undefined;
      let plan: Extract<ReturnType<typeof planAutoWarp>, { warp: unknown }> | undefined;
      if (!save) warpSkipped = "not-saved";
      else if (raw.warp === false) warpSkipped = "warp-false";
      else if (found.weakness) warpSkipped = "weak";
      else if (track) {
        const planned = planAutoWarp(app.project, clip, found.grid, clip.warp?.mode ?? "stretch");
        if ("refused" in planned) warpSkipped = planned.refused;
        else plan = planned;
      }
      if (save) {
        app.project.edit(
          t("wave.beats.edit.analyze"),
          () => {
            grids.update((draft) => {
              draft.clips[clip.id] = found.grid;
            });
            if (plan && track) putWarp(app.project, clip, track.id, plan.warp);
          },
          { author: AGENT },
        );
        await app.ws.flush();
      }
      const { grid } = found;
      return ok({
        status: "analyzed",
        clipId: clip.id,
        bpm: round(bpmOf(grid), 2),
        tempoCandidates: grid.candidates.map((c) => ({ bpm: round(c.bpm, 2), weight: round(c.weight, 3) })),
        beatCount: grid.beats.length,
        downbeatCount: grid.downbeats.length,
        beatsPerBar: grid.beatsPerBar,
        confidence: found.weakness ? "weak" : "confident",
        ...(found.weakness ? { weakness: found.weakness } : {}),
        firstBeats: grid.beats.slice(0, 8).map((b) => round(b, 3)),
        cached: found.cached,
        existingGrid: existing,
        saved: save,
        warped: !!plan,
        ...(warpSkipped ? { warpSkipped } : {}),
      });
    },
  };
  return [analyzeBeats];
}

/** `set_skin`: the look of the studio, the same choice as the skin buttons. It is a browser preference, never part of the song. */
export function skinTools(app: App): McpTool[] {
  const choices: readonly string[] = [...THEME_IDS, "system"];
  const nameOf = (id: string) => t(`settings.theme.${id as (typeof THEME_IDS)[number] | "system"}`);
  const setSkin: McpTool = {
    name: "set_skin",
    category: "edit",
    description: `Read or change the studio's skin (its colors and waveform style). Without \`skin\` it only reports the current choice, the skin on screen and the available skins. With \`skin\` (${choices.join(", ")}; "system" follows the computer's light or dark mode) it changes it; do that only when the person asks. It is a preference of this browser, not part of the song, so the \`undo\` tool and the song's Undo history do not take it back: call again with \`previous\` to restore it.`,
    inputSchema: {
      type: "object",
      properties: { skin: { type: "string", enum: [...choices], description: "The skin to switch to; leave out to only read." } },
    },
    async call(raw) {
      const args = raw === undefined ? {} : raw;
      if (!isRecord(args)) return fail("Arguments must be an object.");
      const extra = unknownFields(args, ["skin"]);
      if (extra) return fail(extra);
      const theme = app.settings.theme;
      const skin = args.skin;
      if (skin === undefined)
        return ok({ status: "read", skin: theme.value, active: activeTheme(), skins: choices.map((id) => ({ id, name: nameOf(id) })) });
      if (typeof skin !== "string" || !choices.includes(skin))
        return fail(`No skin ${JSON.stringify(skin)}. Set "skin" to one of: ${choices.join(", ")}.`);
      if (theme.value === skin) return ok({ status: "noop", skin, active: activeTheme() });
      const previous = theme.value;
      theme.value = skin as typeof previous;
      toast(t("assistant.skinChanged", { skin: nameOf(skin) }), "info", 6000, {
        label: t("browser.undo"),
        // a skin the person picked in the meantime stands
        run: () => {
          if (theme.value === skin) theme.value = previous;
        },
      });
      return ok({ status: "applied", skin, active: activeTheme(), previous });
    },
  };
  return [setSkin];
}
