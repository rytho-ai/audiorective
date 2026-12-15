import { defineExtension } from "@audiorective/daw";
import type { Project } from "@audiorective/daw/project";
import type { App } from "../../app";
import { t } from "../../i18n";
import { AGENT } from "../assistant/agent";

/** One answer under a comment. */
export interface CommentReply {
  id: string;
  /** The writer's id (the person's name, or the assistant's "Assistant"). */
  author: string;
  text: string;
  /** Epoch milliseconds. */
  createdAt: number;
}

/**
 * A remark pinned to song time. `start` / `end` are quarter-note beats of the song, not clip positions: a comment stays
 * on its bar when clips move, and follows the bar (not the second) when the tempo changes. `trackId` ties it to a lane;
 * without one it belongs to the whole song and shows on the ruler.
 */
export interface Comment {
  id: string;
  author: string;
  start: number;
  /** Present for a range; a point comment has none. */
  end?: number;
  trackId?: string;
  text: string;
  resolved: boolean;
  createdAt: number;
  replies: CommentReply[];
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * App data in the song (saved as extensions/studio.comments in the .dawproject, undoable inside project.edit).
 * `summary` lets an MCP agent that reads the project see the conversation without a special tool.
 */
export const commentsExt = defineExtension({
  id: "studio.comments",
  defaultValue: (): Comment[] => [],
  validate(data): Comment[] {
    if (!Array.isArray(data)) throw new TypeError("studio.comments must be a list");
    return data.filter(
      (c): c is Comment =>
        !!c && typeof c.id === "string" && typeof c.author === "string" && typeof c.text === "string" && isNum(c.start) && Array.isArray(c.replies),
    );
  },
  summary: (list) =>
    list.map((c) => ({
      id: c.id,
      author: c.author,
      startBeat: c.start,
      ...(c.end !== undefined ? { endBeat: c.end } : {}),
      ...(c.trackId ? { trackId: c.trackId } : {}),
      text: c.text,
      resolved: c.resolved,
      replies: c.replies.map((r) => ({ author: r.author, text: r.text })),
    })),
});

/** Tracked read: every comment of the song in time order. */
export function allComments(project: Project): readonly Comment[] {
  return [...project.extension(commentsExt).value].sort((a, b) => a.start - b.start || a.createdAt - b.createdAt);
}

/**
 * The lane a comment shows on. A comment whose track was deleted is shown on the ruler like a song-wide one (the
 * remark about the time stays useful); undoing the deletion puts it back on its lane, so nothing is written on delete.
 * Tracked read.
 */
export function laneOf(project: Project, c: Comment): string | null {
  return c.trackId && project.tracks.some((tr) => tr.id === c.trackId) ? c.trackId : null;
}

export const isAgentAuthor = (author: string): boolean => author === AGENT;
/** The name to show: the person's own name as is, the assistant in the UI language. */
export const authorName = (author: string): string => (isAgentAuthor(author) ? t("assistant.agentName") : author);
export const authorInitial = (author: string): string => Array.from(authorName(author))[0] ?? "?";

const newId = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;

/** The bars a comment covers ("第 9–12 小節" / "Bars 9–12"). A range ending exactly on a bar line does not count that bar. */
export function barLabel(project: Project, c: Pick<Comment, "start" | "end">): string {
  const a = project.meterMap.beatToBar(c.start).bar;
  const b = c.end === undefined ? a : project.meterMap.beatToBar(Math.max(c.start, c.end - 1e-6)).bar;
  return b > a ? t("comments.bars", { a, b }) : t("comments.bar", { n: a });
}

export const excerpt = (text: string, max = 24): string => {
  const one = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(one);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : one;
};

// ---- edits: one project.edit = one Undo step, under the writer's own id ------------------------------------------------

export interface NewComment {
  start: number;
  end?: number;
  trackId?: string;
  text: string;
}

/** Add a comment as `author` (default: the person). Returns its id, or null when the text is empty. */
export function addComment(app: App, input: NewComment, author: string = app.author): string | null {
  const text = input.text.trim();
  if (!text) return null;
  const project = app.project;
  const id = newId("cm");
  const range = input.end !== undefined && input.end > input.start + 1e-6;
  const comment: Comment = {
    id,
    author,
    start: input.start,
    ...(range ? { end: input.end } : {}),
    ...(input.trackId ? { trackId: input.trackId } : {}),
    text,
    resolved: false,
    createdAt: Date.now(),
    replies: [],
  };
  project.edit(t("comments.edit.add"), () => project.extension(commentsExt).update((list) => void list.push(comment)), { author });
  return id;
}

export function replyTo(app: App, commentId: string, text: string, author: string = app.author): void {
  const body = text.trim();
  if (!body) return;
  const project = app.project;
  const reply: CommentReply = { id: newId("rp"), author, text: body, createdAt: Date.now() };
  project.edit(
    t("comments.edit.reply"),
    () =>
      project.extension(commentsExt).update((list) => {
        list.find((c) => c.id === commentId)?.replies.push(reply);
      }),
    { author },
  );
}

export function setResolved(app: App, commentId: string, resolved: boolean, author: string = app.author): void {
  const project = app.project;
  project.edit(
    t(resolved ? "comments.edit.resolve" : "comments.edit.reopen"),
    () =>
      project.extension(commentsExt).update((list) => {
        const c = list.find((x) => x.id === commentId);
        if (c) c.resolved = resolved;
      }),
    { author },
  );
}

export function deleteComment(app: App, commentId: string): void {
  const project = app.project;
  project.edit(
    t("comments.edit.delete"),
    () =>
      project.extension(commentsExt).update((list) => {
        const i = list.findIndex((x) => x.id === commentId);
        if (i >= 0) list.splice(i, 1);
      }),
    { author: app.author },
  );
}
