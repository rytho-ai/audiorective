/**
 * When the views redraw: the one-frame render queue, and the panel and chat refresh entry points. The redraw functions are bound once from main.ts, so modules that edit can ask for a redraw without importing the views (no import cycle).
 *
 * Reads: nothing.
 */

type Redraw = { score(): void; panel(): void; chat(): void };
let redraw: Redraw | undefined;
/** Hand the loop the real redraw functions, once, from main.ts. This is what lets the edit modules ask for a redraw without importing the views. */
export function bindRedraw(hooks: Redraw) {
  redraw = hooks;
}

let renderQueued = false;
/** Draw the score once at the next frame, however many times it is asked for. */
export function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    redraw!.score();
  });
}
/** Redraw the side panel (agent, mode, history) and the parts strip, and the chat, now. */
export const refreshPanel = () => redraw!.panel();
export const refreshChat = () => redraw!.chat();
