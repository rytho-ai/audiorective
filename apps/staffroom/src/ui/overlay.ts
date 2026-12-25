/**
 * The layer over the score: part labels, the selected rest, the input cursor, the agent's proposal boxes with their accept/reject chips, the agent's pointer and the playhead.
 *
 * Reads: `state.layout`, `state.selection`, `state.input`, the agent's proposal.
 */

import { proposals } from "../app/agent-session";
import { overlay } from "../app/dom";
import { map, others, parts, tabOf } from "../app/model";
import { type RestSel, state } from "../app/state";
import { AGENT } from "../authors";
import { t } from "../i18n";
import { xAt } from "../render";
import { measureAtBeat, measureAtTick } from "@audiorective/score";
import { type Box, chipSpot } from "./chip-spot";

export function staffBox(part: number, staff: number, measure: number) {
  return state.layout?.staves.find((s) => s.part === part && s.staff === staff && s.measure === measure);
}
function partBox(part: number, measure: number) {
  const boxes = state.layout?.staves.filter((s) => s.part === part && s.measure === measure) ?? [];
  if (!boxes.length) return undefined;
  return { x: boxes[0].x, width: boxes[0].width, top: Math.min(...boxes.map((b) => b.top)), bottom: Math.max(...boxes.map((b) => b.bottom)) };
}

export function renderOverlay() {
  if (!state.layout) return;
  const html: string[] = [];
  for (const label of state.layout.labels) {
    html.push(`<div class="plabel" style="top:${label.y}px;width:${state.layout.gutter - 8}px">${label.text}</div>`);
  }
  // rest selection
  if (state.selection?.kind === "rest") {
    const hit = state.layout.hits.find(
      (h) => h.part === state.selection!.part && h.staff === state.selection!.staff && h.rest && h.start === (state.selection as RestSel).start,
    );
    const box = hit && staffBox(hit.part, hit.staff, hit.measure);
    if (hit && box)
      html.push(`<div class="selbox" style="left:${hit.x - 12}px;top:${box.top - 6}px;width:24px;height:${box.bottom - box.top + 12}px"></div>`);
  }
  // input cursor
  if (state.input) {
    const at = xAt(state.layout, state.input.pos);
    const box = staffBox(state.input.part, state.input.staff, measureAtTick(map(), state.input.pos)?.index ?? 0);
    if (at && box && box.tab) {
      const lines = tabOf(state.input.part, state.input.staff)?.length ?? 6;
      const y = box.top + ((box.bottom - box.top) / (lines - 1)) * (state.input.string - 1);
      html.push(`<div class="incursor" style="left:${at.x - 10}px;top:${y - 9}px;height:18px;width:20px"></div>`);
    } else if (at && box)
      html.push(`<div class="incursor" style="left:${at.x - 9}px;top:${box.top - 14}px;height:${box.bottom - box.top + 28}px"></div>`);
  }
  // proposals
  if (proposals.open && !state.showOriginal) {
    // One box and one ✓ ✕ per measure, covering every part the proposal changes there.
    const ps = parts();
    const byMeasure = new Map<number, { x: number; width: number; top: number; bottom: number }>();
    for (const [clipId, ms] of proposals.byClip) {
      const part = ps.findIndex((p) => p.clipId === clipId);
      for (const m of ms.keys()) {
        const b = partBox(part, m);
        if (!b) continue;
        const u = byMeasure.get(m);
        byMeasure.set(m, u ? { ...u, top: Math.min(u.top, b.top), bottom: Math.max(u.bottom, b.bottom) } : { ...b });
      }
    }
    const taken: Box[] = [
      ...state.layout.ink,
      ...state.layout.staves.map((s) => ({ left: s.x, right: s.x + s.width, top: s.top, bottom: s.bottom })),
    ];
    for (const [m, b] of byMeasure) {
      const chip = chipSpot(b.x + 4, b.x + b.width - 4, b.top - 38, taken);
      // The chip sits on the box's upper edge, so the box grows with it over the high notes.
      const top = Math.min(b.top - 22, chip.y + 16);
      html.push(`<div class="propbox" style="left:${b.x + 2}px;top:${top}px;width:${b.width - 4}px;height:${b.bottom + 14 - top}px"></div>`);
      html.push(
        `<div class="propchip" style="left:${chip.x}px;top:${chip.y}px"><button data-accept="${m}" title="${t("proposal.acceptMeasure")}">✓</button><button data-drop="${m}" title="${t("proposal.dropMeasure")}">✕</button></div>`,
      );
    }
  }
  // agent pointer
  const ap = others.value[AGENT]?.pointer;
  if (ap) {
    const part = parts().findIndex((p) => p.trackId === ap.trackId);
    const b = partBox(part, measureAtBeat(map(), ap.beat)?.index ?? 0);
    if (b)
      html.push(
        `<div class="agentcur" style="left:${b.x + 3}px;top:${b.top - 16}px;width:${b.width - 6}px;height:${b.bottom - b.top + 32}px"><span>Agent</span></div>`,
      );
  }
  html.push(`<div class="playhead" id="playhead"></div>`);
  overlay.innerHTML = html.join("");
}
