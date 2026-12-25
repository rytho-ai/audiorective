/**
 * Staffroom's entry: wires the UI modules together and starts the app. It holds no logic of its own.
 *
 * How the UI is organised (one pattern, used everywhere):
 * - The piece (Project, extension cells, score operations, audio context) lives in app/model.ts.
 * - What the UI changes as the person works (selection, input cursor, palette value, agent mode, layout, dialogs) is one
 *   object, `state` in app/state.ts. Modules import it and read or write its fields directly; there is no context object
 *   and there are no module-level mutable variables shared between files.
 * - Every module imports exactly the functions it calls. app/dom, app/state, app/model, app/selection, ui/render-loop and
 *   ui/toast are the base that any module may import; ui/, edit/ and input/ import the base and each other with no import
 *   cycle (checked by a script over src/); only app/boot.ts and this file reach across all of them.
 * - The one upward call is a redraw. The edit modules ask for it through scheduleRender(), refreshPanel() and refreshChat()
 *   in ui/render-loop.ts, whose targets are bound once below, so no import cycle is needed.
 * - A module that listens to events exports a bindXxx() function that main.ts calls once; importing a module has no
 *   side effect except app/model.ts (which registers the score operations and opens the audio context).
 */

import { proposals } from "./app/agent-session";
import { appReady, exposeDebugHandle, startApp } from "./app/boot";
import { startExternalSession } from "./app/external-session";
import { state } from "./app/state";
import { bindKeyboard } from "./input/keyboard";
import { bindPointer } from "./input/pointer";
import { bindToolbar } from "./input/toolbar";
import { bindAgentPanel, renderChat, renderPanel } from "./ui/agent-panel";
import { bindReveal } from "./ui/agent-reveal";
import { bindAnalysis } from "./ui/analysis-dialog";
import { bindDock } from "./ui/dock";
import { bindDownload } from "./ui/download";
import { bindFileDialog } from "./ui/file-dialog";
import { bindLanguage } from "./ui/language";
import { bindMenus } from "./ui/menus";
import { bindParts } from "./ui/parts";
import { bindRedraw } from "./ui/render-loop";
import { render } from "./ui/score-view";
import { bindTempo } from "./ui/tempo";
import { startFirstPlay } from "./ui/first-play";
import { bindTransport } from "./ui/transport";

bindRedraw({ score: render, panel: renderPanel, chat: renderChat });

bindLanguage();

bindTempo();
bindTransport();
bindMenus();
bindAnalysis();
bindFileDialog();
bindDownload();
bindReveal();
bindPointer();
bindKeyboard();
bindToolbar();
bindParts();
bindAgentPanel();
bindDock();

startApp();
exposeDebugHandle();
startExternalSession(appReady);
Object.assign((window as unknown as { __score: object }).__score, { proposals, external: state.external });
// The guide points at real controls, so it starts once the page is revealed.
void appReady.then(startFirstPlay);
