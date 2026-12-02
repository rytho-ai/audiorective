import type { McpTool, McpToolResult } from "@audiorective/daw/mcp";
import type { App } from "../../app";
import { AGENT } from "../assistant/agent";
import { addComment, allComments, barLabel, replyTo, setResolved, type Comment } from "../comments/model";

/** The comment tools an external agent gets next to the library's tools: they edit `studio.comments` as the assistant, one Undo step each. */

const ok = (value: unknown): McpToolResult => ({ content: JSON.stringify(value, null, 2), data: value });
const fail = (message: string): McpToolResult => ({ content: message, isError: true });
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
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

const unknownFields = (args: Record<string, unknown>, allowed: readonly string[]): string | undefined => {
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
