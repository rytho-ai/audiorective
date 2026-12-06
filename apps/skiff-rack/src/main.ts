import "./styles/design.css";
import "./styles/skins.css";
import "./styles/app.css";
import { PatchStore } from "./patch/patch";
import { RackEngine } from "./engine/rack-engine";
import { RackView } from "./ui/rack";
import { OutputCapture, WavRecording } from "./engine/capture";
import { mountToolbar } from "./ui/toolbar";
import { attachComputerKeys } from "./ui/keys";
import { Player } from "./play/player";
import { mountKeyboardStrip } from "./ui/keyboard-strip";
import { PatchFiles } from "./patch/files";
import { FACTORY } from "./patch/factory";
import { mountMcp } from "./mcp/bridge";

const ago = (t: number) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60
    ? `${s} s ago`
    : s < 3600
      ? `${Math.round(s / 60)} min ago`
      : s < 86400
        ? `${Math.round(s / 3600)} h ago`
        : `${Math.round(s / 86400)} d ago`;
};

async function main() {
  const root = document.getElementById("root")!;
  root.innerHTML = `<div class="ui app"><div id="bar"></div><div id="area"></div><div id="strip"></div></div>`;
  // the first start shows the first factory patch; every later start shows the patch of the last session (autosave)
  const store = new PatchStore(FACTORY[0]!.make());
  let view!: RackView;
  const files = new PatchFiles(store, (t, ms) => view?.say(t, ms));
  const restored = files.restoreAutosave(); // before the engine exists, so the graph is built once, from the right patch
  const engine = await RackEngine.create(store);
  let detach = () => {};
  view = new RackView(document.getElementById("area")!, store, engine);
  const player = new Player(engine, store);
  view.setPlayer(player);
  await player.open(null); // computer and on-screen keys need no permission; the MIDI light asks for Web MIDI (or reconnects if it was granted before)
  const strip = mountKeyboardStrip(document.getElementById("strip")!, player, engine);
  const recording = new WavRecording(engine);
  mountToolbar(document.getElementById("bar")!, store, engine, view, undefined, () => detach(), { player, strip }, files, recording);
  void autoConnectMidi(player);
  if (restored)
    view.say(
      `Restored your last session: "${restored.name}", autosaved ${ago(restored.savedAt)}${restored.edited ? ", with changes you had not saved" : ""}. Open the patch menu for New or Factory patches.`,
      10000,
    );
  // the first click anywhere starts the sound (browsers keep an AudioContext suspended until a gesture)
  detach = engine.core.autoStart(document);
  // a new sample rate is a new AudioContext: everything that held the old one lets go and takes the new one
  engine.onReopen(async () => {
    detach();
    detach = engine.core.autoStart(document);
    await player.open(null);
    void autoConnectMidi(player);
    view.rebuild();
    strip.relink();
  });
  attachComputerKeys(player);
  store.subscribe((cmd) => (cmd.type === "addModule" || cmd.type === "removeModule" || cmd.type === "loadPatch") && strip.relink());
  // agents: `?mcp=7792` connects the page to an @audiorective/mcp relay on that port (see MCP.md)
  const mcpPort = new URLSearchParams(location.search).get("mcp");
  const mcp = mcpPort && /^\d{2,5}$/.test(mcpPort) ? mountMcp({ store, engine, files }, mcpPort) : null;
  (window as unknown as { rack: unknown }).rack = {
    mcp,
    store,
    engine,
    view,
    player,
    files,
    recording,
    capture: new OutputCapture(engine),
  };
}
/** Web MIDI that the browser already granted needs no click: connect at once; otherwise the MIDI light waits for one */
async function autoConnectMidi(player: Player) {
  try {
    const st = await navigator.permissions.query({ name: "midi" as PermissionName });
    if (st.state === "granted") await player.open();
  } catch {
    /* the Permissions API may not know "midi" */
  }
}
main().catch((e) => {
  console.error(e);
  document.body.textContent = `RACK failed to start: ${e instanceof Error ? e.message : String(e)}`;
});
