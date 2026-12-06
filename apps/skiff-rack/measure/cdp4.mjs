// real (trusted) mouse input with modifiers through CDP, for what `agent-browser mouse` cannot hold (Ctrl while pressing)
import { execSync } from "node:child_process";
const url = execSync("agent-browser --session modrack-p4 get cdp-url").toString().trim().split("\n").pop().trim();
const ws = new WebSocket(url);
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id && pending.has(d.id)) pending.get(d.id)(d);
};
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}, sessionId) =>
  new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
const { result } = await send("Target.getTargets");
const page = result.targetInfos.find((t) => t.type === "page" && t.url.includes("5394"));
const { result: att } = await send("Target.attachToTarget", { targetId: page.targetId, flatten: true });
const sid = att.sessionId;
const mouse = (type, x, y, modifiers = 0, button = "left", cc = 1) =>
  send(
    "Input.dispatchMouseEvent",
    {
      type,
      x,
      y,
      modifiers,
      button: type === "mouseMoved" ? "none" : button,
      buttons: type === "mouseReleased" ? 0 : button === "right" ? 2 : 1,
      clickCount: type === "mouseMoved" ? 0 : cc,
    },
    sid,
  );
import { readFileSync } from "node:fs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const a of JSON.parse(process.argv[2])) {
  const [op, ...p] = a;
  if (op === "move") await mouse("mouseMoved", p[0], p[1], p[2] ?? 0);
  else if (op === "down") await mouse("mousePressed", p[0], p[1], p[2] ?? 0, p[3] ?? "left", p[4] ?? 1);
  else if (op === "up") await mouse("mouseReleased", p[0], p[1], p[2] ?? 0, p[3] ?? "left", p[4] ?? 1);
  else if (op === "wheel")
    await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: p[0], y: p[1], deltaX: 0, deltaY: p[2], modifiers: p[3] ?? 0 }, sid);
  else if (op === "wait") await sleep(p[0]);
  else if (op === "init") await send("Page.addScriptToEvaluateOnNewDocument", { source: readFileSync(p[0], "utf8") }, sid);
  else if (op === "gc") {
    await send("HeapProfiler.enable", {}, sid);
    await send("HeapProfiler.collectGarbage", {}, sid);
  } else if (op === "reload") {
    await send("Page.enable", {}, sid);
    await send("Page.reload", { ignoreCache: true }, sid);
  } else if (op === "eval") {
    const r = await send("Runtime.evaluate", { expression: p[0], returnByValue: true }, sid);
    console.log(JSON.stringify(r.result?.result?.value ?? r));
  } else if (op === "drag") {
    const [x1, y1, x2, y2, mods = 0, steps = 12, hold = 0] = p;
    await mouse("mouseMoved", x1, y1, mods);
    await mouse("mousePressed", x1, y1, mods);
    for (let i = 1; i <= steps; i++) {
      await mouse("mouseMoved", x1 + ((x2 - x1) * i) / steps, y1 + ((y2 - y1) * i) / steps, mods);
      await sleep(16);
    }
    if (hold) await sleep(hold);
    await mouse("mouseReleased", x2, y2, mods);
  } else if (op === "keydown" || op === "keyup") {
    const key = p[0];
    await send(
      "Input.dispatchKeyEvent",
      {
        type: op === "keydown" ? "keyDown" : "keyUp",
        key,
        text: op === "keydown" ? key : undefined,
        code: "Key" + key.toUpperCase(),
        windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0),
      },
      sid,
    );
  } else if (op === "key") {
    const [key, mods = 0] = p;
    await send(
      "Input.dispatchKeyEvent",
      {
        type: "keyDown",
        key,
        modifiers: mods,
        code: key.length === 1 ? "Key" + key.toUpperCase() : key,
        windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : { Delete: 46, Enter: 13 }[key],
      },
      sid,
    );
    await send(
      "Input.dispatchKeyEvent",
      {
        type: "keyUp",
        key,
        modifiers: mods,
        code: key.length === 1 ? "Key" + key.toUpperCase() : key,
        windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : { Delete: 46, Enter: 13 }[key],
      },
      sid,
    );
  }
}
ws.close();
