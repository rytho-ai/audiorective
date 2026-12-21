/**
 * Undo and redo for the person, the "undo agent batch" action, and the history list.
 *
 * Reads: the Project's history entries.
 */

import { $, esc } from "../app/dom";
import { historyLabel, t } from "../i18n";
import { project, syncMine } from "../app/model";
import { endTriplet, state } from "../app/state";
import { AGENT, YOU } from "../authors";
import { scheduleRender } from "./render-loop";
import { toast } from "./toast";

// ---------------------------------------------------------------- undo
export function undoMine() {
  endTriplet();
  const r = project.undo({ author: YOU });
  if (r.status === "conflict") toast(t("history.undoBlocked"));
  else if (r.status === "rejected") toast(t("history.nothingToUndo"));
  state.selection = null;
  syncMine(null, []);
  scheduleRender();
}
export function redoMine() {
  const r = project.redo({ author: YOU });
  if (r.status === "conflict") toast(t("history.redoBlocked"));
  scheduleRender();
}
export function undoAgentBatch() {
  const entries = project.cells.historyEntries.value.filter((e) => e.side === "undo" && e.author === AGENT);
  if (!entries.length) return toast(t("history.agentNothingToUndo"));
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
  toast(blocked ? t("history.agentUndonePartly", { label, n: undone }) : t("history.agentUndone", { label, n: undone }));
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
            `<li class="${g.side}"><span class="dot ${g.author === AGENT ? "agent" : "you"}"></span><span>${esc(g.author === AGENT ? g.label : historyLabel(g.label))}${g.count > 1 ? ` <em>× ${g.count}</em>` : ""}</span><span class="side">${g.side === "redo" ? t("history.undone") : ""}</span></li>`,
        )
        .join("")
    : `<li class="empty">${t("history.empty")}</li>`;
  ($("#undoYou") as HTMLButtonElement).disabled = !entries.some((e) => e.side === "undo" && e.author !== AGENT);
  // The agent's undo is there only while an agent is allowed to connect and has something to undo.
  $("#undoAgent").hidden = !(state.external.on && entries.some((e) => e.side === "undo" && e.author === AGENT));
}
