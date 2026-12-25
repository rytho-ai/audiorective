/**
 * The open proposals of the agent and what the screen does when the agent's work lands: flash the notes just written and redraw.
 *
 * Reads: the Project.
 */

import { ProposalStore } from "../proposals";
import { measureSpan } from "@audiorective/score";
import { AGENT_GLOW_MS } from "../ui/agent-reveal";
import { refreshPanel, scheduleRender } from "../ui/render-loop";
import { map, project } from "./model";
import { state } from "./state";

/** Something about the agent's work changed: flash the notes just written and redraw. */
function changed(info?: { clipId: string; noteIds: readonly string[] }) {
  const now = performance.now();
  info?.noteIds.forEach((id) => state.recentAgent.set(id, now));
  if (info?.noteIds.length) setTimeout(scheduleRender, AGENT_GLOW_MS + 100);
  scheduleRender();
  refreshPanel();
}

/** The open proposals: measures the agent suggested (`propose_measures`) that the person has not yet accepted or rejected. */
export const proposals = new ProposalStore({ project, span: (m) => measureSpan(map(), m), changed });
