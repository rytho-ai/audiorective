import { encode } from "@toon-format/toon";
import { encodeWavBytes, untracked, type PCMData } from "@audiorective/core";
import { saveWorkspace } from "./compose";
import { PROJECT_EDIT_TYPES, type ProjectEditOperation, type ProjectEditRequest, type ProjectVersion } from "./project-edits";
import { checkOperationArguments } from "./extensions";
import { midiPasses } from "./clip-loop";
import { findSlotClip } from "./session-state";
import { renderMixRange } from "./mix-range";
import { renderStems } from "./exchange";
import { exportMidiFile } from "./midi-file";
import type { ControllerExpression } from "./controller-lane";
import type { Workspace } from "./runtime";
import type { WorkspaceWarning } from "./workspace-warning";
import { selectionFor, selectionsOf } from "./selection";
import { sessionFor } from "./session";
import type { Project, ProjectClip } from "./model";
import { generatorDeviceId, effectDeviceId, effectSlotParameters } from "./device-parameters";
import { callableOperations, operationRefusal, resolveAllow, restrictTools, type McpToolCategory } from "./mcp-policy";

export { MCP_TOOL_CATEGORIES, type McpToolCategory } from "./mcp-policy";

/** What a tool hands back: text the agent reads, whether it failed, and the same facts as JSON for code. */
export type McpToolResult = Readonly<{
  /** The text the agent reads: TOON for summaries and queries, JSON for receipts and measurements. */
  content: string;
  /** `true` when the call did nothing useful: bad input, a conflict, a rejection or a failure. `content` says why. */
  isError?: boolean;
  /** The same facts as `content`, as a plain value. */
  data?: unknown;
  /** Sound for the agent to hear, sent next to `content` as an MCP audio block. Only `listen` sets it, and only when the app allows it with `listenAudio` and its `allow` includes `export`. */
  audio?: Readonly<{
    /** Media type of the encoded audio block; always audio/wav. */
    mimeType: "audio/wav";
    /** Base64-encoded WAV file bytes. */
    base64: string;
  }>;
}>;

/** One thing an agent can do to the open project. Transport-neutral: an MCP server, a WebSocket bridge or a test calls it the same way. */
export type McpTool = Readonly<{
  name: string;
  /** What the tool does, for `mcpTools`' `allow` option. Every tool declares one where it is defined, so a new tool cannot skip the policy. */
  category: McpToolCategory;
  /** Plain-language purpose and argument guidance exposed to the agent. */
  description: string;
  /** JSON Schema (type `"object"`) of the arguments. */
  inputSchema: Readonly<Record<string, unknown>>;
  /** Never rejects: bad arguments and failures come back as `{ isError: true }` results the agent can read. */
  call(args: unknown): Promise<McpToolResult>;
}>;

export type McpToolsOptions = Readonly<{
  /** Where `save_as` puts the file; the page decides (a download, a file handle, a server). Without it `save_as` returns an error. */
  save?: (bytes: Uint8Array<ArrayBuffer>, name: string) => void | Promise<void>;
  /** Text added to the `Agent: ` prefix of an undo label. Default none. */
  labelPrefix?: string;
  /**
   * Who this tool set works as (a non-empty name such as "drums-agent"). Every edit, operation and undo made through it is recorded under this author,
   * `undo` takes back only this author's newest edit, and `select` moves this author's own selection. Without it neither `undo` nor `select` is listed.
   * `mcpTools` throws on an empty or non-string author.
   */
  author?: string;
  /**
   * The kinds of tool the agent may use; the rest do not appear in the tool list and are refused if called. `read`: queries and `listen`;
   * `edit`: `apply_edits`, and with `author` `undo` and `select`; `export`: `save_as`, `export_midi`, `export_stems`; `operations`: `run_operation` for the app's operations (a
   * `readOnly` operation needs `read` instead). Default: all four, so an existing app keeps working; the origin check and pairing token
   * of `@audiorective/mcp` are what keep other web pages out. Restrict it for an agent that should only look, such as `["read"]`.
   */
  allow?: readonly McpToolCategory[];
  /**
   * Let `listen` return sound as well as numbers when the agent asks with `audio: true`: a 16-bit stereo WAV of the start of the rendered range, at most `maxSeconds` long.
   * Default off, because audio is the largest and most private thing a tool can send: it is base64 in a tool result that the agent's model provider receives,
   * and about 192 KB per second at 48 kHz, so the app opts in and picks the length. Returning audio sends the song out of the page like an export does, so it also needs the
   * `export` category in `allow` (the default allows it); an app with `allow: ["read"]` gets the numbers only. When off, `audio: true` returns the numbers and says why audio is not returned.
   * `maxSeconds` must be a finite number greater than 0; `mcpTools` throws otherwise.
   */
  listenAudio?: Readonly<{
    /** Configured audio cap in seconds; only the start of a longer rendered range is returned. */
    maxSeconds: number;
  }>;
}>;

type Args = Record<string, unknown>;

const round = (value: number, digits = 3) => Number(value.toFixed(digits));
/** The `{ code, severity, message }` rows a tool result carries next to its plain `warnings` sentences (same order and count; `time` is left out as it means nothing to an agent). */
const warningRows = (entries: readonly WorkspaceWarning[]) => entries.map(({ code, severity, message }) => ({ code, severity, message }));
const isRecord = (value: unknown): value is Args => typeof value === "object" && value !== null && !Array.isArray(value);
const fail = (message: string, data?: unknown): McpToolResult => ({ content: message, isError: true, ...(data === undefined ? {} : { data }) });
const json = (value: unknown, isError = false): McpToolResult => ({
  content: JSON.stringify(value, null, 2),
  data: value,
  ...(isError ? { isError } : {}),
});
const toon = (value: unknown): McpToolResult => ({ content: encode(value), data: value });

function stringArg(args: Args, name: string, required: boolean): string | undefined | McpToolResult {
  const value = args[name];
  if (value === undefined) return required ? fail(`"${name}" is required.`) : undefined;
  if (typeof value !== "string" || !value.trim()) return fail(`"${name}" must be a non-empty string.`);
  return value;
}

function beatRange(value: unknown, name: string): { startBeat: number; endBeat: number } | McpToolResult {
  if (
    !isRecord(value) ||
    typeof value.startBeat !== "number" ||
    typeof value.endBeat !== "number" ||
    !Number.isFinite(value.startBeat) ||
    !Number.isFinite(value.endBeat) ||
    value.startBeat < 0 ||
    value.startBeat >= value.endBeat
  )
    return fail(`"${name}" must be { startBeat, endBeat } with 0 <= startBeat < endBeat.`);
  return { startBeat: value.startBeat, endBeat: value.endBeat };
}

function timeRange(value: unknown): { startBeat: number; endBeat: number } | { startSeconds: number; endSeconds: number } | McpToolResult {
  if (isRecord(value) && "startSeconds" in value) {
    const { startSeconds, endSeconds } = value;
    if (
      typeof startSeconds !== "number" ||
      typeof endSeconds !== "number" ||
      !Number.isFinite(startSeconds) ||
      !Number.isFinite(endSeconds) ||
      startSeconds < 0 ||
      startSeconds >= endSeconds
    )
      return fail(`"range" must be { startSeconds, endSeconds } with 0 <= startSeconds < endSeconds.`);
    return { startSeconds, endSeconds };
  }
  return beatRange(value, "range");
}

const BEAT_RANGE_SCHEMA = {
  type: "object",
  properties: { startBeat: { type: "number", minimum: 0 }, endBeat: { type: "number", minimum: 0 } },
  required: ["startBeat", "endBeat"],
  description: "Half-open beat range: startBeat is inside, endBeat is not.",
} as const;

const prop = (type: string, description: string, extra: Record<string, unknown> = {}) => ({ type, description, ...extra });
const NUM = (description: string, extra: Record<string, unknown> = {}) => prop("number", description, extra);
const STR = (description: string) => prop("string", description);
const BOOL = (description: string) => prop("boolean", description);
const AT_BEAT = NUM("Project beats (quarter notes from the start), 0 or more. With atSeconds too, both must name the same moment (1e-6 s).", {
  minimum: 0,
});
const AT_SECONDS = NUM("Project seconds, 0 or more. With atBeat too, both must name the same moment (1e-6 s).", { minimum: 0 });
const AS = STR("Names what this step makes, unique in the request; later steps select it as { fromCopy: <name> }.");
const REF_OBJECT = { type: "object", properties: { fromCopy: { type: "string" } }, required: ["fromCopy"], additionalProperties: false };
const CLIP = {
  type: "object",
  description: "{ clipId } or { fromCopy: <as name>, trackId?, trackName?, name? } for clips an earlier step made with `as`.",
  properties: {
    clipId: { type: "string" },
    fromCopy: { type: "string" },
    trackId: { type: "string" },
    trackName: { type: "string" },
    name: { type: "string" },
  },
  additionalProperties: false,
};
const TRACK = {
  description: "A track ID, or { fromCopy: <as name> } for a track an earlier addTrack made.",
  oneOf: [{ type: "string" }, REF_OBJECT],
};
const COLOR = {
  description: 'Track colour as "#rrggbb" (such as "#e5484d"), or null for none.',
  oneOf: [{ type: "string", pattern: "^#[0-9a-fA-F]{6}$" }, { type: "null" }],
};
const TUNING = {
  type: ["object", "null"],
  description: "{ reference: { key, hz }, period, degrees } as read_project shows it under tuning, or null.",
  properties: {
    reference: {
      type: "object",
      properties: {
        key: NUM("Integer MIDI key 0-127 that sounds at hz and is degree 0.", { minimum: 0, maximum: 127 }),
        hz: NUM("Frequency of that key, above 0."),
      },
      required: ["key", "hz"],
      additionalProperties: false,
    },
    period: NUM("Cents of one repeat, above 0 (1200 = an octave)."),
    degrees: {
      type: "array",
      items: { type: "number" },
      description: "Cents above degree 0 for each degree of one period: first 0, strictly ascending, each below period.",
    },
  },
  required: ["reference", "period", "degrees"],
  additionalProperties: false,
};
const SCENE = {
  description: "A scene ID, or { fromCopy: <as name> } for a scene an earlier addScene or duplicateScene made.",
  oneOf: [{ type: "string" }, REF_OBJECT],
};
const SLOT = {
  type: "object",
  description: "One Session cell: { sceneId, trackId }.",
  properties: { sceneId: SCENE, trackId: TRACK },
  required: ["sceneId", "trackId"],
  additionalProperties: false,
};
const EXPRESSION_POINTS = (what: string) => ({
  type: "array",
  description: `${what} as points [{ time, value }]: time from the note's start (0 to its duration, sorted, unique), linear between points.`,
  items: {
    type: "object",
    properties: { time: { type: "number", minimum: 0 }, value: { type: "number" } },
    required: ["time", "value"],
    additionalProperties: false,
  },
});
const EXPRESSION = {
  type: "object",
  description: "Per-note curves: pitch in cents (-4800 to 4800, on top of detune), gain as a linear multiplier (0 or more) and timbre (0 to 1).",
  properties: {
    pitch: EXPRESSION_POINTS("Pitch in cents"),
    gain: EXPRESSION_POINTS("Level multiplier"),
    timbre: EXPRESSION_POINTS("Timbre, 0 to 1"),
  },
  additionalProperties: false,
};
const NOTE_PROPS = {
  pitch: prop("integer", "MIDI note number 0 to 127 (60 is middle C): the 12-TET semitone; use detune for cents.", { minimum: 0, maximum: 127 }),
  start: NUM("Content beats (seconds in a seconds clip), 0 or more.", { minimum: 0 }),
  duration: NUM("Beats (seconds in a seconds clip), more than 0.", { exclusiveMinimum: 0 }),
  velocity: NUM("0 to 1. Default 0.8.", { minimum: 0, maximum: 1 }),
  detune: NUM("Cents added to pitch, -1200 to 1200. Default 0 (editNotes: 0 clears it).", { minimum: -1200, maximum: 1200 }),
  expression: EXPRESSION,
};
const NEW_NOTES = {
  type: "array",
  description: "Notes in content beats (seconds in a seconds clip): [{ pitch, start, duration, velocity?, detune?, expression? }].",
  items: { type: "object", properties: NOTE_PROPS, required: ["pitch", "start", "duration"], additionalProperties: false },
};
const SHAPE = { enum: ["linear", "hold"], description: 'Default "linear".' };
const CURVE = NUM(
  'Bend of a "linear" segment leaving this point, -1 to 1: 0 (default) is straight, 1 rises fast then flattens, -1 starts slow then rises fast. Ignored on "hold".',
  {
    minimum: -1,
    maximum: 1,
  },
);
const GAIN = (what: string) => NUM(`${what} as linear gain: 0 or more, 1 is unity (no upper limit).`, { minimum: 0 });
const POSITIONED = (extra: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties: { atBeat: AT_BEAT, atSeconds: AT_SECONDS, ...extra },
  required,
  additionalProperties: false,
});

export type OpSpec = Readonly<{
  /** Plain-language description of this edit operation for the generated tool schema. */
  summary: string;
  /** JSON Schema entries for the operation arguments, excluding the type discriminant. */
  properties: Readonly<Record<string, unknown>>;
  /** Names of required arguments; omitted when every argument is optional. */
  required?: readonly string[];
}>;

/** Every apply_edits operation: what it does and its fields. The schema, the description and the field list the daw package enforces must agree (a test checks it). */
export const EDIT_OP_SPECS: Readonly<Record<ProjectEditOperation["type"], OpSpec>> = {
  copyRange: {
    summary:
      "Copy a beat range and insert the copy at atBeat; opens room on every track (later clips, tempo, markers and volume automation move later).",
    properties: {
      range: BEAT_RANGE_SCHEMA,
      atBeat: NUM("Project beat to insert at, 0 or more.", { minimum: 0 }),
      placement: { const: "insert" },
      as: AS,
    },
    required: ["range", "atBeat", "placement", "as"],
  },
  moveClip: {
    summary: "Move a timeline clip to a project beat, or by a number of beats, optionally to another track of the same kind.",
    properties: {
      clip: CLIP,
      trackId: TRACK,
      position: {
        type: "object",
        description: "Exactly one of atBeat (absolute project beat, 0 or more) and byBeats (shift, may be negative).",
        properties: { atBeat: { type: "number", minimum: 0 }, byBeats: { type: "number" } },
        additionalProperties: false,
      },
    },
    required: ["clip", "position"],
  },
  resizeClip: {
    summary:
      "Move one or both edges of a clip, in absolute project beats, without deleting content (a MIDI start edge moves its sourceOffset, an audio start edge reveals its recording).",
    properties: { clip: CLIP, start: NUM("Project beat of the start edge."), end: NUM("Project beat of the end edge.") },
    required: ["clip"],
  },
  setClipSourceRange: {
    summary:
      "Choose the part of a clip's content that plays, keeping its position: content beats for MIDI, recording seconds for audio (stretched seconds when time-stretched). On a looped clip the range becomes the loop.",
    properties: { clip: CLIP, start: NUM("Content beat (MIDI) or recording second (audio)."), end: NUM("Greater than start.") },
    required: ["clip", "start", "end"],
  },
  setClipName: {
    summary: "Set a clip's display name (timeline or Session slot).",
    properties: { clip: CLIP, name: STR("Non-empty.") },
    required: ["clip", "name"],
  },
  splitClip: {
    summary:
      "Split a timeline clip at a project position strictly inside it; the left piece keeps the clip's ID and `as` names the right piece. A position row with both atBeat and atSeconds must have them agree at the current tempo (1e-6 s).",
    properties: { clip: CLIP, atBeat: AT_BEAT, atSeconds: AT_SECONDS, as: AS },
    required: ["clip"],
  },
  duplicateClip: {
    summary:
      "Copy a timeline clip to a project position (own track or trackId of the same kind); atBeat and atSeconds together must agree (1e-6 s). linked: true shares a MIDI clip's notes (default false).",
    properties: { clip: CLIP, atBeat: AT_BEAT, atSeconds: AT_SECONDS, trackId: TRACK, linked: BOOL("MIDI only. Default false."), as: AS },
    required: ["clip"],
  },
  removeClip: { summary: "Remove a timeline clip (a Session slot clip goes with clearSlot).", properties: { clip: CLIP }, required: ["clip"] },
  setClipLoop: {
    summary:
      "Repeat part of a clip's content for the clip's whole length, or stop with null. MIDI: { startBeat, endBeat } in content beats; audio: { startSeconds, endSeconds } in recording seconds, 0 <= start < end inside the recording.",
    properties: {
      clip: CLIP,
      loop: {
        description: "null removes the loop.",
        oneOf: [
          { type: "null" },
          {
            type: "object",
            properties: { startBeat: { type: "number" }, endBeat: { type: "number" } },
            required: ["startBeat", "endBeat"],
            additionalProperties: false,
          },
          {
            type: "object",
            properties: { startSeconds: { type: "number" }, endSeconds: { type: "number" } },
            required: ["startSeconds", "endSeconds"],
            additionalProperties: false,
          },
        ],
      },
    },
    required: ["clip", "loop"],
  },
  setClipWarp: {
    summary:
      'Put an audio clip on the beat grid, change its warp, or take it off with null. A warped clip is placed and measured in project beats and follows tempo changes; the markers tie seconds of the recording to project beats. Without markers the clip\'s current start and end (or its stretch anchors) become the markers. mode "stretch" keeps the pitch, "repitch" lets it follow the speed. Null keeps the clip\'s position and length in seconds under the current tempo.',
    properties: {
      clip: CLIP,
      warp: {
        description: "null takes the warp off.",
        oneOf: [
          { type: "null" },
          {
            type: "object",
            properties: {
              mode: { type: "string", enum: ["stretch", "repitch"] },
              markers: {
                type: "array",
                description: "At least two, increasing in both source and beat; the clip keeps its start beat and the markers give the shape.",
                items: {
                  type: "object",
                  properties: { source: { type: "number", minimum: 0 }, beat: { type: "number" } },
                  required: ["source", "beat"],
                  additionalProperties: false,
                },
              },
            },
            required: ["mode"],
            additionalProperties: false,
          },
        ],
      },
    },
    required: ["clip", "warp"],
  },
  addMidiClip: {
    summary:
      'Add a MIDI clip to a MIDI track at a project beat. notes and sourceOffset are content beats; linkedTo shares another MIDI clip\'s notes instead of notes. With timeBase "seconds" the clip is placed at atSeconds and duration, notes and sourceOffset are project seconds: it stays where it is when the tempo changes (no loop, not linkable, not for a Session slot).',
    properties: {
      trackId: TRACK,
      atBeat: NUM("Project beat, 0 or more (a beats clip; a seconds clip may give it instead of atSeconds).", { minimum: 0 }),
      atSeconds: NUM("Project seconds, 0 or more (a seconds clip).", { minimum: 0 }),
      timeBase: { enum: ["beats", "seconds"], description: 'Unit of the clip\'s position, length and notes. Default "beats".' },
      duration: NUM("Clip length in beats (seconds for a seconds clip), more than 0.", { exclusiveMinimum: 0 }),
      notes: NEW_NOTES,
      sourceOffset: NUM("Content beat where the clip starts. Default 0."),
      name: STR("Display name."),
      linkedTo: CLIP,
      as: AS,
    },
    required: ["trackId", "duration"],
  },
  setAudioClipEnvelope: {
    summary: "Set an audio clip's gain and fades; an omitted field keeps its value.",
    properties: {
      clip: CLIP,
      gain: GAIN("Clip level"),
      fadeIn: NUM("Seconds, 0 or more; fadeIn + fadeOut must fit the clip.", { minimum: 0 }),
      fadeOut: NUM("Seconds, 0 or more.", { minimum: 0 }),
    },
    required: ["clip"],
  },
  setAudioClipGainAutomation: {
    summary: "Replace an audio clip's gain automation (empty list clears it); point times are seconds of the original recording.",
    properties: {
      clip: CLIP,
      points: {
        type: "array",
        items: {
          type: "object",
          properties: {
            atSourceSeconds: NUM("Seconds of the original recording, 0 or more, unique.", { minimum: 0 }),
            value: GAIN("Gain"),
            shape: SHAPE,
            curve: CURVE,
          },
          required: ["atSourceSeconds", "value"],
          additionalProperties: false,
        },
      },
    },
    required: ["clip", "points"],
  },
  setVolumeAutomation: {
    summary:
      "Replace a track's volume automation (empty list clears it); each point is at a unique project position, atBeat or atSeconds (both must agree at the current tempo, 1e-6 s). A position in beats is converted with the tempo map as it is at this step of the request, so put tempo changes first in `ops`.",
    properties: {
      trackId: TRACK,
      points: { type: "array", items: POSITIONED({ value: GAIN("Gain"), shape: SHAPE, curve: CURVE }, ["value"]) },
    },
    required: ["trackId", "points"],
  },
  setParameterAutomation: {
    summary:
      "Replace the automation lane of one parameter (empty list removes it). Four kinds of target: an effect, built-in or custom (deviceId \"trackId:slotId\" from read_project effectDevices; parameterId a read_device_params row id, wet included, but not the switches enabled and a filter's mode, not a reverb's decay (not audio-rate), and not a parameter a macro drives), a WebCLAP plug-in (deviceId its id from read_project devices; parameterId a row of its table), a track's mixer (deviceId \"trackId::mixer\"; parameterId pan, -1 to 1, or send:<busId> for the level of one of its sends, 0 or more), and a track's generator (deviceId \"trackId::generator\" from read_project generators; parameterId a row of its parameters; the lane is sampled at the start of each generated beat). A track's volume is not here: use setVolumeAutomation. Each point is at a unique project position, atBeat or atSeconds, with a value in the parameter's units within its min and max; shape hold keeps the value to the next point. The lane plays instead of the stored value while it exists, and follows its target: removing the slot, the device or the send removes the lane.",
    properties: {
      deviceId: STR(
        '"trackId:slotId" of an effect (read_project effectDevices), a WebCLAP device ID (devices), "trackId::mixer", or "trackId::generator".',
      ),
      parameterId: STR('The `id` of a read_device_params row of that device; "pan" or "send:<busId>" on a mixer.'),
      points: {
        type: "array",
        items: POSITIONED({ value: NUM("In the parameter's own units, within its min and max."), shape: SHAPE, curve: CURVE }, ["value"]),
      },
    },
    required: ["deviceId", "parameterId", "points"],
  },
  setControllerLane: {
    summary:
      "Replace one MIDI controller lane of a MIDI track (sustain, mod wheel, any controller, pitch bend, pressure, program): the lane is { expression, channel, controller }; an empty list removes it. Points are project positions, atBeat or atSeconds, value an integer (0 to 127; 0 to 16383 for pitchBend, centre 8192). Two points at one position are a step; shape hold keeps the value to the next point. Plays in Arrangement with the track's clips.",
    properties: {
      trackId: TRACK,
      expression: { enum: ["channelController", "pitchBend", "channelPressure", "polyPressure", "programChange"], description: "The MIDI message." },
      channel: NUM("MIDI channel 0 to 15.", { minimum: 0, maximum: 15 }),
      controller: NUM("The controller number 0 to 119 for channelController, the key 0 to 127 for polyPressure; leave out otherwise.", {
        minimum: 0,
        maximum: 127,
      }),
      points: {
        type: "array",
        items: POSITIONED({ value: NUM("Integer in the controller's range.", { minimum: 0, maximum: 16383 }), shape: SHAPE, curve: CURVE }, [
          "value",
        ]),
      },
    },
    required: ["trackId", "expression", "channel", "points"],
  },
  addNotes: {
    summary: "Add notes to a MIDI clip (timeline or slot); the receipt's createdNotes lists their IDs.",
    properties: { clip: CLIP, notes: NEW_NOTES },
    required: ["clip", "notes"],
  },
  removeNotes: {
    summary: "Delete notes by ID (read_notes lists them).",
    properties: { clip: CLIP, noteIds: { type: "array", items: { type: "string" } } },
    required: ["clip", "noteIds"],
  },
  editNotes: {
    summary: "Change notes by ID in content beats (seconds in a seconds clip); an omitted field stays; expression null clears the curves.",
    properties: {
      clip: CLIP,
      notes: {
        type: "array",
        items: {
          type: "object",
          properties: { id: { type: "string" }, ...NOTE_PROPS, expression: { ...EXPRESSION, type: ["object", "null"] } },
          required: ["id"],
          additionalProperties: false,
        },
      },
    },
    required: ["clip", "notes"],
  },
  rippleDelete: {
    summary: "Delete a half-open range from the whole song and close the gap; crossfade true is 5 ms, a number is seconds, false or omitted is none.",
    properties: {
      range: {
        description: "{ startBeat, endBeat } or { startSeconds, endSeconds }.",
        oneOf: [
          BEAT_RANGE_SCHEMA,
          {
            type: "object",
            properties: { startSeconds: { type: "number", minimum: 0 }, endSeconds: { type: "number", minimum: 0 } },
            required: ["startSeconds", "endSeconds"],
            additionalProperties: false,
          },
        ],
      },
      crossfade: { oneOf: [{ type: "boolean" }, { type: "number", minimum: 0 }] },
    },
    required: ["range"],
  },
  makeClipUnique: { summary: "Give a linked MIDI clip its own copy of the notes.", properties: { clip: CLIP }, required: ["clip"] },
  addTrack: {
    summary: "Add a track at the end; the receipt's createdTracks lists its ID.",
    properties: {
      name: STR("Non-empty."),
      kind: { enum: ["audio", "midi", "bus"] },
      volume: GAIN("Track level"),
      muted: BOOL("Default false."),
      solo: BOOL("Default false."),
      pan: NUM("-1 (left) to 1 (right), 0 is centre. Default 0.", { minimum: -1, maximum: 1 }),
      busRole: { enum: ["submix", "effect"], description: 'Bus tracks only. Default "submix".' },
      color: COLOR,
      as: AS,
    },
    required: ["name", "kind"],
  },
  removeTrack: {
    summary: "Remove a track with its clips, slot clips and devices; routes to a removed bus are cleared.",
    properties: { trackId: TRACK },
    required: ["trackId"],
  },
  setTrackName: { summary: "Rename a track.", properties: { trackId: TRACK, name: STR("Non-empty.") }, required: ["trackId", "name"] },
  setTrackColor: {
    summary: "Set a track's colour, or clear it with null.",
    properties: { trackId: TRACK, color: COLOR },
    required: ["trackId", "color"],
  },
  moveTrack: {
    summary: "Put a track at a position in the track order (the master is not in it).",
    properties: { trackId: TRACK, index: prop("integer", "0 is first; the position after the move.", { minimum: 0 }) },
    required: ["trackId", "index"],
  },
  setTrackVolume: { summary: "Set a track's level.", properties: { trackId: TRACK, volume: GAIN("Track level") }, required: ["trackId", "volume"] },
  setTrackMuted: {
    summary: "Mute or unmute a track (mute wins over solo).",
    properties: { trackId: TRACK, muted: { type: "boolean" } },
    required: ["trackId", "muted"],
  },
  setTrackSolo: { summary: "Solo or unsolo a track.", properties: { trackId: TRACK, solo: { type: "boolean" } }, required: ["trackId", "solo"] },
  setTrackPan: {
    summary: "Set a track's stereo position.",
    properties: { trackId: TRACK, pan: NUM("-1 (left) to 1 (right), 0 is centre.", { minimum: -1, maximum: 1 }) },
    required: ["trackId", "pan"],
  },
  setTrackRouting: {
    summary: "Replace a track's output and post-fader sends; no cycles.",
    properties: {
      trackId: TRACK,
      routing: {
        type: "object",
        properties: {
          outputBusId: { description: "A bus track, or null for the master. Default null.", oneOf: [{ type: "null" }, ...TRACK.oneOf] },
          sends: {
            type: "array",
            items: {
              type: "object",
              properties: { busId: TRACK, gain: GAIN("Send level") },
              required: ["busId", "gain"],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    },
    required: ["trackId", "routing"],
  },
  setTrackEffects: {
    summary:
      "Replace a track's ordered inserts. Each is { id, type: filter|delay|eq|compressor|limiter|reverb|custom, enabled, wet 0..1, ...settings } as read_project shows them under trackEffects (compressor: threshold -100..0 dB, ratio 1..20, knee 0..40 dB, attack 0..1 s, release 0.001..5 s; limiter: threshold -100..0 dB, release 0.001..5 s, with a 5 ms lookahead the mix compensates; reverb: decay 0.1..10 s, preDelay 0..1 s, generated from these two numbers so no audio is saved, and decay cannot take an automation lane); a custom slot is { id, type: \"custom\", enabled, wet, effect (an app-defined effect ID), parameters: [{ id, name, min, max, default, value, step?, unit? }] } and plays only when the page's Workspace knows that effect (else it passes dry audio and warns).",
    properties: { trackId: TRACK, effects: { type: "array", items: { type: "object" } } },
    required: ["trackId", "effects"],
  },
  setEffectSidechain: {
    summary:
      'Feed an insert\'s extra input from another track\'s signal, or clear it with source null: a Ducker\'s or Compressor\'s "sidechain" keyed by a kick track. source = { trackId, tap } with tap "pre-fader" (default: after the source\'s inserts, before its fader, pan and mute, so a muted kick still keys) or "post-fader". slotId is the insert\'s id from read_project trackEffects; jack is the input name ("sidechain"). The key steers the insert and never reaches the output. A source that would close a loop through buses, sends and sidechains is rejected with a sentence naming the tracks. Deleting the source track leaves the entry: the input is silent until Undo or a new source.',
    properties: {
      trackId: TRACK,
      slotId: STR("The insert's id on that track."),
      jack: STR('The insert\'s extra input, such as "sidechain".'),
      source: {
        description: "The keying track and tap, or null to clear.",
        oneOf: [
          { type: "null" },
          {
            type: "object",
            properties: { trackId: TRACK, tap: { enum: ["pre-fader", "post-fader"], description: 'Default "pre-fader".' } },
            required: ["trackId"],
            additionalProperties: false,
          },
        ],
      },
    },
    required: ["trackId", "slotId", "jack", "source"],
  },
  setTrackGenerator: {
    summary:
      'Give a MIDI track a generator, replace its settings, or remove it with generator null. A generated track\'s notes are made while the Arrangement plays, by an app-defined generator the page\'s Workspace knows (read_project `generators` lists each track\'s generator ID, seed and parameter values); an ID the page does not know leaves the track playing its clips only and warns. generator = { generator: "<definition id>", seed: number, parameters: [{ id, name, min, max, default, value, step?, unit? }] } as read_project shows it. Set one parameter value with setDeviceParameter and automate one with setParameterAutomation, both on deviceId "<trackId>::generator". The notes are not stored in the song: to turn them into a clip, the app calls workspace.freezeGenerator.',
    properties: {
      trackId: TRACK,
      generator: {
        type: ["object", "null"],
        description: "{ generator, seed, parameters } as read_project shows it under generators, or null to remove.",
      },
    },
    required: ["trackId", "generator"],
  },
  setTrackTuning: {
    summary:
      "Give a track its own tuning table, or null to follow the song's (a track sounds its own table, else the song's, else 12-TET with A4 = 440 Hz). Notes keep their keys. tuning = { reference: { key (integer 0-127), hz }, period (cents, 1200 = octave), degrees: [cents above degree 0 for each degree of one period: first 0, ascending, each below period] } as read_project shows it; key reference.key + n plays degree n, wrapping every degrees.length keys one period up.",
    properties: { trackId: TRACK, tuning: TUNING },
    required: ["trackId", "tuning"],
  },
  setTrackSampler: {
    summary:
      "Give a MIDI track a sampler saved in the song, or null to remove it. sampler = { zones: [{ id?, name?, audio: { sampleRate, channels: number[][] }, rootNote?, lowNote?, highNote?, release?, volume?, chokeGroup?, loopStart?, loopEnd?, lowVelocity?, highVelocity?, tune? }] }, 1 to 128 zones (rootNote, lowNote, highNote integers 0-127, defaults 60, 0, 127; release seconds 0-30, default 0.005; volume 0-1, default 1; chokeGroup optional string of 1-64 letters, digits, - or _: a new note on a zone releases the sounding voices of the other zones with the same chokeGroup, as a drum kit's open and closed hat do). A note sounds every zone whose lowNote..highNote holds its key and whose lowVelocity..highVelocity (0-1, default 0 and 1, ends included) holds its velocity, layered; a note that matches no zone is silent. loopStart and loopEnd together (seconds into the sample at its natural pitch, 0 <= loopStart < loopEnd <= the sample length) make a zone hold for the whole note by repeating that region, then fade over release; without them it plays once. tune (cents, -100 to 100, default 0) tunes the zone finely on top of its transposition from rootNote, and shortens or lengthens the sample with the pitch. Velocity layers switch at the boundary, with no crossfade; a drum kit is one zone per key (lowNote = highNote, rootNote defaults to that key). The track plays its first instrument plug-in, else the page's instruments entry for it, else its patch, else this sampler; effect plug-ins (role effect in read_project devices) work on that sound. A zone whose id the track already has may leave audio out and keeps its sample, so a key range or level changes without sending samples again; read_project lists each zone's keys and length under the track's sampler, never the samples. Inline samples are for short sounds (planar floats -1..1, 8000-192000 Hz, 1-2 channels, up to 60 s); an app sets longer ones with project.setTrackSampler. Other DAWs do not hear the sampler.",
    properties: { trackId: TRACK, sampler: { type: ["object", "null"], description: "{ zones } as described, or null." } },
    required: ["trackId", "sampler"],
  },
  setTrackEffectPreset: {
    summary: "Replace a track's inserts and macros together.",
    properties: { trackId: TRACK, preset: { type: "object", description: "{ effects, macros? } as read_project shows them under trackEffects." } },
    required: ["trackId", "preset"],
  },
  setTrackMacroValue: {
    summary: "Set one effect macro of a track.",
    properties: { trackId: TRACK, macroId: { type: "string" }, value: NUM("0 to 1.", { minimum: 0, maximum: 1 }) },
    required: ["trackId", "macroId", "value"],
  },
  setMasterVolume: { summary: "Set the master level.", properties: { volume: GAIN("Master level") }, required: ["volume"] },
  setTuning: {
    summary:
      "Set the song's tuning table, or null for 12-TET (A4 = 440 Hz). Every track without its own table (setTrackTuning) sounds it. Notes keep their keys. tuning = { reference: { key (integer 0-127), hz }, period (cents, 1200 = octave), degrees: [cents above degree 0 for each degree of one period: first 0, ascending, each below period] } as read_project shows it; key reference.key + n plays degree n, wrapping every degrees.length keys one period up. Example, 24-EDO from middle C: { reference: { key: 60, hz: 261.6256 }, period: 1200, degrees: [0, 50, 100, ... 1150] }.",
    properties: { tuning: TUNING },
    required: ["tuning"],
  },
  setTitle: { summary: "Set the song title.", properties: { title: STR("Non-empty.") }, required: ["title"] },
  setTempoChanges: {
    summary: "Replace all tempo changes (read tempoChanges first); a change at beat 0 sets the starting tempo, without one it stays.",
    properties: {
      changes: {
        type: "array",
        items: {
          type: "object",
          properties: { beat: NUM("0 or more, unique.", { minimum: 0 }), bpm: NUM("At least 1.", { minimum: 1 }) },
          required: ["beat", "bpm"],
          additionalProperties: false,
        },
      },
    },
    required: ["changes"],
  },
  setTimeSignatureChanges: {
    summary: "Replace all time signature changes (read signatureChanges first); a change at beat 0 sets the starting signature.",
    properties: {
      changes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            beat: NUM("0 or more, unique.", { minimum: 0 }),
            numerator: prop("integer", "Beats per bar, 1 or more.", { minimum: 1 }),
            denominator: prop("integer", "A power of two: 1, 2, 4, 8, 16.", { minimum: 1 }),
          },
          required: ["beat", "numerator", "denominator"],
          additionalProperties: false,
        },
      },
    },
    required: ["changes"],
  },
  setMarkers: {
    summary:
      "Replace all markers (read markers first); each is a name at a unique project position, atBeat or atSeconds (both must agree at the current tempo, 1e-6 s). A position in beats is converted with the tempo map as it is at this step of the request, so put tempo changes first in `ops`.",
    properties: { markers: { type: "array", items: POSITIONED({ name: STR("Non-empty.") }, ["name"]) } },
    required: ["markers"],
  },
  removeDevice: {
    summary: "Remove a device from its track's chain (read_project lists devices).",
    properties: { deviceId: { type: "string" } },
    required: ["deviceId"],
  },
  moveDevice: {
    summary: "Put a device at a position in its track's chain.",
    properties: { deviceId: { type: "string" }, index: prop("integer", "0 is first.", { minimum: 0 }) },
    required: ["deviceId", "index"],
  },
  setDeviceParameter: {
    summary:
      "Set one parameter of a device: a WebCLAP plug-in, a built-in effect or a track's generator (deviceId trackId::generator; read_device_params lists deviceId, each row's id and its range). Send `expectedValue` (the row's value you read) so a value the person changed meanwhile returns conflict instead of being overwritten (equal within a relative 1e-6 counts as unchanged). Joins the same undo step as the other operations.",
    properties: {
      deviceId: STR(
        'A device ID from read_project (devices), or "trackId:slotId" for a built-in effect (read_project effectDevices, which names a custom effect under `effect`).',
      ),
      parameterId: STR("The `id` of a read_device_params row."),
      value: {
        oneOf: [{ type: "number" }, { type: "string" }],
        description:
          "In the row's units, within its min and max; a stepped row (`step: 1`) snaps it to the nearest whole step, and the receipt's deviceParameters reports the value applied (the index, for a choice row). On a choice row (the read_device_params row has `choices`: an effect's `enabled`, a filter's `mode`) send one of the choices as a string (\"highpass\") or its index; any other string is rejected and the message lists the choices.",
      },
      expectedValue: {
        oneOf: [{ type: "number" }, { type: "string" }],
        description:
          "The row's value as you read it (the current label on a choice row); a different current value (beyond a relative 1e-6, so a float32 value copied back still matches) returns status conflict with the current value and changes nothing.",
      },
    },
    required: ["deviceId", "parameterId", "value"],
  },
  addScene: {
    summary: "Add an empty Session scene at the end or after afterSceneId; the receipt's createdScenes lists its ID.",
    properties: { name: STR('Default "Scene N".'), afterSceneId: SCENE, as: AS },
  },
  renameScene: { summary: "Rename a scene.", properties: { sceneId: SCENE, name: STR("Non-empty.") }, required: ["sceneId", "name"] },
  moveScene: {
    summary: "Put a scene at a position in the scene order.",
    properties: { sceneId: SCENE, index: prop("integer", "0 is first.", { minimum: 0 }) },
    required: ["sceneId", "index"],
  },
  removeScene: { summary: "Remove a scene and the clips in its slots.", properties: { sceneId: SCENE }, required: ["sceneId"] },
  duplicateScene: {
    summary: 'Copy a scene with its slot clips, after it or after afterSceneId; the copy is named "<name> copy".',
    properties: { sceneId: SCENE, afterSceneId: SCENE, as: AS },
    required: ["sceneId"],
  },
  setMidiClip: {
    summary: "Put a new MIDI clip in a slot of a MIDI track, replacing its clip. duration is beats; notes and sourceOffset are content beats.",
    properties: {
      slot: SLOT,
      duration: NUM("Beats, more than 0.", { exclusiveMinimum: 0 }),
      notes: NEW_NOTES,
      sourceOffset: NUM("Content beat where the clip starts. Default 0."),
      name: STR("Display name."),
      as: AS,
    },
    required: ["slot", "duration"],
  },
  moveSlotClip: {
    summary: "Move a slot's clip to another slot of a track of the same kind, replacing its clip; it keeps its ID.",
    properties: { from: SLOT, to: SLOT },
    required: ["from", "to"],
  },
  clearSlot: { summary: "Empty a slot.", properties: { slot: SLOT }, required: ["slot"] },
  copyToSlot: {
    summary:
      "Put a copy of a timeline or slot clip in a slot of a track of the same kind, replacing its clip. linked: true shares a MIDI clip's notes.",
    properties: { clip: CLIP, slot: SLOT, linked: BOOL("MIDI only. Default false."), as: AS },
    required: ["clip", "slot"],
  },
  copyToArrangement: {
    summary:
      "Place a copy of a slot's clip on the timeline at a project position (atBeat and atSeconds together must agree, 1e-6 s), on the slot's track or trackId (same kind). linked: true shares a MIDI clip's notes.",
    properties: { slot: SLOT, trackId: TRACK, atBeat: AT_BEAT, atSeconds: AT_SECONDS, linked: BOOL("MIDI only. Default false."), as: AS },
    required: ["slot"],
  },
};

/** The full JSON Schema of one operation object. `apply_edits` does not send it (the tool list stays small; `runProjectEdits` validates every field and names the allowed ones), but tests and tools can use it. */
export function opSchema(type: string, spec: OpSpec) {
  return {
    type: "object",
    description: spec.summary,
    properties: { type: { const: type }, ...spec.properties },
    required: ["type", ...(spec.required ?? [])],
    additionalProperties: false,
  };
}

/** One line per operation for the tool description: `name{required, optional?}: summary`. */
function opLine(type: string, spec: OpSpec): string {
  const required = new Set(spec.required ?? []);
  const fields = Object.keys(spec.properties).map((key) => (required.has(key) ? key : `${key}?`));
  return `- ${type}{${fields.join(", ")}}: ${spec.summary}`;
}

/** The part of a clip's content that plays, as flat fields: beats for a MIDI clip, seconds of the recording for an audio clip. */
function windowFields(clip: ProjectClip | null | undefined) {
  if (!clip) return { timeBase: "", sourceOffset: "", sourceLength: "", loopStart: "", loopEnd: "", stretchRatio: "" };
  if (clip.kind === "midi")
    return {
      timeBase: clip.timeBase,
      sourceOffset: round(clip.sourceOffset),
      sourceLength: "",
      loopStart: clip.loop ? round(clip.loop.startBeat) : "",
      loopEnd: clip.loop ? round(clip.loop.endBeat) : "",
      stretchRatio: "",
    };
  return {
    // A warped clip is placed and measured in beats, as a beats MIDI clip is; its loop beats are on the markers' axis.
    timeBase: clip.warp ? "beats" : "",
    sourceOffset: round(clip.sourceOffset),
    sourceLength: round(clip.sourceLength),
    loopStart: clip.loop ? round("startSeconds" in clip.loop ? clip.loop.startSeconds : clip.loop.startBeat) : "",
    loopEnd: clip.loop ? round("endSeconds" in clip.loop ? clip.loop.endSeconds : clip.loop.endBeat) : "",
    stretchRatio: clip.stretch ? round(clip.stretch.ratio) : "",
  };
}

function timelineClip(project: Project, id: string): ProjectClip | undefined {
  for (const track of project.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === id);
    if (clip) return clip;
  }
  return undefined;
}

/** A curve longer than this is summarized in `read_project` as a count and its first and last position; `read_automation` returns the points. */
const AUTOMATION_SUMMARY_LIMIT = 32;

/** Where a curve point sits, for the first and last of a long curve. */
type CurvePoint = { time: number; value: number; shape: "linear" | "hold"; curve?: number };
/** The `curve` field of a row, only for a bent segment, so a straight curve reads as before. */
const bend = (point: CurvePoint) => (point.curve ? { curve: point.curve } : {});
type CurveShape = { row: (point: CurvePoint) => Record<string, unknown>; position: (point: CurvePoint) => Record<string, unknown> };

/** A track volume point as `setVolumeAutomation` takes it: both positions, unrounded so the row goes back unchanged. */
const volumeCurve = (project: Project): CurveShape => {
  const position = (point: CurvePoint) => ({ atBeat: project.tempoMap.secondsToBeat(point.time), atSeconds: point.time });
  return { position, row: (point) => ({ ...position(point), value: point.value, shape: point.shape, ...bend(point) }) };
};
/** A clip gain point as `setAudioClipGainAutomation` takes it. */
const gainCurve: CurveShape = {
  position: (point) => ({ atSourceSeconds: point.time }),
  row: (point) => ({ atSourceSeconds: point.time, value: point.value, shape: point.shape, ...bend(point) }),
};

/** Whether a lane of this expression has a controller number (`channelController`) or key (`polyPressure`); the other expressions have none. */
const numberedLane = (expression: ControllerExpression): boolean => expression === "channelController" || expression === "polyPressure";

/** A controller lane point as `setControllerLane` takes it: its beat, the seconds it falls at now, the value and shape. */
const controllerCurve = (project: Project): CurveShape => {
  const position = (point: CurvePoint) => ({ atBeat: point.time, atSeconds: project.tempoMap.beatToSeconds(point.time) });
  return { position, row: (point) => ({ ...position(point), value: point.value, shape: point.shape, ...bend(point) }) };
};

/** One owner's curve as `{ <key>, points }`, or `{ <key>, count, first, last }` (positions only) when it is long. */
function curveRows(key: string, id: string, points: readonly CurvePoint[], shape: CurveShape) {
  if (points.length <= AUTOMATION_SUMMARY_LIMIT) return { [key]: id, points: points.map(shape.row) };
  return { [key]: id, count: points.length, first: shape.position(points[0]), last: shape.position(points[points.length - 1]) };
}

/** How many history entries `read_project` lists (newest undo steps first, then redo steps); `historyEntriesTruncated` counts the rest. */
const HISTORY_ENTRY_LIMIT = 20;

/** A compact, readable view of the project for `read_project`. */
function projectView(workspace: Workspace, author?: string) {
  return untracked(() => {
    const project = workspace.project;
    const overview = project.overview();
    const selection = selectionFor(project).state.value;
    const mixer = new Map(project.tracks.map((track) => [track.id, track]));
    const tracks = overview.tracks.map(({ id, name, kind, clips, tuning, sampler }) => {
      const track = mixer.get(id)!;
      return {
        id,
        name,
        color: track.color ?? "",
        kind,
        busRole: track.busRole ?? "",
        volume: round(track.volume, 4),
        muted: track.muted,
        solo: track.solo,
        pan: round(track.pan, 4),
        output: track.routing.outputBusId ?? "master",
        clips: clips.length,
        tuning,
        ...(sampler ? { sampler } : {}),
      };
    });
    const devices = project.tracks.flatMap((track) =>
      track.devices.map((device, index) => ({
        id: device.id,
        trackId: track.id,
        index,
        name: device.name,
        pluginId: device.pluginId,
        ...(device.role ? { role: device.role } : {}),
        parameters: device.parameters.length,
      })),
    );
    const effectDevices = project.tracks.flatMap((track) =>
      track.effects.map((slot) => ({
        id: effectDeviceId(track.id, slot.id),
        trackId: track.id,
        slotId: slot.id,
        type: slot.type,
        ...(slot.type === "custom" ? { effect: slot.effect } : {}),
        parameters: effectSlotParameters(slot).length,
      })),
    );
    const trackEffects = project.tracks
      .filter((track) => track.effects.length || track.effectMacros.length)
      .map((track) => ({ trackId: track.id, effects: track.effects, macros: track.effectMacros }));
    const generators = project.tracks.flatMap((track) =>
      track.generator
        ? [
            {
              trackId: track.id,
              deviceId: generatorDeviceId(track.id),
              generator: track.generator.generator,
              seed: track.generator.seed,
              parameters: track.generator.parameters.map((row) => ({ ...row })),
            },
          ]
        : [],
    );
    const routing = project.tracks
      .filter((track) => track.routing.outputBusId !== null || track.routing.sends.length)
      .map((track) => ({
        trackId: track.id,
        routing: { outputBusId: track.routing.outputBusId, sends: track.routing.sends.map(({ busId, gain }) => ({ busId, gain })) },
      }));
    const volumeAutomation = project.tracks
      .filter((track) => track.volumeAutomation.length)
      .map((track) => curveRows("trackId", track.id, track.volumeAutomation, volumeCurve(project)));
    const parameterAutomation = project.tracks.flatMap((track) =>
      track.parameterAutomation.map((lane) => {
        const { deviceId: _id, ...rest } = curveRows("deviceId", lane.deviceId, lane.points, volumeCurve(project));
        return { trackId: track.id, deviceId: lane.deviceId, parameterId: lane.parameterId, ...rest };
      }),
    );
    const controllerLanes = project.tracks.flatMap((track) =>
      track.controllerLanes.map((lane) => {
        const { expression, channel, controller } = lane;
        const { trackId: _id, ...rest } = curveRows("trackId", track.id, lane.points, controllerCurve(project));
        // The controller number (or key) only exists for the numbered expressions: setControllerLane takes none for the others.
        return { trackId: track.id, expression, channel, ...(numberedLane(expression) ? { controller } : {}), ...rest };
      }),
    );
    const everyClip = [
      ...project.tracks.flatMap((track) => track.clips),
      ...sessionFor(project).scenes.flatMap((scene) =>
        project.tracks.flatMap((track) => sessionFor(project).clipAt({ sceneId: scene.id, trackId: track.id }) ?? []),
      ),
    ];
    const clipEnvelopes = everyClip.flatMap((clip) =>
      clip.kind === "audio" && clip.envelope
        ? [{ id: clip.id, gain: round(clip.envelope.gain, 4), fadeIn: round(clip.envelope.fadeIn), fadeOut: round(clip.envelope.fadeOut) }]
        : [],
    );
    const clipGainAutomation = everyClip.flatMap((clip) =>
      clip.kind === "audio" && clip.gainAutomation?.points.length ? [curveRows("clipId", clip.id, clip.gainAutomation.points, gainCurve)] : [],
    );
    const clips = overview.tracks.flatMap((track) =>
      track.clips.map((clip) => ({
        id: clip.id,
        name: clip.name ?? "",
        kind: clip.kind,
        track: track.name,
        startBeat: round(clip.startBeat),
        durationBeats: round(clip.durationBeats),
        startSeconds: round(clip.startSeconds),
        durationSeconds: round(clip.durationSeconds),
        ...windowFields(timelineClip(project, clip.id)),
        linkedTo: clip.linkedTo?.join(",") ?? "",
      })),
    );
    const slots = overview.session.flatMap((scene) =>
      scene.clips.map((clip) => ({
        scene: scene.name,
        sceneId: scene.id,
        id: clip.id,
        name: clip.name ?? "",
        kind: clip.kind,
        track: clip.trackName,
        duration: round(clip.duration),
        unit: clip.unit,
        ...windowFields(sessionFor(project).clipAt({ sceneId: scene.id, trackId: clip.trackId })),
      })),
    );
    const history = project.cells.history.value;
    const entries = project.cells.historyEntries.value;
    const others = Object.entries(selectionsOf(project).value).filter(([name]) => name !== author);
    let extensions: { extensions?: unknown; extensionsError?: string } = {};
    try {
      const summaries = project.extensionSummaries();
      if (summaries.length) extensions = { extensions: summaries };
    } catch (error) {
      extensions = { extensionsError: error instanceof Error ? error.message : String(error) };
    }
    return {
      title: overview.title,
      version: overview.version,
      bpm: overview.bpm,
      signature: `${overview.signature[0]}/${overview.signature[1]}`,
      ...(overview.signatureChanges.length
        ? {
            signatureChanges: overview.signatureChanges.map(({ beat, numerator, denominator }) => ({ beat, numerator, denominator })),
          }
        : {}),
      tempoChanges: overview.tempoChanges.map(({ beat, bpm }) => ({ beat, bpm })),
      markers: overview.markers.map(({ name, time }) => ({ name, atBeat: project.tempoMap.secondsToBeat(time), atSeconds: time })),
      masterVolume: round(project.masterVolume, 4),
      tuning: overview.tuning,
      tracks,
      ...(devices.length ? { devices } : {}),
      ...(effectDevices.length ? { effectDevices } : {}),
      ...(routing.length ? { routing } : {}),
      ...(trackEffects.length ? { trackEffects } : {}),
      ...(generators.length ? { generators } : {}),
      ...(volumeAutomation.length ? { volumeAutomation } : {}),
      ...(parameterAutomation.length ? { parameterAutomation } : {}),
      ...(controllerLanes.length ? { controllerLanes } : {}),
      clips,
      ...(clipEnvelopes.length ? { clipEnvelopes } : {}),
      ...(clipGainAutomation.length ? { clipGainAutomation } : {}),
      scenes: overview.session.map(({ id, name }) => ({ id, name })),
      slotClips: slots,
      selection: {
        trackId: selection.trackId,
        clipIds: [...selection.clipIds],
        openClipId: selection.openClipId,
        noteIds: [...selection.noteIds],
        notes: selection.notes.map(({ clipId, noteId }) => ({ clipId, noteId })),
        range: selection.range ? { startBeat: selection.range.startBeat, endBeat: selection.range.endBeat } : null,
        pointer: selection.pointer ? { trackId: selection.pointer.trackId, beat: selection.pointer.beat } : null,
      },
      playback: {
        playing: workspace.player.isPlaying.value,
        positionSeconds: round(workspace.position),
        needsSync: workspace.cells.needsSync.value,
        error: workspace.cells.error.value,
      },
      history: { undo: history.undo ?? null, redo: history.redo ?? null },
      ...(entries.length
        ? {
            historyEntries: entries.slice(0, HISTORY_ENTRY_LIMIT).map(({ id, label, author: by, side }) => ({ id, label, author: by ?? "", side })),
            ...(entries.length > HISTORY_ENTRY_LIMIT ? { historyEntriesTruncated: entries.length - HISTORY_ENTRY_LIMIT } : {}),
          }
        : {}),
      ...(others.length
        ? {
            selections: Object.fromEntries(
              others.map(([name, state]) => [
                name,
                {
                  trackId: state.trackId,
                  clipIds: [...state.clipIds],
                  openClipId: state.openClipId,
                  noteIds: [...state.noteIds],
                  notes: state.notes.map(({ clipId, noteId }) => ({ clipId, noteId })),
                  range: state.range ? { startBeat: state.range.startBeat, endBeat: state.range.endBeat } : null,
                  pointer: state.pointer ? { trackId: state.pointer.trackId, beat: state.pointer.beat } : null,
                },
              ]),
            ),
          }
        : {}),
      ...extensions,
      operations: project.operations.list().map(({ name, description, input, readOnly }) => ({ name, description, readOnly, input })),
    };
  });
}

async function playbackState(workspace: Workspace, version: ProjectVersion) {
  const status = await workspace.editStatus(version);
  return {
    status,
    inPlayback: status === "applied",
    needsSync: untracked(() => workspace.cells.needsSync.value),
    error: untracked(() => workspace.cells.error.value),
  };
}

function silentSpans(channels: readonly Float32Array[], sampleRate: number, startSeconds: number, thresholdDb: number, minSeconds: number) {
  const frames = channels[0]?.length ?? 0;
  const threshold = 10 ** (thresholdDb / 20);
  const spans: { startSeconds: number; endSeconds: number }[] = [];
  let from = -1;
  const close = (end: number) => {
    if (from >= 0 && (end - from) / sampleRate >= minSeconds)
      spans.push({ startSeconds: round(startSeconds + from / sampleRate), endSeconds: round(startSeconds + end / sampleRate) });
    from = -1;
  };
  for (let frame = 0; frame < frames; frame++) {
    let quiet = true;
    for (const channel of channels)
      if (Math.abs(channel[frame]) > threshold) {
        quiet = false;
        break;
      }
    if (quiet) {
      if (from < 0) from = frame;
    } else close(frame);
  }
  close(frames);
  return spans;
}

/**
 * The tools an agent uses to work on the project a person has open: read it and the person's selection, query it, edit it as one
 * undoable step, run the app's named operations, listen to a range and save. All logic lives here, so any transport can serve them
 * (see `connectMcpBridge` from `@audiorective/mcp/page`).
 *
 * Each tool's `description` is its full contract: the agent reads it in `tools/list`.
 * `read_project` encodes a flat view of `project.overview()` with `@toon-format/toon`: uniform lists such as `clips` become one header and one row per clip.
 * A curve of more than 32 points shows only its `count` and its `first` and `last` position; `read_automation` returns the points. Every position row shows `atBeat` and `atSeconds` at full precision, so a row can be sent back to the operation that replaces the list.
 * The `selection` block is what the person has selected (`selectionFor(project)`); it is not saved, not undoable and does not change `version`.
 * Every clip carries the window of its content that plays as flat fields: `sourceOffset`, `sourceLength` (audio only), `loopStart` and `loopEnd` (empty without a loop) and `stretchRatio` (audio only). A MIDI clip's values are content beats, an audio clip's values are seconds of the recording.
 * `listen` with `trackIds` renders only those tracks as a live solo of them would sound (send returns included, a muted track stays silent, the project's own solo flags are ignored); an id that is not a track returns an error naming it.
 * `listen` and `export_stems` return `warnings` (sentences) and `warningEntries` (`{ code, severity, message }`, same order and count, from the same code table as `workspace.cells.warningEntries`); both are absent when there is nothing to warn about.
 * `data` of a `McpToolResult` never reaches the agent: put every fact the agent must see in `content`.
 * A stale `expectedVersion` returns `status: "conflict"`.
 */
export function mcpTools(workspace: Workspace, options: McpToolsOptions = {}): readonly McpTool[] {
  const prefix = `Agent: ${options.labelPrefix ?? ""}`;
  const allowed = resolveAllow(options.allow);
  const author = options.author;
  if (author !== undefined && (typeof author !== "string" || !author.trim())) throw new Error("mcpTools: author must be a non-empty string.");
  const listenAudio = options.listenAudio;
  if (
    listenAudio !== undefined &&
    !(isRecord(listenAudio) && typeof listenAudio.maxSeconds === "number" && Number.isFinite(listenAudio.maxSeconds) && listenAudio.maxSeconds > 0)
  )
    throw new Error("mcpTools: listenAudio.maxSeconds must be a finite number greater than 0.");
  const guard =
    (run: (args: Args) => Promise<McpToolResult> | McpToolResult) =>
    async (raw: unknown): Promise<McpToolResult> => {
      try {
        if (raw !== undefined && raw !== null && !isRecord(raw)) return fail("Arguments must be a JSON object.");
        return await run(raw ?? {});
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    };

  const tools: McpTool[] = [
    {
      name: "read_project",
      category: "read",
      description:
        "Read the open project as TOON text: title, tempo and meter, markers, tracks, every clip with its beats and seconds, Session scenes, what the person has SELECTED (selection.clipIds, openClipId, range), the current `version`, playback state, undo labels, the app's own data as `extensions` (each `{ id, summary }`: what the app's data means, such as which pattern sits at which bars; only extensions that publish a summary appear) and the app's named operations (each with its `input` JSON Schema: pass exactly those fields to run_operation; `readOnly: true` ones only answer a question and change nothing). Clips carry sourceOffset, sourceLength (audio) and loopStart/loopEnd: the window of the content that plays, in beats for MIDI clips and seconds of the recording for audio clips. An audio clip that is time-stretched also carries stretchRatio (timeline seconds per second of audio; empty when it is not stretched). Call it first and again after any conflict. Positions are in beats (quarter notes from the start) unless named seconds.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      call: guard(async () => toon(callableOperations(projectView(workspace, author), allowed))),
    },
    {
      name: "find",
      category: "read",
      description:
        'Locate content. `{ type: "clips", name?, trackId?, trackName?, range?, relation? }` returns the matching clips (names are not unique: check `count`). `{ type: "marker", name, occurrence? }` returns one marker. Ranges are half-open beats.',
      inputSchema: {
        type: "object",
        properties: {
          type: { enum: ["clips", "marker"] },
          name: { type: "string" },
          trackId: { type: "string" },
          trackName: { type: "string" },
          range: BEAT_RANGE_SCHEMA,
          relation: { enum: ["overlaps", "contained"], description: 'How a clip relates to `range`. Default "overlaps".' },
          occurrence: { type: "integer", minimum: 1, description: "Which marker of that name, counting from 1 in time order. Default 1." },
        },
        required: ["type"],
      },
      call: guard((args) => {
        const project = workspace.project;
        if (args.type === "marker") {
          const name = stringArg(args, "name", true);
          if (typeof name !== "string") return name!;
          const occurrence = args.occurrence;
          if (occurrence !== undefined && (!Number.isInteger(occurrence) || (occurrence as number) < 1))
            return fail(`"occurrence" must be a positive integer (1 is the first).`);
          const marker = untracked(() => project.findMarker({ name, occurrence: occurrence as number | undefined }));
          if (!marker) return fail(`No marker named "${name}"${occurrence === undefined ? "" : ` at occurrence ${occurrence}`}.`);
          return toon({
            name: marker.name,
            seconds: round(marker.time),
            beat: round(untracked(() => project.tempoMap.secondsToBeat(marker.time))),
          });
        }
        if (args.type !== "clips") return fail(`"type" must be "clips" or "marker".`);
        const query: {
          name?: string;
          trackId?: string;
          trackName?: string;
          range?: { startBeat: number; endBeat: number };
          relation?: "overlaps" | "contained";
        } = {};
        for (const key of ["name", "trackId", "trackName"] as const) {
          const value = stringArg(args, key, false);
          if (value !== undefined && typeof value !== "string") return value;
          if (value !== undefined) query[key] = value;
        }
        if (args.range !== undefined) {
          const range = beatRange(args.range, "range");
          if ("content" in range) return range;
          query.range = range;
        }
        if (args.relation !== undefined) {
          if (args.relation !== "overlaps" && args.relation !== "contained") return fail(`"relation" must be "overlaps" or "contained".`);
          query.relation = args.relation;
        }
        const found = untracked(() => project.findClips(query));
        return toon({
          count: found.length,
          clips: found.map((clip) => ({
            id: clip.id,
            name: clip.name ?? "",
            kind: clip.kind,
            trackId: clip.trackId,
            track: clip.trackName,
            startBeat: round(clip.startBeat),
            durationBeats: round(clip.durationBeats),
            startSeconds: round(clip.startSeconds),
            durationSeconds: round(clip.durationSeconds),
            ...windowFields(timelineClip(project, clip.id)),
          })),
        });
      }),
    },
    {
      name: "read_notes",
      category: "read",
      description:
        "List the notes of one MIDI clip as TOON rows `id,pitch,start,duration,velocity,hidden`, with `detune,expression` before `hidden` when a listed note has them. `pitch` is the 12-TET semitone; `detune` is cents on top of it (empty for none); `expression` is a JSON string of the note's `{ pitch?, gain?, timbre? }` curves (points `{ time, value }`, time from the note's start; empty for none), sent back as an object to addNotes or editNotes. `window.timeBase` is `beats` or `seconds`: in a seconds clip start, duration and the window are seconds and do not move with the tempo. Pass `range` (content beats) when you only need part of a long clip. start and duration are CONTENT beats (the beats addNotes, editNotes and setClipSourceRange use; the clip plays the window starting at `window.sourceOffset`, so a note at start 0 is not at the clip's start when sourceOffset is not 0). `hidden` is true for a note the clip's window or loop does not play. Optional `range` { startBeat, endBeat } (content beats, half-open) keeps only notes that overlap it. Works for timeline and Session clips; linked clips share notes.",
      inputSchema: {
        type: "object",
        properties: {
          clipId: { type: "string" },
          range: { ...BEAT_RANGE_SCHEMA, description: "Content beats; keeps notes overlapping [startBeat, endBeat)." },
        },
        required: ["clipId"],
        additionalProperties: false,
      },
      call: guard((args) => {
        const clipId = stringArg(args, "clipId", true);
        if (typeof clipId !== "string") return clipId!;
        const unknown = Object.keys(args).find((key) => key !== "clipId" && key !== "range");
        if (unknown !== undefined) return fail(`Unknown field "${unknown}"; allowed: clipId, range.`);
        let range: { startBeat: number; endBeat: number } | undefined;
        if (args.range !== undefined) {
          const checked = beatRange(args.range, "range");
          if ("content" in checked) return checked;
          range = checked;
        }
        const project = workspace.project;
        const clip = untracked(() => timelineClip(project, clipId) ?? findSlotClip(project, clipId));
        if (!clip) return fail(`No clip "${clipId}". Use read_project or find to get clip ids.`);
        if (clip.kind !== "midi") return fail(`Clip "${clipId}" is an audio clip: it has no notes.`);
        const all = untracked(() => clip.midi.notes.value);
        const passes = midiPasses(clip.sourceOffset, clip.loop, clip.duration);
        const plays = (note: { start: number; duration: number }) =>
          passes.some(({ from, to }) => note.start < to && (note.start + note.duration > from || note.start >= from));
        const shown = range
          ? all.filter((note) => note.start < range.endBeat && (note.start + note.duration > range.startBeat || note.start >= range.startBeat))
          : all;
        return toon({
          clipId,
          version: untracked(() => project.cells.version.value),
          window: {
            timeBase: clip.timeBase,
            sourceOffset: round(clip.sourceOffset),
            durationBeats: round(clip.duration),
            loopStart: clip.loop ? round(clip.loop.startBeat) : "",
            loopEnd: clip.loop ? round(clip.loop.endBeat) : "",
          },
          count: shown.length,
          hiddenCount: shown.filter((note) => !plays(note)).length,
          notes: shown.map((note) => ({
            id: note.id,
            pitch: note.pitch,
            start: round(note.start),
            duration: round(note.duration),
            velocity: round(note.velocity),
            // The two columns appear when a listed note has them, so a clip of plain notes reads as it always did.
            ...(shown.some((item) => item.detune || item.expression)
              ? { detune: note.detune ? round(note.detune) : "", expression: note.expression ? JSON.stringify(note.expression) : "" }
              : {}),
            hidden: !plays(note),
          })),
        });
      }),
    },
    {
      name: "read_automation",
      category: "read",
      description:
        'List the points of one automation curve in the shape the replace ops take: a row has `curve` (-1 to 1) only when its segment is bent; `{ trackId }` returns a track\'s volume curve as rows `atBeat, atSeconds, value, shape` (send them to setVolumeAutomation); `{ trackId, expression, channel, controller? }` returns that MIDI controller lane of the track in the same rows (send them to setControllerLane); `{ clipId }` returns an audio clip\'s gain curve as rows `atSourceSeconds, value, shape` (send them to setAudioClipGainAutomation); `{ deviceId, parameterId }` returns the automation lane of one parameter (deviceId "trackId:slotId" of an effect, a WebCLAP device\'s ID, or "trackId::mixer" with parameterId pan or send:<busId>) as rows `atBeat, atSeconds, value, shape` (send them to setParameterAutomation). read_project shows only a count with the first and last position for a curve of more than 32 points. Optional `range` keeps the points inside it: for a track or a parameter lane { startBeat, endBeat } or { startSeconds, endSeconds } in project time, for a clip { startSeconds, endSeconds } in seconds of the recording (half-open). A range gives only part of the curve: replace a curve only with its full list.',
      inputSchema: {
        type: "object",
        properties: {
          trackId: { type: "string" },
          clipId: { type: "string" },
          deviceId: {
            type: "string",
            description:
              'With parameterId: "trackId:slotId" of an effect, a WebCLAP device ID, or "trackId::mixer"; reads that parameter\'s automation lane.',
          },
          parameterId: { type: "string", description: "With deviceId: the id of a parameter of that device (pan or send:<busId> on a mixer)." },
          expression: {
            enum: ["channelController", "pitchBend", "channelPressure", "polyPressure", "programChange"],
            description: "With trackId: read a MIDI controller lane instead of the volume curve.",
          },
          channel: { type: "integer", minimum: 0, maximum: 15 },
          controller: { type: "integer", minimum: 0, maximum: 127, description: "The controller number (channelController) or key (polyPressure)." },
          range: { description: "Half-open; beats or seconds of the project for a track, seconds of the recording for a clip.", type: "object" },
        },
        additionalProperties: false,
      },
      call: guard((args) => {
        const unknown = Object.keys(args).find(
          (key) => !["trackId", "clipId", "range", "expression", "channel", "controller", "deviceId", "parameterId"].includes(key),
        );
        if (unknown !== undefined)
          return fail(`Unknown field "${unknown}"; allowed: trackId, clipId, range, expression, channel, controller, deviceId, parameterId.`);
        if (args.clipId !== undefined && (args.expression !== undefined || args.channel !== undefined || args.controller !== undefined))
          return fail(`"expression", "channel" and "controller" name a controller lane of a track: give them with "trackId".`);
        if ([args.trackId, args.clipId, args.deviceId].filter((value) => value !== undefined).length !== 1)
          return fail(`Give exactly one of "trackId", "clipId" and "deviceId" (with "parameterId").`);
        if ((args.deviceId === undefined) !== (args.parameterId === undefined))
          return fail(`"deviceId" and "parameterId" go together: they name one parameter lane.`);
        if (args.deviceId !== undefined && (args.expression !== undefined || args.channel !== undefined || args.controller !== undefined))
          return fail(`"expression", "channel" and "controller" name a controller lane of a track: give them with "trackId".`);
        const project = workspace.project;
        const version = untracked(() => project.cells.version.value);
        return untracked(() => {
          if (args.deviceId !== undefined) {
            const deviceId = stringArg(args, "deviceId", true);
            if (typeof deviceId !== "string") return deviceId!;
            const parameterId = stringArg(args, "parameterId", true);
            if (typeof parameterId !== "string") return parameterId!;
            let target: ReturnType<Project["parameterAutomationTarget"]>;
            try {
              target = project.parameterAutomationTarget(deviceId, parameterId);
            } catch (error) {
              return fail(error instanceof Error ? error.message : String(error));
            }
            const track = project.tracks.find((item) => item.id === target.trackId)!;
            let keep = (_seconds: number) => true;
            if (args.range !== undefined) {
              const range = timeRange(args.range);
              if ("content" in range) return range;
              const seconds =
                "startBeat" in range
                  ? { start: project.tempoMap.beatToSeconds(range.startBeat), end: project.tempoMap.beatToSeconds(range.endBeat) }
                  : { start: range.startSeconds, end: range.endSeconds };
              keep = (time) => time >= seconds.start && time < seconds.end;
            }
            const lane = track.parameterAutomation.find((item) => item.deviceId === deviceId && item.parameterId === parameterId);
            const shown = (lane?.points ?? []).filter((point) => keep(point.time));
            return toon({
              deviceId,
              parameterId,
              version,
              total: lane?.points.length ?? 0,
              count: shown.length,
              points: shown.map(volumeCurve(project).row),
              ...(lane ? {} : { note: "This lane does not exist yet; setParameterAutomation creates it from points in these rows." }),
            });
          }
          if (args.trackId !== undefined) {
            const trackId = stringArg(args, "trackId", true);
            if (typeof trackId !== "string") return trackId!;
            const track = project.tracks.find((item) => item.id === trackId);
            if (!track) return fail(`No track "${trackId}". Use read_project to get track ids.`);
            let keep = (_seconds: number) => true;
            if (args.range !== undefined) {
              const range = timeRange(args.range);
              if ("content" in range) return range;
              const seconds =
                "startBeat" in range
                  ? { start: project.tempoMap.beatToSeconds(range.startBeat), end: project.tempoMap.beatToSeconds(range.endBeat) }
                  : { start: range.startSeconds, end: range.endSeconds };
              keep = (time) => time >= seconds.start && time < seconds.end;
            }
            if (args.expression !== undefined) {
              const lane = track.controllerLanes.find(
                (item) => item.expression === args.expression && item.channel === args.channel && item.controller === (args.controller ?? 0),
              );
              if (!lane) {
                const expression = args.expression as ControllerExpression;
                return toon({
                  trackId,
                  expression,
                  channel: args.channel,
                  ...(numberedLane(expression) ? { controller: args.controller ?? 0 } : {}),
                  version,
                  total: 0,
                  count: 0,
                  points: [],
                  note: "This lane does not exist yet; setControllerLane creates it from points in these rows.",
                });
              }
              const laneShape = controllerCurve(project);
              const inside = lane.points.filter((point) => keep(project.tempoMap.beatToSeconds(point.time)));
              return toon({
                trackId,
                expression: lane.expression,
                channel: lane.channel,
                ...(numberedLane(lane.expression) ? { controller: lane.controller } : {}),
                version,
                total: lane.points.length,
                count: inside.length,
                points: inside.map(laneShape.row),
              });
            }
            if (args.channel !== undefined || args.controller !== undefined)
              return fail(`"channel" and "controller" need "expression" to name a controller lane.`);
            const shape = volumeCurve(project);
            const shown = track.volumeAutomation.filter((point) => keep(point.time));
            return toon({ trackId, version, total: track.volumeAutomation.length, count: shown.length, points: shown.map(shape.row) });
          }
          const clipId = stringArg(args, "clipId", true);
          if (typeof clipId !== "string") return clipId!;
          const clip = timelineClip(project, clipId) ?? findSlotClip(project, clipId);
          if (!clip) return fail(`No clip "${clipId}". Use read_project or find to get clip ids.`);
          if (clip.kind !== "audio") return fail(`Clip "${clipId}" is a MIDI clip: it has no gain curve.`);
          let keep = (_seconds: number) => true;
          if (args.range !== undefined) {
            const range = timeRange(args.range);
            if ("content" in range) return range;
            if (!("startSeconds" in range)) return fail(`"range" for a clip must be { startSeconds, endSeconds } in seconds of the recording.`);
            keep = (time) => time >= range.startSeconds && time < range.endSeconds;
          }
          const all = clip.gainAutomation?.points ?? [];
          const shown = all.filter((point) => keep(point.time));
          return toon({ clipId, version, total: all.length, count: shown.length, points: shown.map(gainCurve.row) });
        });
      }),
    },
    {
      name: "read_device_params",
      category: "read",
      description:
        "List the parameters of one device in one shape for a WebCLAP plug-in and a built-in effect: `deviceId` is an ID from read_project `devices`, `trackId:slotId` from `effectDevices`, or `trackId::generator` from `generators`. Each row has `id`, `name`, `kind` (webclap, effect or generator), `min`, `max`, `default`, `value` (what plays now, in the row's units), and where known `unit`, `step` (1: whole numbers; a set value snaps to the nearest one), `text` (the plug-in's display string of the value) and, on a choice row, `choices` (a built-in effect's `enabled`: off, on; a filter's `mode`: lowpass, highpass): `value` is then the index into `choices`, `min` is 0, `max` the last index and `text` the current label. To change one, send apply_edits `{ type: \"setDeviceParameter\", deviceId, parameterId: row.id, value, expectedValue: row.value }`; `expectedValue` makes a value the person moved meanwhile come back as a conflict instead of being overwritten. A plug-in that has not loaded yet has no rows (ask the person to open the project in the page). The returned `version` is the project version the rows were read at.",
      inputSchema: { type: "object", properties: { deviceId: { type: "string" } }, required: ["deviceId"], additionalProperties: false },
      call: guard((args) => {
        const unknown = Object.keys(args).find((key) => key !== "deviceId");
        if (unknown !== undefined) return fail(`Unknown field "${unknown}"; allowed: deviceId.`);
        const deviceId = stringArg(args, "deviceId", true);
        if (typeof deviceId !== "string") return deviceId!;
        return untracked(() => {
          const parameters = workspace.deviceParameters(deviceId);
          return toon({
            deviceId,
            version: workspace.project.cells.version.value,
            count: parameters.length,
            parameters: parameters.map((row) => ({ ...row })),
          });
        });
      }),
    },
    {
      name: "apply_edits",
      category: "edit",
      description: [
        `Apply a list of edit operations as ONE undoable step (the person presses Undo once to remove all of it).`,
        `Pass the \`version\` you last read as expectedVersion.`,
        `If the person changed the project since, you get status "conflict" and nothing changes: call read_project, re-plan and send again.`,
        `Operations run in order and the whole request is all-or-nothing: a step that cannot run returns status "rejected" with its opIndex and a code, and nothing changes.`,
        `Positions: atBeat is project beats (quarter notes from the start), atSeconds is project seconds; give atBeat or atSeconds where an operation takes a position (both are accepted when they name the same moment, within 1e-6 s, so a row from read_project goes back unchanged). resizeClip start/end are absolute project beats for every clip; note start/duration, sourceOffset and setClipLoop beats are CONTENT beats (what read_notes shows); setClipSourceRange is content beats for MIDI and seconds of the recording for audio. A seconds MIDI clip (timeBase seconds, addMidiClip) is positioned and measured in project seconds and does not move when the tempo changes; its note and window times are seconds, and it cannot loop, be linked or go in a Session slot. Volumes, sends and gains are linear gain (0 or more, 1 is unity); pan is -1 (left) to 1 (right).`,
        `Naming results: give an operation that makes clips, tracks or scenes \`as: "name"\`; later steps select clips as { fromCopy: "name", trackName? } and tracks and scenes as { fromCopy: "name" } in trackId or sceneId. The receipt lists created, changed and removed clip IDs, createdNotes, deviceParameters (the value each setDeviceParameter applied), copies, createdTracks and createdScenes, changedTracks and removedTracks, changedScenes (scenes renamed or moved in the order; a filled slot is a clip in created or changed) and removedScenes, and song (any of tempo, timeSignature, markers, title, masterVolume).`,
        `Set-style operations (setTempoChanges, setTimeSignatureChanges, setMarkers, setVolumeAutomation, setParameterAutomation, setControllerLane, setTrackEffects, ...) REPLACE the whole list: read the current one from read_project (read_automation for a curve of more than 32 points) and send the full new list; a row from read_project goes back unchanged.`,
        `Field shapes: clip is always an object, never a bare ID string: { clipId: "<id>" } for an existing clip, or { fromCopy, trackId?, trackName?, name? } for clips an earlier step made with ` as ` (give exactly one of clipId and fromCopy), e.g. { type: "moveClip", clip: { clipId: "c1" }, position: { atBeat: 8 } }; trackId, sceneId, afterSceneId, busId, outputBusId = an ID string or { fromCopy } (outputBusId also null); slot = { sceneId, trackId }; notes = [{ pitch 0-127, start, duration, velocity? 0-1, detune? cents, expression? { pitch?: [{ time, value cents }], gain?: [{ time, value }] } }] in content beats (seconds in a seconds clip); editNotes notes = [{ id, pitch?, start?, duration?, velocity?, detune?, expression? (null clears) }]; range = { startBeat, endBeat } (rippleDelete also { startSeconds, endSeconds }); moveClip position = { atBeat } or { byBeats }; setClipLoop loop = null, { startBeat, endBeat } (MIDI) or { startSeconds, endSeconds } (audio); routing = { outputBusId, sends: [{ busId, gain }] }; tempo changes = [{ beat, bpm }]; time signature changes = [{ beat, numerator, denominator }]; markers = [{ name, atBeat and/or atSeconds }]; volume points = [{ atBeat and/or atSeconds, value, shape? "linear"|"hold", curve? -1..1 (bends a linear segment; 0 is straight) }]; parameter lane points = the same rows with value in the parameter's own units; controller lane points = [{ atBeat and/or atSeconds, value (integer), shape? }]; clip gain points = [{ atSourceSeconds, value, shape? }]; effects and preset as read_project shows trackEffects.`,
        `Operations (fields ending in ? are optional):`,
        ...PROJECT_EDIT_TYPES.map((type) => opLine(type, EDIT_OP_SPECS[type])),
        `Unknown fields are rejected with the allowed list.`,
        `The receipt says whether playback already has the edit (adding or removing a track reaches a playing song like any other edit), or status "noop" when nothing changed. playback.status "failed" means part of it could not be applied (see playback.error); "needs-sync" only follows a sync of the page that failed, and waits for another one.`,
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          expectedVersion: { type: "string", description: "The `version` from read_project or the last receipt." },
          label: { type: "string", description: 'What the edit does, shown in undo history as "Agent: <label>".' },
          ops: {
            type: "array",
            minItems: 1,
            description:
              "The operations in order; each is { type, ...fields } as listed in the tool description. Fields are checked when the operation runs.",
            items: { type: "object", properties: { type: { enum: [...PROJECT_EDIT_TYPES] } }, required: ["type"] },
          },
        },
        required: ["expectedVersion", "label", "ops"],
      },
      call: guard(async (args) => {
        const expectedVersion = stringArg(args, "expectedVersion", true);
        if (typeof expectedVersion !== "string") return expectedVersion!;
        const label = stringArg(args, "label", true);
        if (typeof label !== "string") return label!;
        if (!Array.isArray(args.ops) || args.ops.length === 0 || !args.ops.every(isRecord))
          return fail(`"ops" must be a non-empty array of operation objects, each with a "type".`);
        const project = workspace.project;
        const receipt = project.applyEdits({
          expectedVersion: expectedVersion as ProjectVersion,
          label: `${prefix}${label}`,
          ...(author === undefined ? {} : { author }),
          ops: args.ops,
        } as unknown as ProjectEditRequest);
        if (receipt.status === "conflict")
          return json(
            {
              status: "conflict",
              currentVersion: receipt.version,
              reason: receipt.reason,
              next: "Nothing was changed and the person's edit is kept. Call read_project (read_device_params for a device parameter), check the new state, and send the edit again with the new version. Note and clip IDs usually stay valid when the person changed other material; re-read only what they touched.",
            },
            true,
          );
        if (receipt.status === "rejected")
          return json(
            {
              status: "rejected",
              currentVersion: receipt.version,
              code: receipt.code,
              reason: receipt.reason,
              ...(receipt.opIndex === undefined ? {} : { opIndex: receipt.opIndex }),
              next: "Nothing was changed. Fix the operation and send it again with the same version.",
            },
            true,
          );
        if (receipt.version === expectedVersion)
          return json({
            status: "noop",
            version: receipt.version,
            note: "The edits left the project exactly as it was, so there is no undo step. Check that the values differ from what the project already has.",
          });
        const playback = await playbackState(workspace, receipt.version);
        return json({
          status: "applied",
          version: receipt.version,
          undoLabel: `${prefix}${label}`,
          created: receipt.created,
          createdNotes: receipt.createdNotes,
          deviceParameters: receipt.deviceParameters,
          createdTracks: receipt.createdTracks,
          createdScenes: receipt.createdScenes,
          changed: receipt.changed,
          removed: receipt.removed,
          changedTracks: receipt.changedTracks,
          removedTracks: receipt.removedTracks,
          changedScenes: receipt.changedScenes,
          removedScenes: receipt.removedScenes,
          song: receipt.song,
          copies: receipt.copies,
          playback,
        });
      }),
    },
    {
      name: "undo",
      category: "edit",
      description: `Undo your own newest edit (made through this connection, as "${author ?? ""}"), even when other people or agents edited after it. Their edits stay. If anything your edit touched was changed since, you get status "conflict" and nothing changes: call read_project and decide. With no edit of yours left you get status "rejected" with code "nothing-to-undo". Takes no arguments.`,
      inputSchema: { type: "object", properties: {} },
      call: guard(async () => {
        const project = workspace.project;
        const receipt = project.undo({ author });
        if (receipt.status === "conflict")
          return json(
            {
              status: "conflict",
              currentVersion: receipt.version,
              reason: receipt.reason,
              next: "Nothing was changed. Call read_project, see what changed since your edit, and make a new edit instead of undoing.",
            },
            true,
          );
        if (receipt.status === "rejected")
          return json(
            { status: "rejected", currentVersion: receipt.version, code: receipt.code, reason: receipt.reason, next: "Nothing was changed." },
            true,
          );
        return json({
          status: "applied",
          version: receipt.version,
          ...(receipt.id === undefined ? {} : { id: receipt.id }),
          undone: untracked(() => project.cells.historyEntries.value.find((entry) => entry.id === receipt.id)?.label ?? null),
          changed: receipt.changed,
          created: receipt.created,
          removed: receipt.removed,
          changedTracks: receipt.changedTracks,
          removedTracks: receipt.removedTracks,
          changedScenes: receipt.changedScenes,
          removedScenes: receipt.removedScenes,
          song: receipt.song,
          playback: await playbackState(workspace, receipt.version),
        });
      }),
    },
    {
      name: "select",
      category: "edit",
      description: `Set your own selection (as "${author ?? ""}"), which other writers see in read_project under \`selections\` and which never changes the person's selection or the song. Give any of: trackId (string, or null to clear), clipIds (arrangement clip IDs; [] clears; also selects the first clip's track unless trackId is given), openClipId (string or null), noteIds (note IDs of the open MIDI clip; [] clears; replaces only the open clip's notes), notes (array of { clipId, noteId } across any MIDI clips; replaces the whole note selection, [] clears; noteIds in the result then lists the ones in the open clip), range ({ startBeat, endBeat } in project beats, or null), pointer ({ beat, trackId? } where you are pointing on the timeline: a track lane, or the ruler with trackId null or left out; beat >= 0; or null to clear). Fields you leave out keep their value. IDs must exist; a wrong one is an error and nothing changes.`,
      inputSchema: {
        type: "object",
        properties: {
          trackId: { type: ["string", "null"] },
          clipIds: { type: "array", items: { type: "string" } },
          openClipId: { type: ["string", "null"] },
          noteIds: { type: "array", items: { type: "string" } },
          notes: {
            type: "array",
            items: { type: "object", properties: { clipId: { type: "string" }, noteId: { type: "string" } }, required: ["clipId", "noteId"] },
          },
          range: { type: ["object", "null"], properties: { startBeat: { type: "number" }, endBeat: { type: "number" } } },
          pointer: {
            type: ["object", "null"],
            properties: { trackId: { type: ["string", "null"] }, beat: { type: "number", minimum: 0 } },
            required: ["beat"],
          },
        },
      },
      call: guard(async (args) => {
        const fields = ["trackId", "clipIds", "openClipId", "noteIds", "notes", "range", "pointer"];
        const unknown = Object.keys(args).find((name) => !fields.includes(name));
        if (unknown !== undefined) return fail(`Unknown field "${unknown}". Allowed: ${fields.join(", ")}.`);
        if (!fields.some((name) => args[name] !== undefined)) return fail(`Give at least one of: ${fields.join(", ")}.`);
        const project = workspace.project;
        const idList = (name: string) =>
          args[name] === undefined || (Array.isArray(args[name]) && args[name].every((id) => typeof id === "string"))
            ? undefined
            : fail(`"${name}" must be an array of ID strings.`);
        const bad = idList("clipIds") ?? idList("noteIds");
        if (bad) return bad;
        let noteRefs: { clipId: string; noteId: string }[] | undefined;
        if (args.notes !== undefined) {
          const given = args.notes;
          if (
            !Array.isArray(given) ||
            !given.every((ref) => ref && typeof ref === "object" && typeof ref.clipId === "string" && typeof ref.noteId === "string")
          )
            return fail('"notes" must be an array of { clipId, noteId }.');
          noteRefs = given.map(({ clipId, noteId }) => ({ clipId, noteId }));
        }
        for (const name of ["trackId", "openClipId"])
          if (args[name] !== undefined && args[name] !== null && typeof args[name] !== "string")
            return fail(`"${name}" must be an ID string or null.`);
        let range: { startBeat: number; endBeat: number } | null | undefined;
        if (args.range !== undefined && args.range !== null) {
          const checked = beatRange(args.range, "range");
          if ("content" in checked) return checked;
          range = checked;
        } else if (args.range === null) range = null;
        let pointer: { trackId: string | null; beat: number } | null | undefined;
        if (args.pointer === null) pointer = null;
        else if (args.pointer !== undefined) {
          const given = args.pointer as { trackId?: unknown; beat?: unknown };
          if (typeof given !== "object" || Array.isArray(given)) return fail('"pointer" must be { beat, trackId? } or null.');
          if (typeof given.beat !== "number" || !Number.isFinite(given.beat) || given.beat < 0)
            return fail('"pointer.beat" must be a finite number >= 0.');
          if (given.trackId !== undefined && given.trackId !== null && typeof given.trackId !== "string")
            return fail('"pointer.trackId" must be a track ID string or null.');
          pointer = { trackId: given.trackId ?? null, beat: given.beat };
        }
        return untracked(() => {
          const clips = new Set(project.tracks.flatMap((track) => track.clips.map((clip) => clip.id)));
          const missing = [...((args.clipIds as string[] | undefined) ?? []), ...(typeof args.openClipId === "string" ? [args.openClipId] : [])].find(
            (id) => !clips.has(id),
          );
          if (missing !== undefined) return fail(`No arrangement clip "${missing}".`);
          if (typeof args.trackId === "string" && !project.tracks.some(({ id }) => id === args.trackId))
            return fail(`No track "${String(args.trackId)}".`);
          if (pointer?.trackId != null && !project.tracks.some(({ id }) => id === pointer.trackId)) return fail(`No track "${pointer.trackId}".`);
          const mine = selectionFor(project, author);
          const noteIds = args.noteIds as string[] | undefined;
          if (noteIds?.length) {
            const open = args.openClipId !== undefined ? (args.openClipId as string | null) : mine.state.value.openClipId;
            const clip = project.tracks.flatMap((track) => track.clips).find(({ id }) => id === open);
            if (clip?.kind !== "midi") return fail("noteIds need an open MIDI clip: give openClipId of a MIDI clip too.");
            const known = new Set(clip.midi.notes.value.map(({ id }) => id));
            const unknownNote = noteIds.find((id) => !known.has(id));
            if (unknownNote !== undefined) return fail(`No note "${unknownNote}" in clip "${clip.id}".`);
          }
          for (const { clipId, noteId } of noteRefs ?? []) {
            const clip = project.tracks.flatMap((track) => track.clips).find(({ id }) => id === clipId);
            if (!clip) return fail(`No arrangement clip "${clipId}".`);
            if (clip.kind !== "midi") return fail(`Clip "${clipId}" is not a MIDI clip.`);
            if (!clip.midi.notes.value.some(({ id }) => id === noteId)) return fail(`No note "${noteId}" in clip "${clipId}".`);
          }
          if (args.clipIds !== undefined) mine.selectClips(args.clipIds as string[]);
          if (args.trackId !== undefined) mine.selectTrack(args.trackId as string | null);
          if (args.openClipId !== undefined) mine.openClip(args.openClipId as string | null);
          if (args.noteIds !== undefined) mine.selectNotes(args.noteIds as string[]);
          if (noteRefs !== undefined) mine.selectClipNotes(noteRefs);
          if (range !== undefined) mine.selectRange(range);
          if (pointer !== undefined) mine.point(pointer);
          const state = mine.state.value;
          return json({
            status: "selected",
            selection: {
              trackId: state.trackId,
              clipIds: [...state.clipIds],
              openClipId: state.openClipId,
              noteIds: [...state.noteIds],
              notes: state.notes.map(({ clipId, noteId }) => ({ clipId, noteId })),
              range: state.range ? { startBeat: state.range.startBeat, endBeat: state.range.endBeat } : null,
              pointer: state.pointer ? { trackId: state.pointer.trackId, beat: state.pointer.beat } : null,
            },
          });
        });
      }),
    },
    {
      name: "run_operation",
      category: "operations",
      description:
        "Call one of the app's named operations (listed under `operations` in read_project, each with its `input` JSON Schema) with JSON `args` that use only the fields of that schema: unknown or missing fields are an error that lists the schema. It runs as one undoable step labelled by the operation. A `readOnly` operation is a query: it returns status `read` and its `result`, changes nothing and makes no undo step. Pass `expectedVersion` to refuse when the person has changed the project since you read it (ignored by read-only operations).",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          args: { type: "object" },
          expectedVersion: { type: "string", description: "Optional. A different current version returns a conflict and runs nothing." },
        },
        required: ["name"],
      },
      call: guard(async (args) => {
        const name = stringArg(args, "name", true);
        if (typeof name !== "string") return name!;
        if (args.args !== undefined && !isRecord(args.args)) return fail(`"args" must be a JSON object.`);
        const project = workspace.project;
        const current = untracked(() => project.cells.version.value);
        const operations = untracked(() => project.operations.list());
        const known = operations.map((operation) => operation.name);
        if (!known.includes(name)) return fail(`No operation named "${name}". Available: ${known.length ? known.join(", ") : "none"}.`);
        const found = operations.find((operation) => operation.name === name)!;
        const { input, readOnly } = found;
        const refusal = operationRefusal(allowed, readOnly === true, name);
        if (refusal) return fail(refusal);
        if (!readOnly && args.expectedVersion !== undefined && args.expectedVersion !== current)
          return json(
            {
              status: "conflict",
              currentVersion: current,
              reason: "The project changed since this version was read.",
              next: "Nothing ran. Call read_project and try again with the new version.",
            },
            true,
          );
        try {
          checkOperationArguments(found, args.args ?? {});
        } catch (error) {
          return fail(
            `${error instanceof Error ? error.message : String(error)}${found.example === undefined ? ` Input schema: ${JSON.stringify(input)}` : ""}`,
          );
        }
        const result = project.operations.call(name, args.args ?? {}, { author });
        if (readOnly) return json({ status: "read", result: result ?? null, version: untracked(() => project.cells.version.value) });
        const version = untracked(() => project.cells.version.value);
        if (version === current)
          return json({
            status: "noop",
            result: result ?? null,
            version,
            note: "The operation ran but left the project exactly as it was, so there is no undo step.",
          });
        return json({
          status: "applied",
          result: result ?? null,
          version,
          undoLabel: untracked(() => project.cells.history.value.undo) ?? null,
          playback: await playbackState(workspace, version),
        });
      }),
    },
    {
      name: "listen",
      category: "read",
      description:
        "Render a range of the full mix offline (every track, device and effect; playback is not interrupted) and return evidence as JSON: peakDbFS, truePeakDbTP (true peak, 4x oversampled, within about 0.3 dB; null when silent), loudnessLUFS (null when silent or under 400 ms), silentSpans in project seconds, and a click check per `seamBeats` entry (`hasClick`). `range` is { startBeat, endBeat } or { startSeconds, endSeconds }. Renders the whole mix, or only `trackIds` (each through its own effects, instruments and the bus it outputs to; send returns fed by them are included; a muted track stays silent; the numbers measure the sum of those tracks; selecting a bus also brings in the tracks that feed it), so a track or a pair can be checked on its own. When an insert played dry or the like, `warnings` (sentences) and `warningEntries` (`{ code, severity, message }`, same order; branch on `code`) say so. Returns numbers only, unless `audio: true` and the app allows sound: then a short WAV of the start of the range comes with the numbers. Renders the current version unless `expectedVersion` is given.",
      inputSchema: {
        type: "object",
        properties: {
          range: {
            oneOf: [
              BEAT_RANGE_SCHEMA,
              {
                type: "object",
                properties: { startSeconds: { type: "number", minimum: 0 }, endSeconds: { type: "number", minimum: 0 } },
                required: ["startSeconds", "endSeconds"],
              },
            ],
          },
          expectedVersion: { type: "string" },
          trackIds: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            description: "Hear only these tracks (ids from read_project). Default: every track.",
          },
          audio: {
            type: "boolean",
            description: "Also return a short WAV of the start of the range, when the app allows it (it needs the export permission). Default false.",
          },
          seamBeats: {
            type: "array",
            items: { type: "number" },
            description: "Beats inside the range to check for clicks, such as the joins of an edit.",
          },
          prerollSeconds: { type: "number", minimum: 0 },
          silenceDb: { type: "number", description: "Level under which a stretch counts as silent. Default -60." },
          minSilenceSeconds: { type: "number", minimum: 0, description: "Shortest silent stretch to report. Default 0.1." },
        },
        required: ["range"],
      },
      call: guard(async (args) => {
        const range = timeRange(args.range);
        if ("content" in range) return range;
        const project = workspace.project;
        const expectedVersion = (args.expectedVersion ?? untracked(() => project.cells.version.value)) as ProjectVersion;
        if (typeof expectedVersion !== "string") return fail(`"expectedVersion" must be a string.`);
        let seamBeats: number[] | undefined;
        if (args.seamBeats !== undefined) {
          if (!Array.isArray(args.seamBeats) || !args.seamBeats.every((beat) => typeof beat === "number" && Number.isFinite(beat)))
            return fail(`"seamBeats" must be an array of numbers.`);
          seamBeats = args.seamBeats as number[];
        }
        let trackIds: string[] | undefined;
        if (args.trackIds !== undefined) {
          if (!Array.isArray(args.trackIds) || args.trackIds.length === 0 || !args.trackIds.every((id) => typeof id === "string"))
            return fail(`"trackIds" must be a non-empty array of track ids.`);
          trackIds = args.trackIds as string[];
        }
        if (args.audio !== undefined && typeof args.audio !== "boolean") return fail(`"audio" must be a boolean.`);
        for (const key of ["prerollSeconds", "silenceDb", "minSilenceSeconds"])
          if (args[key] !== undefined && (typeof args[key] !== "number" || !Number.isFinite(args[key]))) return fail(`"${key}" must be a number.`);
        const result = await renderMixRange(workspace, {
          expectedVersion,
          range,
          seamBeats,
          trackIds,
          prerollSeconds: args.prerollSeconds as number | undefined,
        });
        if (result.status === "conflict")
          return json(
            { status: "conflict", currentVersion: result.version, reason: result.reason, next: "Call read_project and listen again." },
            true,
          );
        let audio: McpToolResult["audio"];
        let audioNote: string | undefined;
        if (args.audio === true) {
          if (!listenAudio) audioNote = "Audio is not enabled by this app, so only the numbers are returned.";
          else if (!allowed.has("export"))
            audioNote =
              "Audio needs the export permission, which this app has not granted, so only the numbers are returned. Tell the person if you need to hear it.";
          else {
            const { sampleRate, channels } = result.audio;
            const frames = Math.min(channels[0].length, Math.floor(listenAudio.maxSeconds * sampleRate));
            const bytes = encodeWavBytes({ sampleRate, channels: channels.map((channel) => channel.subarray(0, frames)) }, { bitDepth: 16 });
            let binary = "";
            for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
            audio = { mimeType: "audio/wav", base64: btoa(binary) };
            if (frames < channels[0].length)
              audioNote = `The audio holds the first ${round(frames / sampleRate)} s of the range (the app's limit is ${listenAudio.maxSeconds} s); the numbers cover all of it.`;
          }
        }
        const evidence = {
          status: "rendered",
          version: result.version,
          ...(trackIds ? { trackIds } : {}),
          ...(audioNote ? { audioNote } : {}),
          startSeconds: round(result.startSeconds),
          durationSeconds: round(result.durationSeconds),
          peakDbFS: result.peakDbFS === null ? null : round(result.peakDbFS, 2),
          truePeakDbTP: result.loudness.truePeakDbTP === null ? null : round(result.loudness.truePeakDbTP, 2),
          loudnessLUFS: result.loudnessLUFS === null ? null : round(result.loudnessLUFS, 2),
          silentSpans: silentSpans(
            result.audio.channels,
            result.audio.sampleRate,
            result.startSeconds,
            (args.silenceDb as number | undefined) ?? -60,
            (args.minSilenceSeconds as number | undefined) ?? 0.1,
          ),
          seams: result.seams.map(({ beat, hasClick, jump, localJump }) => ({
            beat,
            hasClick,
            jump: round(jump, 4),
            localJump: round(localJump, 4),
          })),
          historyTruncated: result.historyTruncated,
          ...(result.warnings.length ? { warnings: result.warnings, warningEntries: warningRows(result.warningEntries) } : {}),
        };
        return audio ? { ...json(evidence), audio } : json(evidence);
      }),
    },
    {
      name: "save_as",
      category: "export",
      description:
        "Save the project as a .dawproject file through the app's save handler (the app decides where it goes). Pass `expectedVersion` to refuse if the project has moved on.",
      inputSchema: {
        type: "object",
        properties: { name: { type: "string", description: "File name, for example song.dawproject." }, expectedVersion: { type: "string" } },
        required: ["name"],
      },
      call: guard(async (args) => {
        const name = stringArg(args, "name", true);
        if (typeof name !== "string") return name!;
        if (!options.save) return fail("This app did not provide a save handler, so save_as is unavailable.");
        if (args.expectedVersion !== undefined && typeof args.expectedVersion !== "string") return fail(`"expectedVersion" must be a string.`);
        const bytes = await saveWorkspace(
          workspace,
          args.expectedVersion === undefined ? {} : { expectedVersion: args.expectedVersion as ProjectVersion },
        );
        await options.save(bytes, name);
        return json({ status: "saved", name, bytes: bytes.length, version: untracked(() => workspace.project.cells.version.value) });
      }),
    },
    {
      name: "export_midi",
      category: "export",
      description:
        "Save the project's MIDI tracks as a Standard MIDI File (format 1: tempo and time signatures, then one track per MIDI track with its channels, notes, pedal, controllers and pitch bend; clip windows, loops and linked clips as they play) through the app's save handler. Audio, volume, pan and devices are not in it. Pass `expectedVersion` to refuse if the project has moved on.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "File name, for example song.mid." },
          expectedVersion: { type: "string" },
          ppq: { type: "integer", minimum: 1, maximum: 32767, description: "Ticks per quarter note. Default 960." },
        },
        required: ["name"],
      },
      call: guard(async (args) => {
        const name = stringArg(args, "name", true);
        if (typeof name !== "string") return name!;
        if (!options.save) return fail("This app did not provide a save handler, so export_midi is unavailable.");
        if (args.expectedVersion !== undefined && typeof args.expectedVersion !== "string") return fail(`"expectedVersion" must be a string.`);
        if (args.ppq !== undefined && (typeof args.ppq !== "number" || !Number.isInteger(args.ppq) || args.ppq < 1 || args.ppq > 32767))
          return fail(`"ppq" must be an integer from 1 to 32767.`);
        const project = workspace.project;
        const version = untracked(() => project.cells.version.value);
        if (args.expectedVersion !== undefined && args.expectedVersion !== version)
          return json(
            {
              status: "conflict",
              currentVersion: version,
              reason: "The project changed since this version was read.",
              next: "Call read_project and export again.",
            },
            true,
          );
        const bytes = exportMidiFile(project, args.ppq === undefined ? {} : { ppq: args.ppq as number });
        await options.save(bytes, name);
        return json({ status: "saved", name, bytes: bytes.length, version });
      }),
    },
    {
      name: "export_stems",
      category: "export",
      description:
        "Render every audio and MIDI track to its own 24-bit WAV, all with the same start and length (the song's length plus `tailSeconds`), plus the full mix, and hand each file to the app's save handler as `<name>-<track>.wav` and `<name>-mix.wav`. A stem is the track alone through its own chain and the bus it outputs to; send returns are only in the mix. Muted tracks give silent stems, and the result lists a warning for each silent stem: `warnings` (sentences) and `warningEntries` (`{ code, severity, message }` in the same order; branch on `code`). Playback is not interrupted.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Base name of the files, for example song." },
          range: {
            oneOf: [
              BEAT_RANGE_SCHEMA,
              {
                type: "object",
                properties: { startSeconds: { type: "number", minimum: 0 }, endSeconds: { type: "number", minimum: 0 } },
                required: ["startSeconds", "endSeconds"],
              },
            ],
            description: "What to render. Default: from the start to the end of the last clip.",
          },
          tailSeconds: { type: "number", minimum: 0, description: "Seconds after the end for reverbs and delays. Default 2." },
          includeMix: { type: "boolean", description: "Also save the full mix. Default true." },
          expectedVersion: { type: "string" },
        },
        required: ["name"],
      },
      call: guard(async (args) => {
        const name = stringArg(args, "name", true);
        if (typeof name !== "string") return name!;
        if (!options.save) return fail("This app did not provide a save handler, so export_stems is unavailable.");
        if (args.expectedVersion !== undefined && typeof args.expectedVersion !== "string") return fail(`"expectedVersion" must be a string.`);
        if (args.tailSeconds !== undefined && (typeof args.tailSeconds !== "number" || !Number.isFinite(args.tailSeconds) || args.tailSeconds < 0))
          return fail(`"tailSeconds" must be seconds >= 0.`);
        if (args.includeMix !== undefined && typeof args.includeMix !== "boolean") return fail(`"includeMix" must be true or false.`);
        let range: { startBeat: number; endBeat: number } | { startSeconds: number; endSeconds: number } | undefined;
        if (args.range !== undefined) {
          const parsed = timeRange(args.range);
          if ("content" in parsed) return parsed;
          range = parsed;
        }
        const result = await renderStems(workspace, {
          ...(range ? { range } : {}),
          ...(args.tailSeconds === undefined ? {} : { tailSeconds: args.tailSeconds as number }),
          ...(args.includeMix === undefined ? {} : { includeMix: args.includeMix as boolean }),
          ...(args.expectedVersion === undefined ? {} : { expectedVersion: args.expectedVersion as ProjectVersion }),
        });
        if (result.status === "conflict")
          return json(
            { status: "conflict", currentVersion: result.version, reason: result.reason, next: "Call read_project and export again." },
            true,
          );
        const safe = (text: string) => text.replace(/[^\p{L}\p{N}._-]+/gu, "_");
        const files: { name: string; bytes: number }[] = [];
        const used = new Set<string>();
        const put = async (file: string, audio: PCMData) => {
          let unique = file;
          for (let n = 2; used.has(unique); n++) unique = file.replace(/\.wav$/, `-${n}.wav`);
          used.add(unique);
          const bytes = encodeWavBytes(audio, { bitDepth: 24 });
          await options.save!(bytes, unique);
          files.push({ name: unique, bytes: bytes.length });
        };
        for (const stem of result.stems) await put(`${name}-${safe(stem.name)}.wav`, stem.audio);
        if (result.mix) await put(`${name}-mix.wav`, result.mix);
        return json({
          status: "saved",
          version: result.version,
          sampleRate: result.sampleRate,
          durationSeconds: round(result.durationSeconds),
          files,
          ...(result.warnings.length
            ? {
                warnings: result.warnings,
                warningEntries: warningRows(result.warningEntries),
                next: "Tell the person about each warning: those files are silent.",
              }
            : {}),
        });
      }),
    },
  ];
  return Object.freeze(restrictTools(author === undefined ? tools.filter(({ name }) => name !== "undo" && name !== "select") : tools, allowed));
}
