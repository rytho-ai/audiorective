/**
 * The agent's side of the side panel: in Settings the connection (the switch, port, status, mode, how to connect); in the Agent tab its
 * status, the mode, the proposal card and the activity log of what it called. Its chip in the top bar shows only while it is allowed to
 * connect, and opens the Agent tab.
 *
 * Reads: `state.mode`, `state.external`, the open proposals.
 */

import type { AgentMode } from "../agent-bridge";
import { proposals } from "../app/agent-session";
import { reconnectExternal, setExternalOn, setExternalPort } from "../app/external-session";
import { $, esc } from "../app/dom";
import { state } from "../app/state";
import { locale, t } from "../i18n";
import { connectCommands, startCommands } from "../../../agent-connect";
import { DEFAULT_PORT, statusText, validPort } from "../external-agent";
import { syncDock } from "./dock";
import { renderHistory } from "./history";
import { renderMixer } from "./parts";
import { refreshChat, refreshPanel, scheduleRender } from "./render-loop";

export function renderPanel() {
  document.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === state.mode)));
  document.querySelectorAll(".modehint").forEach((el) => (el.textContent = state.mode === "live" ? t("agent.hint.live") : t("agent.hint.propose")));
  renderConnection();
  syncDock();
  const prop = $("#propCard");
  prop.classList.toggle("on", proposals.open);
  if (proposals.open) {
    const sum = proposals.summary();
    $("#propText").textContent = t("agent.proposalMeasures", { n: sum.measures });
    $("#propReason").textContent = sum.reasons.join(" ");
  }
  renderHistory();
  renderMixer();
}

/** What the agent being allowed (or not) shows: the two chips of the top bar, the page's `data-agent`, and the Agent tab (ui/dock.ts). */
function renderAgentOn(on: boolean) {
  $("#youChip").hidden = !on;
  $("#agentChip").hidden = !on;
  document.body.dataset.agent = on ? "on" : "off";
}

/** The switch, the port, the status in plain words and, a collapsed "How to connect" that opens the commands in place. */
function renderConnection() {
  const ext = state.external;
  renderAgentOn(ext.on);
  const status = statusText(ext.on ? ext.status : { state: "off", reason: null }, ext.port, ext.access, ext.log.entries.at(-1)?.title);
  $("#agentSt").textContent = status.label;
  $("#extToggle").setAttribute("aria-pressed", String(ext.on));
  const port = $("#extPort") as HTMLInputElement;
  if (document.activeElement !== port) port.value = String(ext.port);
  const st = $("#extStatus");
  st.dataset.state = status.state;
  $("#extStatusLabel").textContent = status.label;
  $("#extStatusDetail").textContent = ext.on ? status.detail : t("agent.noneConnected");
  // While it only waits for the agent, the page tries again by itself.
  const canRetry = ext.on && ext.status.state === "failed" && (ext.access !== null || ext.status.reason === "replaced");
  $("#extReconnect").hidden = !canRetry;
  $("#extStatusDetail").hidden = !ext.on; // "not connected" is already the status label
  // Once the agent is here there is nothing left to paste.
  $("#connectBox").hidden = ext.on && ext.status.state === "connected";
  document
    .querySelectorAll<HTMLButtonElement>("[data-agent-pick]")
    .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.agentPick === ext.agent)));
  $("#cmdStart").textContent = startCommands("staffroom", ext.port, t("agent.start.prompt"))[ext.agent];
  $("#extStatus").hidden = !ext.on;
  $("#extHowBtn").setAttribute("aria-expanded", String(ext.showHow));
  $("#extHow").hidden = !ext.showHow;
  const cmd = connectCommands("staffroom", ext.port);
  $("#cmdClaude").textContent = cmd.claude;
  $("#cmdCodex").textContent = cmd.codex;
  $("#extOrigin").textContent = t("settings.agent.origin", { origin: location.origin });
  // The Agent tab: the same status, shorter (the connection itself is set in Settings).
  $("#agentStatus").dataset.state = status.state;
  $("#agentStatusLabel").textContent = status.label;
  $("#agentStatusDetail").textContent = ext.on ? status.detail : "";
  $("#agentStatusDetail").hidden = !ext.on || !status.detail;
  $("#agentReconnect").hidden = !canRetry;
}

const clock = (at: number) => new Date(at).toLocaleTimeString(locale(), { hour12: false });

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
    : `<p class="actempty">${t("agent.logEmpty")}</p>`;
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
  $("#extStop").addEventListener("click", () => setExternalOn(false));
  $("#extReconnect").addEventListener("click", reconnectExternal);
  $("#agentReconnect").addEventListener("click", reconnectExternal);
  $("#extHowBtn").addEventListener("click", () => {
    state.external.showHow = !state.external.showHow;
    refreshPanel();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-agent-pick]").forEach((b) =>
    b.addEventListener("click", () => {
      state.external.agent = b.dataset.agentPick === "codex" ? "codex" : "claude";
      refreshPanel();
    }),
  );
  const start = $("#copyConnect");
  let startLabel: ReturnType<typeof setTimeout> | undefined;
  start.addEventListener("click", async () => {
    // Listen first: the agent may be there before the person looks back at the page.
    if (!state.external.on) setExternalOn(true);
    let copied = true;
    try {
      await navigator.clipboard.writeText($("#cmdStart").textContent ?? "");
    } catch {
      // The line is under Advanced: show it, to be copied by hand.
      copied = false;
      state.external.showHow = true;
      refreshPanel();
    }
    start.textContent = t(copied ? "agent.start.copied" : "agent.copyFailed");
    clearTimeout(startLabel);
    startLabel = setTimeout(() => (start.textContent = t("agent.start.copy")), 4000);
  });
  const port = $("#extPort") as HTMLInputElement;
  const applyPort = () => {
    const n = Number(port.value.trim());
    const ok = validPort(n) && setExternalPort(n);
    port.setAttribute("aria-invalid", String(!ok));
    $("#extPortHint").textContent = ok ? "" : t("agent.portHint", { port: DEFAULT_PORT });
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
        b.textContent = t("agent.copied");
      } catch {
        b.textContent = t("agent.copyFailed");
      }
      setTimeout(() => (b.textContent = t("agent.copy")), 1600);
    }),
  );
}
