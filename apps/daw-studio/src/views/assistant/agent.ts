import { mcpTools, type McpTool } from "@audiorective/daw/mcp";
import { selectionFor } from "@audiorective/daw/selection";
import type { App } from "../../app";
import { t } from "../../i18n";
import { glowClips } from "../../motion";
import { appTools } from "../mcp/app-tools";

/** The agent's writer name: every edit, undo and selection it makes is recorded under it. */
export const AGENT = "Assistant";

export type RunStatus = "applied" | "noop" | "conflict" | "rejected" | "error" | "read" | "ok";

export interface LogEntry {
  id: number;
  at: number;
  tool: string;
  /** "label: op, op, op" style one-liner */
  summary: string;
  status: RunStatus;
  /** rejection code / conflict reason / error text */
  detail: string;
  clips: Array<{ id: string; name: string; how: "created" | "changed" | "removed" }>;
  raw: string;
}

export interface Plan {
  label: string;
  ops: unknown[];
  /** where the agent points while it works */
  focus: { trackId: string; beat: number };
  note?: string;
}

let nextId = 1;
export const agentLog: LogEntry[] = [];
const listeners = new Set<() => void>();
export const onLogChange = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
const emit = () => listeners.forEach((fn) => fn());
/** Add a line to the log for something the agent did without going through the tool layer (the comment it leaves). */
export function logAgentAction(entry: Omit<LogEntry, "id" | "at" | "raw">): void {
  agentLog.unshift({ ...entry, id: nextId++, at: Date.now(), raw: entry.summary });
  if (agentLog.length > 60) agentLog.length = 60;
  emit();
}
export const clearLog = () => ((agentLog.length = 0), emit());

/** Tool set of the agent writer, rebuilt per call so it always binds the current Workspace. */
export function agentTools(app: App): readonly McpTool[] {
  return [...mcpTools(app.ws, { author: AGENT }), ...appTools(app)];
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function parse(content: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(content);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const clipNames = (app: App): Map<string, string> => {
  const m = new Map<string, string>();
  for (const t of app.project.overview().tracks) for (const c of t.clips) m.set(c.id, `${t.name} / ${c.name ?? c.id}`);
  return m;
};

function summarize(tool: string, args: Record<string, unknown>): string {
  if (tool === "apply_edits") {
    const ops = Array.isArray(args.ops) ? (args.ops as Array<{ type?: string }>) : [];
    const counts = new Map<string, number>();
    for (const o of ops) counts.set(String(o?.type ?? "?"), (counts.get(String(o?.type ?? "?")) ?? 0) + 1);
    const list = [...counts].map(([k, n]) => (n > 1 ? `${k}×${n}` : k)).join(", ");
    return `${String(args.label ?? "")}  [${list || t("assistant.noOps")}]`;
  }
  return JSON.stringify(args).slice(0, 120);
}

/** Logs the result of one tool call in the activity log (and pulses the clips an edit touched). `before` is `clipNames(app)` taken before the call. */
export function recordToolResult(
  app: App,
  tool: string,
  args: Record<string, unknown>,
  content: string,
  isError: boolean,
  before: Map<string, string>,
): { entry: LogEntry; receipt: Record<string, any> | null } {
  const receipt = parse(content);
  const after = clipNames(app);
  let status: RunStatus = isError ? "error" : "ok";
  if (receipt && typeof receipt.status === "string") status = receipt.status as RunStatus;
  else if (isError) status = "error";
  const detail = String((receipt?.code ? `${receipt.code}: ` : "") + (receipt?.reason ?? (isError && !receipt ? content : "")));
  const clips: LogEntry["clips"] = [];
  const add = (ids: unknown, how: "created" | "changed" | "removed") => {
    if (Array.isArray(ids))
      for (const id of ids)
        if (typeof id === "string") clips.push({ id, how, name: (how === "removed" ? before : after).get(id) ?? before.get(id) ?? id });
  };
  if (receipt) {
    add(receipt.created, "created");
    add(receipt.changed, "changed");
    add(receipt.removed, "removed");
  }
  const entry: LogEntry = { id: nextId++, at: Date.now(), tool, summary: summarize(tool, args), status, detail, clips, raw: content };
  agentLog.unshift(entry);
  if (agentLog.length > 60) agentLog.length = 60;
  emit();
  // an agent edit is an external event: pulse the clips it created or changed once the arrangement has redrawn
  if (status === "applied") requestAnimationFrame(() => glowClips(clips.filter((c) => c.how !== "removed").map((c) => c.id)));
  return { entry, receipt };
}

/** The clip names of the open song, to name what a call created or removed. */
export const snapshotClips = clipNames;

/** Calls one tool of the agent's tool set, logs the result and returns it. Never throws. */
export async function callTool(
  app: App,
  tool: string,
  args: Record<string, unknown>,
): Promise<{ entry: LogEntry; data: any; receipt: Record<string, any> | null }> {
  const before = clipNames(app);
  const t = agentTools(app).find((x) => x.name === tool);
  let content = "";
  let isError = false;
  let data: unknown;
  if (!t) {
    content = `No tool named "${tool}".`;
    isError = true;
  } else {
    try {
      const r = await t.call(args);
      content = r.content;
      isError = !!r.isError;
      data = r.data;
    } catch (err) {
      content = err instanceof Error ? err.message : String(err);
      isError = true;
    }
  }
  const { entry, receipt } = recordToolResult(app, tool, args, content, isError, before);
  return { entry, data: data ?? receipt, receipt };
}

/** Move the agent's visible pointer (through its own `select` tool). */
export async function pointAt(app: App, trackId: string, beat: number, clipIds?: string[]) {
  const args: Record<string, unknown> = { trackId, pointer: { trackId, beat } };
  if (clipIds) args.clipIds = clipIds;
  const t = agentTools(app).find((x) => x.name === "select");
  await t?.call(args).catch(() => undefined);
}

export function clearAgentSelection(app: App) {
  selectionFor(app.project, AGENT).clear();
}

/** Runs an apply_edits plan the way a visible collaborator would: point there, work, then select what it touched. */
export async function runPlan(app: App, plan: Plan) {
  await pointAt(app, plan.focus.trackId, plan.focus.beat, []);
  await sleep(500);
  const version = app.project.overview().version;
  const res = await callTool(app, "apply_edits", { expectedVersion: version, label: plan.label, ops: plan.ops });
  const r = res.receipt;
  const touched = [...(r?.created ?? []), ...(r?.changed ?? [])].filter((x: unknown): x is string => typeof x === "string");
  await pointAt(app, plan.focus.trackId, plan.focus.beat, touched);
  return res;
}
