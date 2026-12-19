/**
 * The agent panel: mode buttons, suggestion chips, chat, the proposal card and the scripted tasks it starts.
 *
 * Reads: the agent, `state.mode`, `state.messages`.
 */

import { type AgentMode, TASKS, matchTask } from "../agent";
import { agent, proposals } from "../app/agent-session";
import { chooseSource, reconnectExternal, setExternalOn, setExternalPort } from "../app/external-session";
import { $ } from "../app/dom";
import { map, partClip, parts, project, scriptsFit } from "../app/model";
import { state } from "../app/state";
import { AGENT } from "../binding";
import { DEFAULT_PORT, connectCommands, statusText, validPort } from "../external-agent";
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
  const external = state.agentSource === "external";
  document.querySelectorAll<HTMLButtonElement>("#modeSeg button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.mode === state.mode));
    // The scripted agent cannot change how it works in the middle of a task or a proposal; an external agent reads the mode on every call.
    b.disabled = external ? false : agent.busy || proposals.open;
  });
  $("#modeHint").textContent = !state.mode
    ? "兩種都試試看。"
    : state.mode === "live"
      ? external
        ? "外部 Agent 的改動直接落到譜上，每一步都能撤回。"
        : "Agent 邊寫邊落到譜上。不滿意就撤回它那一批。"
      : external
        ? "外部 Agent 只能提議：紫色草稿由你接受或拒絕，它動不到譜。"
        : "Agent 先畫紫色草稿，你聽過再接受或拒絕，草稿不會動到譜。";
  renderChips();
  renderSource();
  ($("#chatInput") as HTMLInputElement).disabled = agent.busy;
  const status = statusText(state.external.status, state.external.port);
  $("#agentSt").textContent = external
    ? state.external.on
      ? status.label
      : "未連線"
    : agent.busy
      ? "正在寫"
      : proposals.open
        ? "等你看提議"
        : "閒置";
  $("#agentChip").classList.toggle("busy", !external && agent.busy);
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

/** The source switch and, for the external agent, its switch, port, status and how to connect. */
function renderSource() {
  const external = state.agentSource === "external";
  document
    .querySelectorAll<HTMLButtonElement>("#srcSeg button")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.src === state.agentSource)));
  $("#extBox").hidden = !external;
  document.querySelector(".agentcard")!.classList.toggle("ext", external);
  $(".chips").hidden = external;
  $("#chatForm").hidden = external;
  const ext = state.external;
  $("#extToggle").setAttribute("aria-pressed", String(ext.on));
  const port = $("#extPort") as HTMLInputElement;
  if (document.activeElement !== port) port.value = String(ext.port);
  const status = statusText(ext.on ? ext.status : { state: "off", reason: null }, ext.port);
  const st = $("#extStatus");
  st.dataset.state = ext.on ? ext.status.state : "off";
  $("#extStatusLabel").textContent = status.label;
  $("#extStatusDetail").textContent = ext.on ? status.detail : "打開上面的開關，頁面才會去連 relay。";
  $("#extReconnect").hidden = !(ext.on && ext.status.state === "failed");
  const connected = ext.on && ext.status.state === "connected";
  $("#extHowBtn").hidden = !connected;
  $("#extHowBtn").setAttribute("aria-pressed", String(ext.showHow));
  $("#extHow").hidden = connected && !ext.showHow;
  const cmd = connectCommands(ext.port);
  $("#cmdNpm").textContent = cmd.npm;
  $("#cmdLocal").textContent = cmd.local;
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
  if (state.agentSource === "external") return renderActivity();
  $("#chat").innerHTML = state.messages.map((m) => `<div class="msg ${m.who}"><span class="dot ${m.who}"></span><p>${m.text}</p></div>`).join("");
  const chat = $("#chat");
  chat.scrollTop = chat.scrollHeight;
}

const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const clock = (at: number) => new Date(at).toLocaleTimeString("zh-TW", { hour12: false });

/** The external agent's calls, oldest first, in place of the chat. */
function renderActivity() {
  const entries = state.external.log.entries;
  const chat = $("#chat");
  chat.innerHTML = entries.length
    ? entries
        .map(
          (e) =>
            `<div class="act ${e.ok ? "ok" : "err"}"><div class="acthead"><span class="dot agent"></span><b>${esc(e.title)}</b><span class="acttime">${clock(e.at)}</span></div>` +
            `<code class="actsum">${esc(e.summary)}</code>` +
            `<div class="actout" title="${esc(e.outcome)}">${esc(e.outcome)}${e.where ? ` · ${esc(e.where)}` : ""}</div></div>`,
        )
        .join("")
    : `<p class="actempty">外部 Agent 呼叫的每個工具會記在這裡。</p>`;
  chat.scrollTop = chat.scrollHeight;
}

/** Choose how the agent works (live or proposal); the person says so in the chat. */
export function chooseMode(next: AgentMode) {
  state.mode = next;
  // The scripted agent answers in the chat; an external agent just reads the mode on its next call.
  if (state.agentSource === "scripted") state.messages.push({ who: "you", text: state.mode === "live" ? "直接寫入吧。" : "先給我提議。" });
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

  bindExternalPanel();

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

/** The source switch, the external agent's switch, port and copy buttons. */
function bindExternalPanel() {
  document
    .querySelectorAll<HTMLButtonElement>("#srcSeg button")
    .forEach((b) => b.addEventListener("click", () => chooseSource(b.dataset.src as "scripted" | "external")));
  $("#extToggle").addEventListener("click", () => setExternalOn(!state.external.on));
  $("#extReconnect").addEventListener("click", reconnectExternal);
  $("#extHowBtn").addEventListener("click", () => {
    state.external.showHow = !state.external.showHow;
    refreshPanel();
  });
  const port = $("#extPort") as HTMLInputElement;
  const applyPort = () => {
    const n = Number(port.value.trim());
    const ok = validPort(n) && setExternalPort(n);
    port.setAttribute("aria-invalid", String(!ok));
    $("#extPortHint").textContent = ok ? "" : `port 要是 1024 到 65535 的整數（預設 ${DEFAULT_PORT}）`;
    if (ok) port.value = String(n);
  };
  port.addEventListener("change", applyPort);
  port.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") applyPort();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach((b) =>
    b.addEventListener("click", async () => {
      const text = $(b.dataset.copy!).textContent ?? "";
      try {
        await navigator.clipboard.writeText(text);
        b.textContent = "已複製";
      } catch {
        b.textContent = "請手動選取";
      }
      setTimeout(() => (b.textContent = "複製"), 1600);
    }),
  );
}
