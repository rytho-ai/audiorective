/**
 * The agent panel: the mode switch, the connection to the agent (switch, port, status, how to connect), the activity log
 * of what the agent called, and the proposal card.
 *
 * Reads: `state.mode`, `state.external`, the open proposals.
 */

import type { AgentMode } from "../agent-bridge";
import { proposals } from "../app/agent-session";
import { reconnectExternal, setExternalOn, setExternalPort } from "../app/external-session";
import { $ } from "../app/dom";
import { state } from "../app/state";
import { DEFAULT_PORT, connectCommands, statusText, validPort } from "../external-agent";
import { renderHistory } from "./history";
import { renderMixer } from "./parts";
import { refreshChat, refreshPanel, scheduleRender } from "./render-loop";

export function renderPanel() {
  document
    .querySelectorAll<HTMLButtonElement>("#modeSeg button")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === state.mode)));
  $("#modeHint").textContent =
    state.mode === "live" ? "Agent 的改動直接落到譜上，每一步都能撤回。" : "Agent 只能提議：紫色草稿由你接受或拒絕，它動不到譜。";
  renderConnection();
  const prop = $("#propCard");
  prop.classList.toggle("on", proposals.open);
  if (proposals.open) {
    const sum = proposals.summary();
    $("#propText").textContent = `${sum.measures} 個小節`;
    $("#propReason").textContent = sum.reasons.join(" ");
  }
  renderHistory();
  renderMixer();
}

/** The switch, the port, the status in plain words and, until an agent is connected, how to connect one. */
function renderConnection() {
  const ext = state.external;
  const status = statusText(ext.on ? ext.status : { state: "off", reason: null }, ext.port);
  $("#agentSt").textContent = status.label;
  $("#extToggle").setAttribute("aria-pressed", String(ext.on));
  const port = $("#extPort") as HTMLInputElement;
  if (document.activeElement !== port) port.value = String(ext.port);
  const st = $("#extStatus");
  st.dataset.state = ext.on ? ext.status.state : "off";
  $("#extStatusLabel").textContent = status.label;
  $("#extStatusDetail").textContent = ext.on ? status.detail : "還沒有 Agent 連上。照下面三步做，再打開上面的開關，頁面才會去連 relay。";
  $("#extReconnect").hidden = !(ext.on && ext.status.state === "failed");
  const connected = ext.on && ext.status.state === "connected";
  $("#extHowBtn").hidden = !connected;
  $("#extHowBtn").setAttribute("aria-pressed", String(ext.showHow));
  $("#extHow").hidden = connected && !ext.showHow;
  const cmd = connectCommands(ext.port);
  $("#cmdBuild").textContent = cmd.build;
  $("#cmdRegister").textContent = cmd.register;
}

const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const clock = (at: number) => new Date(at).toLocaleTimeString("zh-TW", { hour12: false });

/** The agent's calls, oldest first. */
export function renderChat() {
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
    : `<p class="actempty">Agent 呼叫的每個工具會記在這裡。</p>`;
  chat.scrollTop = chat.scrollHeight;
}

/** Choose how the agent works: it proposes first, or writes live. The agent reads the mode on its next call. */
export function chooseMode(next: AgentMode) {
  state.mode = next;
  refreshChat();
  refreshPanel();
}

/** The "hold to see the original" button, the connection switch, the port and the copy buttons. */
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
