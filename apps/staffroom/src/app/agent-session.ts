/**
 * The scripted agent and its link to the UI: what it says, which notes it just wrote, and the chat note when its scripts start or stop fitting the piece.
 *
 * Reads: the Project, `state.mode`, `state.messages`.
 */

import { ScriptedAgent } from "../agent";
import { ProposalStore } from "../proposals";
import { measureSpan } from "@audiorective/score";
import { refreshChat, refreshPanel, scheduleRender } from "../ui/render-loop";
import { map, measures, parts, project, scriptsFit } from "./model";
import { state } from "./state";

/** Something about the agents' work changed: flash the notes just written and redraw. */
function changed(info?: { clipId: string; noteIds: readonly string[] }) {
  const now = performance.now();
  info?.noteIds.forEach((id) => state.recentAgent.set(id, now));
  if (info?.noteIds.length) setTimeout(scheduleRender, 2600);
  scheduleRender();
  refreshPanel();
}

/** The open proposals of both agents (the scripted one and the external one). */
export const proposals = new ProposalStore({ project, span: (m) => measureSpan(map(), m), changed });

export const agent = new ScriptedAgent({
  project,
  parts,
  measures,
  span: (m) => measureSpan(map(), m),
  mode: () => state.mode ?? "propose",
  say: (text) => {
    state.messages.push({ who: "agent", text, actions: proposals.open });
    refreshChat();
  },
  changed,
  proposals,
});

/** Tell the person in the chat when the agent's scripts stopped or started fitting the piece. */
export function noteFitChange(fitBefore: boolean) {
  if (fitBefore === scriptsFit()) return;
  state.messages.push({
    who: "agent",
    text: scriptsFit()
      ? "又是 4/4 了，我的劇本回來了。"
      : "拍號不是 4/4 了，我的劇本是照 4/4 寫的，先收起來。你可以自己寫，或請我用 score.setTimeSignature 改拍號。",
  });
  refreshChat();
}
