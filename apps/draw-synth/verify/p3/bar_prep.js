// P3 verification script (independent verifier). Evaluated in the page of http://127.0.0.1:5406 with `agent-browser eval --stdin`; load lib.js (then cap.js, bat.js) first. Not imported by the app.
(() => {
  const seg = (i) => document.querySelector('[aria-label="第 ' + (i + 1) + ' 拍"]');
  P3.press = (i, btn) =>
    seg(i).dispatchEvent(new PointerEvent("pointerdown", { button: btn, bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse" }));
  for (let i = 0; i < 16; i++) P3.press(i, 2);
  const app = window.__exam.app;
  app.editLog.length = 0;
  return JSON.stringify({ pat: Array.from(app.pattern.latest), playing: window.shell.getState().playing });
})();
