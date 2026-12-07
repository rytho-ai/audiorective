import { duckerEffect } from "./views/devices/ducker";
import { Workspace } from "@audiorective/daw/runtime";
import { Project } from "@audiorective/daw/project";
import { mountIo } from "./io";
import { migrateLegacyAutosave } from "./io/storage";
import { mountStart } from "./start/start";
import { createApp, type App } from "./app";
import { mountShell } from "./shell";
import { webclapOptions } from "./views/devices/webclap";
import { studioModules } from "./patch/modules";
import { mountLoopSync } from "./views/arrange/loop-region";
import * as daw from "@audiorective/daw";
import { effect } from "@audiorective/core";
import { installSettingsEffects } from "./settings";
import { installTheme } from "./theme";
import { t } from "./i18n";
import { restoreOutputDevice } from "./audio-output";
import { midiService } from "./midi/service";
import { installMcpBridge } from "./views/mcp/bridge";
import { getLiveKeyboard } from "./views/session/keyboard";

declare global {
  interface Window {
    /** Exposed for tests and the console. */
    app: App;
    /** Dev/test handle: the @audiorective/daw root module (saveWorkspace, openDawProject, ...). */
    dawApi: typeof daw;
  }
}

async function boot() {
  const t0 = performance.now();
  installSettingsEffects(); // lang attribute and motion mode from the saved settings, before anything is drawn
  installTheme(); // data-theme from the saved choice (index.html already set it before the first paint)
  const ctx = new AudioContext({ latencyHint: "interactive" });
  await restoreOutputDevice(ctx);
  // the shell boots on an empty placeholder song; the start screen (or a ?project= flag) decides what really opens
  const ws = await Workspace.create(ctx, new Project({ title: t("app.untitled"), bpm: 120, signature: [4, 4] }), {
    destination: ctx.destination,
    ownsProject: true, // opening a project then disposes it
    ...webclapOptions,
    modules: studioModules,
    effects: [duckerEffect],
  });
  const app = createApp(ctx, ws);
  mountLoopSync(app);
  installMcpBridge(app); // serves the song to an external agent while 設定 > 外部 agent is on

  window.app = app;
  window.dawApi = daw;
  mountShell(document.getElementById("root")!, app);
  const { io } = mountIo(app);
  // once MIDI is allowed the hardware plays the target track at once, with no panel open
  const midi = midiService(app);
  effect(() => {
    if (midi.status.value === "granted") void getLiveKeyboard(app);
  });

  // the single autosave of earlier versions becomes the first project in the list
  await migrateLegacyAutosave();
  const start = mountStart(app, io);
  const flag = new URLSearchParams(location.search).get("project");
  if (flag) {
    // ?project=demo | new | basic | last | <id>: skip the clicks (tests, bookmarks); the flag is used up so a reload shows the start screen
    history.replaceState(null, "", location.pathname);
    await start.show("launch");
    if (!(await start.openFromFlag(flag))) console.warn(`?project=${flag} could not be opened`);
  } else {
    await start.show("launch");
  }
  document.body.dataset.booted = "1"; // tests wait on this: the start screen or the flagged project is ready

  // browsers keep the context suspended until a gesture
  const resume = () => void ctx.resume();
  window.addEventListener("pointerdown", resume, { once: true });
  window.addEventListener("keydown", resume, { once: true });
  console.info(`studio ready in ${Math.round(performance.now() - t0)} ms`);
}

boot().catch((err) => {
  console.error(err);
  document.body.textContent = t("app.bootFailed", { message: err instanceof Error ? err.message : String(err) });
});
