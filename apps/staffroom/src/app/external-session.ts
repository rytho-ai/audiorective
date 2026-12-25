/**
 * The agent (Claude Code, Codex over MCP) and its link to the UI: the tools the page serves, the connection to the relay, the saved
 * settings, and what a finished call does to the screen (flash the notes it wrote, log it, redraw).
 *
 * Reads: the Project, `state.mode`, `state.external`. Its proposals go to the store in app/agent-session.ts.
 */

import type { AgentBridge, AgentTool } from "../agent-bridge";
import { watchLocalAccess } from "../../../agent-connect";
import { describeCall, loadSettings, relayUrl, saveSettings, validPort } from "../external-agent";
import { revealSince, snapshotScore } from "../ui/agent-reveal";
import { refreshChat, refreshPanel, scheduleRender } from "../ui/render-loop";
import { toast } from "../ui/toast";
import { proposals } from "./agent-session";
import { parts, project } from "./model";
import { state } from "./state";
import { t } from "../i18n";
import { instrumentName } from "../names";

/** Measures the last `propose_measures` call sent, by part, so its log line can say where. */
let sent: { clipId: string; measures: number[] }[] = [];

const partName = (clipId: string) => {
  const part = parts().find((p) => p.clipId === clipId);
  return part ? instrumentName(part.instrument) : t("agent.partGone");
};

/** `export_midi`: the browser saves the file, as it does for MusicXML. */
function saveFile(bytes: Uint8Array<ArrayBuffer>, name: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: "audio/midi" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(t("agent.exported", { name }));
}

/** The agent bridge (its tools, the MCP client and the TOON encoder behind them) is fetched the first time the person connects an agent. */
const loadBridge = () => import("../agent-bridge");

const makeTools = (agentTools: Awaited<ReturnType<typeof loadBridge>>["agentTools"]) =>
  agentTools({
    project,
    /** Read on every call: the panel's switch applies at once. */
    mode: () => state.mode,
    proposals: {
      propose(clipId, measureIndex, notes, reason, scope) {
        proposals.add(clipId, measureIndex, notes, { by: "external", reason, label: t("agent.proposal"), ...(scope ? { scope } : {}) });
        const entry = sent.find((s) => s.clipId === clipId);
        if (entry) entry.measures.push(measureIndex + 1);
        else sent.push({ clipId, measures: [measureIndex + 1] });
      },
      status: () => ({ pending: proposals.pendingBy("external"), answered: proposals.takeAnswered("external") }),
    },
    save: saveFile,
  }).map((tool) => ({
    ...tool,
    // What a call changed is shown along the staff, so the score is remembered as it was before the call.
    async call(args: unknown) {
      const before = snapshotScore();
      const result = await tool.call(args);
      revealSince(before);
      return result;
    },
  }));

let tools: readonly AgentTool[] | undefined;
let bridge: AgentBridge | undefined;
/** Counts connect and disconnect calls, so a bridge that finishes loading after the person switched it off is dropped. */
let attempt = 0;

function setStatus(status: typeof state.external.status) {
  state.external.status = status;
  refreshPanel();
  refreshChat();
}

async function connect() {
  bridge?.close();
  bridge = undefined;
  const mine = ++attempt;
  setStatus({ state: "connecting", reason: null });
  let loaded: Awaited<ReturnType<typeof loadBridge>>;
  try {
    loaded = await loadBridge();
  } catch {
    if (mine === attempt) setStatus({ state: "failed", reason: "unreachable" });
    return;
  }
  if (mine !== attempt) return;
  tools ??= makeTools(loaded.agentTools);
  bridge = loaded.installAgentBridge({
    tools,
    project,
    url: relayUrl(state.external.port),
    // The person has just pasted the command and is watching: look again soon, not after a long back-off.
    maxReconnectMs: 1500,
    onStatus: setStatus,
    onCall: (call) => {
      const batch = sent;
      sent = [];
      state.external.log.add(describeCall(call, partName, batch));
      scheduleRender();
      refreshPanel();
      refreshChat();
    },
  });
}

function disconnect() {
  attempt++;
  if (bridge) bridge.close();
  else setStatus({ state: "off", reason: null }); // still loading: nothing connected yet, so nothing will report "off"
  bridge = undefined;
}

const persist = () => saveSettings({ on: state.external.on, port: state.external.port });

/**
 * Restore the saved settings and, when the person left the connection on, connect once `revealed` settles (the page is shown first).
 * Call once, after the panel is bound.
 */
export function startExternalSession(revealed: Promise<void>) {
  const saved = loadSettings();
  state.external.on = saved.on;
  state.external.port = saved.port;
  watchLocalAccess((access) => {
    const allowed = state.external.access && !access;
    state.external.access = access;
    // The person just allowed it: connect now instead of at the next retry.
    if (allowed && state.external.on && state.external.status.state !== "connected") void connect();
    refreshPanel();
  });
  if (saved.on) void revealed.then(() => state.external.on && void connect());
  refreshPanel();
  refreshChat();
}

/** The switch. Turning it off disconnects at once; the relay then answers "no page connected". */
export function setExternalOn(on: boolean) {
  state.external.on = on;
  if (on) void connect();
  else disconnect();
  persist();
  refreshPanel();
}

/** Change the relay port. Returns false (and changes nothing) when it is not a usable port. */
export function setExternalPort(port: number): boolean {
  if (!validPort(port)) return false;
  state.external.port = port;
  persist();
  if (state.external.on) void connect();
  refreshPanel();
  return true;
}

/** Try again now: after "failed", or to take the relay back from another page. */
export function reconnectExternal() {
  if (state.external.on) void connect();
}
