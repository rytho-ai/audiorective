/**
 * Undo and redo for the person, the "undo agent batch" action, and the history list.
 *
 * Reads: the Project's history entries.
 */

import { agent, noteFitChange } from "../app/agent-session";
import { $ } from "../app/dom";
import { project, scriptsFit, syncMine } from "../app/model";
import { endTriplet, state } from "../app/state";
import { AGENT, YOU } from "../binding";
import { scheduleRender } from "./render-loop";
import { toast } from "./toast";

// ---------------------------------------------------------------- undo
export function undoMine() {
  endTriplet();
  const fitBefore = scriptsFit();
  const r = project.undo({ author: YOU });
  noteFitChange(fitBefore);
  if (r.status === "conflict") toast("撤回被擋住了：Agent 之後改過同一顆音，或同一類記號。先撤回 Agent 那一步，或直接改回來。");
  else if (r.status === "rejected") toast("你沒有可以撤回的步驟");
  state.selection = null;
  syncMine(null, []);
  scheduleRender();
}
export function redoMine() {
  const fitBefore = scriptsFit();
  const r = project.redo({ author: YOU });
  noteFitChange(fitBefore);
  if (r.status === "conflict") toast("重做被擋住了：之後有人改過同一顆音，或同一類記號");
  scheduleRender();
}
export function undoAgentBatch() {
  const entries = project.cells.historyEntries.value.filter((e) => e.side === "undo" && e.author === AGENT);
  if (!entries.length) return toast("Agent 沒有可以撤回的步驟");
  const label = entries[0].label;
  let undone = 0;
  let blocked = false;
  for (const e of entries) {
    if (e.label !== label) break;
    const r = project.undo({ author: AGENT });
    if (r.status !== "applied") {
      blocked = true;
      break;
    }
    undone++;
  }
  toast(
    blocked
      ? `撤回了 Agent「${label}」的 ${undone} 步；剩下的被擋住了，因為你之後改過同一顆音或同一類記號。`
      : `撤回了 Agent 的「${label}」（${undone} 步）`,
  );
  state.selection = null;
  syncMine(null, []);
  scheduleRender();
}

export function renderHistory() {
  const entries = project.cells.historyEntries.value;
  // Consecutive steps with the same author, label and side read as one line.
  const groups: { label: string; author?: string; side: string; count: number }[] = [];
  for (const e of entries) {
    const g = groups[groups.length - 1];
    if (g && g.label === e.label && g.author === e.author && g.side === e.side) g.count++;
    else groups.push({ label: e.label, author: e.author, side: e.side, count: 1 });
  }
  $("#history").innerHTML = groups.length
    ? groups
        .slice(0, 14)
        .map(
          (g) =>
            `<li class="${g.side}"><span class="dot ${g.author === AGENT ? "agent" : "you"}"></span><span>${g.label}${g.count > 1 ? ` <em>× ${g.count}</em>` : ""}</span><span class="side">${g.side === "redo" ? "已撤回" : ""}</span></li>`,
        )
        .join("")
    : `<li class="empty">還沒有改動</li>`;
  ($("#undoYou") as HTMLButtonElement).disabled = !entries.some((e) => e.side === "undo" && e.author !== AGENT);
  ($("#undoAgent") as HTMLButtonElement).disabled = agent.busy || !entries.some((e) => e.side === "undo" && e.author === AGENT);
}
