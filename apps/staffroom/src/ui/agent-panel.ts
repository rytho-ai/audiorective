/**
 * The agent panel: mode buttons, suggestion chips, chat, the proposal card and the scripted tasks it starts.
 *
 * Reads: the agent, `state.mode`, `state.messages`.
 */

import { type AgentMode, TASKS, matchTask } from "../agent";
import { agent, proposals } from "../app/agent-session";
import { $ } from "../app/dom";
import { map, partClip, parts, project, scriptsFit } from "../app/model";
import { state } from "../app/state";
import { AGENT } from "../binding";
import { INSTRUMENTS, isTab } from "../score/instruments";
import { measureSpan } from "../score/meter";
import { renderHistory } from "./history";
import { renderMixer } from "./parts";
import { refreshChat, refreshPanel, scheduleRender } from "./render-loop";

/**
 * The scripted agent marks bar 1 of the first guitar part through the registered operation, the same call
 * an MCP agent makes with run_operation.
 */
function agentTechniques(): string {
  if (state.mode !== "live") return "技巧記號我目前只會直接寫入；先切到「直接寫入」再叫我。";
  const part = parts().findIndex((p) => INSTRUMENTS[p.instrument].staves.some(isTab));
  if (part < 0) return "譜上沒有吉他或貝斯。";
  const clip = partClip(part).clip;
  const bar = clip.midi.notes.value.filter((n) => n.start < measureSpan(map(), 0)[1]).sort((a, b) => a.start - b.start);
  if (bar.length < 2) return "第 1 小節的音太少，先寫幾個音再叫我。";
  const mutes = bar.slice(0, Math.min(4, bar.length - 1)).map((n) => n.id);
  const bend = bar[bar.length - 1].id;
  project.operations.call("score.setMark", { mark: "guitar.pm", noteIds: mutes }, { author: AGENT });
  project.operations.call("score.setMark", { mark: "guitar.bend", noteIds: [bend], data: { semitones: 1 } }, { author: AGENT });
  project.operations.call("score.setMark", { mark: "guitar.vibrato", noteIds: [bend] }, { author: AGENT });
  const now = performance.now();
  [...mutes, bend].forEach((id) => state.recentAgent.set(id, now));
  setTimeout(scheduleRender, 2600);
  scheduleRender();
  refreshPanel();
  return `第 1 小節前 ${mutes.length} 個音加了悶音，最後一個音加了半音推弦和顫音。我是透過 app 註冊的 score.setMark 操作寫的（MCP agent 用 run_operation 呼叫同一個），所以它和音符一樣算「Agent 的一步」，可以單獨撤回。`;
}

export function renderPanel() {
  document.querySelectorAll<HTMLButtonElement>("#modeSeg button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.mode === state.mode));
    b.disabled = agent.busy || proposals.open;
  });
  $("#modeHint").textContent = !state.mode
    ? "兩種都試試看。"
    : state.mode === "live"
      ? "Agent 邊寫邊落到譜上。不滿意就撤回它那一批。"
      : "Agent 先畫紫色草稿，你聽過再接受或拒絕，草稿不會動到譜。";
  renderChips();
  ($("#chatInput") as HTMLInputElement).disabled = agent.busy;
  $("#agentSt").textContent = agent.busy ? "正在寫" : proposals.open ? "等你看提議" : "閒置";
  $("#agentChip").classList.toggle("busy", agent.busy);
  const prop = $("#propCard");
  prop.classList.toggle("on", proposals.open && !agent.busy);
  if (proposals.open) {
    const sum = proposals.summary();
    $("#propText").textContent = `${sum.who.map((w) => (w.by === "scripted" ? `「${w.label}」` : "外部 Agent")).join("、")} · ${sum.measures} 個小節`;
    $("#propReason").textContent = sum.reasons.join(" ");
  }
  renderHistory();
  renderMixer();
}

/** The agent's suggestion buttons: the ones that fit this piece's instruments, and none when the piece is not in 4/4. */
export function renderChips() {
  const fit = scriptsFit();
  document.querySelectorAll<HTMLButtonElement>(".chips button").forEach((b) => {
    if (b.dataset.ask) b.hidden = !fit || !parts().some((p) => INSTRUMENTS[p.instrument].staves.some(isTab));
    else {
      const task = TASKS.find((t) => t.id === b.dataset.task);
      b.hidden = !fit || !task || !parts().some((p) => p.instrument === task.instrument);
    }
    b.disabled = !state.mode || agent.busy || proposals.open;
  });
}

export function renderChat() {
  $("#chat").innerHTML = state.messages.map((m) => `<div class="msg ${m.who}"><span class="dot ${m.who}"></span><p>${m.text}</p></div>`).join("");
  const chat = $("#chat");
  chat.scrollTop = chat.scrollHeight;
}

/** Choose how the agent works (live or proposal); the person says so in the chat. */
export function chooseMode(next: AgentMode) {
  state.mode = next;
  state.messages.push({ who: "you", text: state.mode === "live" ? "直接寫入吧。" : "先給我提議。" });
  refreshChat();
  refreshPanel();
}

export function runTask(id: string) {
  const task = TASKS.find((t) => t.id === id);
  if (!task || !state.mode || !scriptsFit()) return;
  state.messages.push({ who: "you", text: task.label === "長笛第 5–6 小節裝飾" ? "幫長笛第 5–6 小節加一點裝飾。" : `幫我寫${task.label}。` });
  refreshChat();
  void agent.run(task).then(renderPanel);
  refreshPanel();
}

/** The chat form and the "hold to see the original" button. */
export function bindAgentPanel() {
  // Hold to hear and see the original instead of the proposal.
  const peek = $("#peekBtn");
  const setPeek = (on: boolean) => {
    if (state.showOriginal === on) return;
    state.showOriginal = on;
    scheduleRender();
  };
  peek.addEventListener("pointerdown", () => setPeek(true));
  ["pointerup", "pointerleave", "pointercancel"].forEach((e) => peek.addEventListener(e, () => setPeek(false)));

  $("#chatForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const field = $("#chatInput") as HTMLInputElement;
    const text = field.value.trim();
    if (!text) return;
    field.value = "";
    state.messages.push({ who: "you", text });
    if (!state.mode) state.messages.push({ who: "agent", text: "先在上面選我要「直接寫入」還是「先提議」。" });
    else if (!scriptsFit()) state.messages.push({ who: "agent", text: "這首不是 4/4，我的劇本是照 4/4 寫的，先不動。你可以改回 4/4，或自己寫。" });
    else {
      if (/推弦|滑音|搥|勾弦|悶音|顫音|技巧|bend|slide|vibrato|palm/i.test(text)) {
        state.messages.push({ who: "agent", text: agentTechniques() });
        refreshChat();
        return;
      }
      const task = matchTask(text);
      if (task && !agent.busy && !proposals.open) {
        refreshChat();
        void agent.run(task).then(renderPanel);
        refreshPanel();
        return;
      }
      state.messages.push({
        who: "agent",
        text: proposals.open
          ? "先處理上一個提議，再給我新的事。"
          : "我是寫好劇本的模擬 agent，現在會：寫大提琴低音線、小提琴對位、鋼琴和弦，或潤飾長笛第 5–6 小節。",
      });
    }
    refreshChat();
  });
}
