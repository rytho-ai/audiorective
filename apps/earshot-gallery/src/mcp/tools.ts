import * as THREE from "three";
import { audioBlockedResult, connectMcpBridge, type McpTool, type McpToolResult } from "@audiorective/mcp/page";
import { EXHIBIT_IDS, getEngine, session } from "../engine";
import type { DropTarget, ExhibitId, ViewMode } from "../shell";
import { fitPeriod, jumps, levels, longestSilenceMs, series } from "./analysis";

/**
 * The agent's tools (opt-in: open the page with `?mcp`, or `?mcp=<port>`). They act on the live engine and on whichever
 * gallery view is mounted right now (`session.gallery`); the engine and the page outlive every view, so a tool never holds a scene.
 */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const r2 = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const ok = (data: unknown): McpToolResult => ({ content: JSON.stringify(data), data });
const fail = (msg: string): McpToolResult => ({ content: msg, isError: true });
const isExhibit = (x: unknown): x is ExhibitId => typeof x === "string" && (EXHIBIT_IDS as readonly string[]).includes(x);
const NEEDS_SCENE = "The gallery view is not mounted (the visitor left). Call set_scene with { entered: true } first.";
const obj = (a: unknown): Record<string, unknown> => (a && typeof a === "object" ? (a as Record<string, unknown>) : {});

const NAMES: Record<ExhibitId, string> = { radio: "Spinning Radio (radio)", bird: "Flying Bird (bird)", fountain: "Fountain (fountain)" };
const idEnum = { type: "string", enum: [...EXHIBIT_IDS] };

/** Where each exhibit's sound comes from, seen from the visitor's head. Metres, degrees clockwise from the facing direction. */
function describeExhibits() {
  const g = session.gallery;
  const eng = getEngine();
  const base = EXHIBIT_IDS.map((id) => ({
    id,
    name: NAMES[id],
    volume: r2(eng.strips[id].params.volume.value, 3),
    muted: eng.strips[id].params.muted.value,
  }));
  if (!g || !session.binding) return { sceneMounted: false, exhibits: base };
  g.scene.updateMatrixWorld();
  const head = g.objects.head.getWorldPosition(new THREE.Vector3());
  const pose = g.pose();
  const a = new THREE.Vector3();
  const f = new THREE.Vector3();
  const exhibits = base.map((e) => {
    const anchor = session.binding!.anchors[e.id];
    anchor.getWorldPosition(a);
    anchor.getWorldDirection(f); // +Z of the exhibit's frame: the radio's cone faces this way
    const d = a.clone().sub(head);
    let ang = (Math.atan2(d.x, -d.z) * 180) / Math.PI - pose.heading;
    ang = ((((ang + 180) % 360) + 360) % 360) - 180;
    return {
      ...e,
      position: [r2(a.x, 3), r2(a.y, 3), r2(a.z, 3)],
      facing: [r2(f.x, 3), r2(f.y, 3), r2(f.z, 3)],
      distance: r2(d.length(), 3),
      angleFromFacing: r2(ang, 1),
      inScene: g.isPresent(e.id),
      ...(e.id === "radio" ? { parent: g.objects.radio.parent === g.objects.tableSpot ? "table" : "turntable" } : {}),
    };
  });
  return {
    sceneMounted: true,
    consoleMounted: eng.ui.consoleOn.value,
    selected: eng.ui.selected.value,
    view: g.getView(),
    visitor: { x: r2(pose.x, 3), z: r2(pose.z, 3), headY: r2(head.y, 3), headingDeg: r2(pose.heading, 1) },
    started: eng.started,
    audio: eng.core.state.value,
    shellTime: r2(g.time(), 3),
    exhibits,
  };
}

const headingTo = (from: THREE.Vector3, to: THREE.Vector3) => (Math.atan2(to.x - from.x, -(to.z - from.z)) * 180) / Math.PI;

function placeVisitor(args: Record<string, unknown>): McpToolResult | null {
  const g = session.gallery;
  if (!g) return fail(NEEDS_SCENE);
  const v = g.objects.visitor;
  const lim = 3.6;
  if (args.x !== undefined || args.z !== undefined) {
    const x = args.x === undefined ? v.position.x : Number(args.x);
    const z = args.z === undefined ? v.position.z : Number(args.z);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return fail("x and z must be numbers (metres).");
    if (Math.abs(x) > lim || Math.abs(z) > lim)
      return fail(`x and z must lie within +-${lim} m (the walls are at +-4, the shell keeps a 0.4 m margin).`);
    v.position.x = x;
    v.position.z = z;
  }
  let heading: number | null = null;
  if (args.face !== undefined) {
    if (!isExhibit(args.face)) return fail(`face must be one of ${EXHIBIT_IDS.join(", ")}.`);
    g.scene.updateMatrixWorld();
    const w = session.binding!.anchors[args.face].getWorldPosition(new THREE.Vector3());
    heading = headingTo(new THREE.Vector3(v.position.x, 0, v.position.z), w);
  } else if (args.heading_deg !== undefined) {
    heading = Number(args.heading_deg);
    if (!Number.isFinite(heading)) return fail("heading_deg must be a number (0 = north/-Z, 90 = east/+X, clockwise).");
  }
  if (heading !== null) {
    v.rotation.y = (-heading * Math.PI) / 180;
    g.objects.head.rotation.x = 0;
  }
  session.binding?.ears.snap(); // a teleport: the listener jumps to the new place instead of gliding across the room
  return null;
}

/** Wait until the listener the browser holds has caught up with the head (the anchor glides over about 60 ms), or time runs out. */
async function settle(ms = 600) {
  const g = session.gallery;
  const eng = getEngine();
  const deadline = performance.now() + ms;
  const w = new THREE.Vector3();
  let err = Infinity;
  while (performance.now() < deadline) {
    await sleep(120);
    if (!g) break;
    g.objects.head.getWorldPosition(w);
    const L = eng.core.context.listener;
    err = Math.hypot(L.positionX.value - w.x, L.positionY.value - w.y, L.positionZ.value - w.z);
    if (err < 1e-3) break;
  }
  return err;
}

const record = async (seconds: number) => {
  const eng = getEngine();
  await eng.capture.ready;
  return eng.capture.record({ length: seconds });
};

async function measureHearing(args: Record<string, unknown>): Promise<McpToolResult> {
  const eng = getEngine();
  const blocked = await audioBlockedResult(eng.core.context);
  if (blocked) return blocked;
  if (!eng.started) return fail("The exhibits are not playing yet: call start_listening first (or press Start listening).");
  const g = session.gallery;
  const seconds = args.seconds === undefined ? 4 : Number(args.seconds);
  if (!Number.isFinite(seconds) || seconds < 0.25 || seconds > 60) return fail("seconds must be between 0.25 and 60.");
  const solo = args.solo === undefined ? "all" : args.solo;
  if (solo !== "all" && solo !== "each" && !isExhibit(solo)) return fail(`solo must be "all", "each" or one of ${EXHIBIT_IDS.join(", ")}.`);
  if (solo === "each") {
    // one capture per exhibit, the others silenced in turn; ranked by total level (left and right power together)
    const per: Record<string, unknown> = {};
    const total: Record<string, number> = {};
    for (const id of EXHIBIT_IDS) {
      const r = await measureHearing({ ...args, solo: id, series: false, fit_period: false, during: undefined });
      if (r.isError) return r;
      const d = r.data as { levels: { leftDb: number; rightDb: number; diffDb: number; balance: number }; jump: unknown };
      per[id] = { levels: d.levels, jump: d.jump };
      total[id] = Math.round(10 * Math.log10(10 ** (d.levels.leftDb / 10) + 10 ** (d.levels.rightDb / 10)) * 100) / 100;
    }
    const ranked = [...EXHIBIT_IDS].sort((a, b) => total[b]! - total[a]!);
    return ok({ solo: "each", seconds, totalDb: total, loudest: ranked[0], ranking: ranked, exhibits: per });
  }
  const windowMs = args.window_ms === undefined ? 100 : Number(args.window_ms);
  if (!Number.isFinite(windowMs) || windowMs < 5 || windowMs > 5000) return fail("window_ms must be between 5 and 5000.");
  const during = args.during === undefined ? null : obj(args.during);
  if (during && (typeof during.tool !== "string" || !Number.isFinite(Number(during.at_sec))))
    return fail("during needs { at_sec: number, tool: string, args?: object }.");
  if (during && Number(during.at_sec) >= seconds) return fail("during.at_sec must fall inside the capture.");
  const holdArg = args.hold_bird;
  const holdAt =
    Array.isArray(holdArg) && holdArg.length === 3 && holdArg.every((n) => Number.isFinite(Number(n)))
      ? (holdArg.map(Number) as [number, number, number])
      : null;
  const holdBird = holdArg === true || holdAt !== null;
  if (holdArg !== undefined && holdArg !== false && !holdBird) return fail("hold_bird must be true, false or a world position [x, y, z].");
  if (holdBird && !g) return fail(NEEDS_SCENE);

  // solo: silence the other exhibits in the master (the `heard` gate), restore after
  const before = EXHIBIT_IDS.map((id) => [id, eng.strips[id].params.heard.value] as const);
  for (const id of EXHIBIT_IDS) eng.strips[id].params.heard.value = solo === "all" || id === solo;
  const prevHold = session.birdHold;
  if (holdBird && g) session.birdHold = holdAt ?? (g.objects.bird.position.toArray() as [number, number, number]);
  await sleep(250); // gates settle (20 ms time constant) and the listener catches up
  await settle(400);

  const ctx = eng.core.context;
  const clock: { ctx: number; shell: number }[] = [];
  const tick = () => session.gallery && clock.push({ ctx: ctx.currentTime, shell: session.gallery.time() });
  tick();
  const timer = setInterval(tick, 200);
  const marks: { label: string; at: number; detail?: string }[] = [];
  // a real drop (a person's drag, key B) during the capture is marked too, at the audio-clock time the shell emitted it
  const offDrop = g ? g.on("drop", (target) => marks.push({ label: `drop:${target}`, at: ctx.currentTime })) : () => {};
  const take = record(seconds);
  const startedAt = ctx.currentTime;
  const eventTimer = during
    ? setTimeout(
        async () => {
          const at = ctx.currentTime;
          const t = tools.find((x) => x.name === during.tool);
          const res = t ? await t.call(during.args ?? {}) : fail(`no tool ${String(during.tool)}`);
          marks.push({ label: `tool:${String(during.tool)}`, at, detail: res.content.slice(0, 300) });
        },
        Number(during.at_sec) * 1000,
      )
    : null;
  let result;
  try {
    result = await take;
  } finally {
    clearInterval(timer);
    offDrop();
    if (eventTimer) clearTimeout(eventTimer);
    tick();
    for (const [id, h] of before) eng.strips[id].params.heard.value = h;
    session.birdHold = prevHold;
  }
  const L = result.channels[0]!;
  const R = result.channels[1] ?? result.channels[0]!;
  const sr = result.sampleRate;
  const t0 = result.startTime;

  const out: Record<string, unknown> = {
    solo,
    seconds: r2(L.length / sr, 3),
    sampleRate: sr,
    levels: levels(L, R),
    jump: jumps(L, R, sr),
    longestSilenceMs: longestSilenceMs(L, R, sr),
    captureStartedLateBySec: r2(t0 - startedAt, 3),
  };
  if (clock.length >= 2) {
    const a = clock[0]!;
    const b = clock[clock.length - 1]!;
    out.shellSecondsPerAudioSecond = r2((b.shell - a.shell) / Math.max(1e-9, b.ctx - a.ctx), 3);
  }
  if (marks.length) {
    out.events = marks.map((m) => {
      const ev = m.at - t0;
      const near0 = Math.max(0, Math.floor((ev - 0.05) * sr));
      const near1 = Math.min(L.length, Math.ceil((ev + 0.05) * sr));
      const wide0 = Math.max(0, Math.floor((ev - 1) * sr));
      const wide1 = Math.min(L.length, Math.ceil((ev + 1) * sr));
      return {
        event: m.label,
        atSec: r2(ev, 3),
        ...(m.detail ? { result: m.detail } : {}),
        jumpWithin50ms: jumps(L, R, sr, near0, near1),
        jumpBefore: jumps(L, R, sr, Math.max(1, Math.floor(0.3 * sr)), Math.max(2, Math.floor((ev - 0.25) * sr))),
        jumpAfter: jumps(L, R, sr, Math.min(L.length - 2, Math.ceil((ev + 0.25) * sr)), L.length),
        longestSilenceMsWithin1s: longestSilenceMs(L, R, sr, wide0, wide1),
        levelBefore: levels(L, R, wide0, Math.max(wide0 + 1, near0)),
        levelAfter: levels(L, R, near1, wide1),
      };
    });
  }
  const ser = series(L, R, sr, windowMs);
  if (args.series === true) out.series = ser;
  if (args.fit_period === true) {
    // map capture time to shell time through the clock samples, so the fit also reports the period in the shell's own seconds
    const shellAt = (tc: number) => {
      const c = tc + t0;
      let i = 0;
      while (i < clock.length - 2 && clock[i + 1]!.ctx < c) i++;
      const p = clock[i]!;
      const q = clock[i + 1] ?? p;
      return q.ctx === p.ctx ? p.shell : p.shell + ((c - p.ctx) / (q.ctx - p.ctx)) * (q.shell - p.shell);
    };
    const pmin = Number(obj(args.fit_range)[0] ?? 3);
    const pmax = Number(obj(args.fit_range)[1] ?? 20);
    const inAudio = fitPeriod(ser.t, ser.diffDb, pmin, pmax);
    const inShell = clock.length >= 2 ? fitPeriod(ser.t.map(shellAt), ser.diffDb, pmin, pmax) : null;
    out.periodFit = { diffDb: "left minus right", audioSeconds: inAudio, shellSeconds: inShell };
  }
  const ds = ser.diffDb;
  out.diffDbRange = [Math.min(...ds), Math.max(...ds)];
  return ok(out);
}

const tools: McpTool[] = [
  {
    name: "list_exhibits",
    description:
      "The three exhibits with world positions of their sound (metres, +Y up, -Z north), the facing of each, volume (0..1), muted, distance and angle from the visitor's head (degrees clockwise from where the visitor faces: 0 ahead, 90 right, -90 left), the radio's parent (turntable or table), the visitor's pose, which views are mounted and whether audio runs.",
    inputSchema: { type: "object", properties: {} },
    call: async () => ok(describeExhibits()),
  },
  {
    name: "move_visitor",
    description:
      "Put the visitor (and the listener on its head) somewhere and optionally turn it. x/z in metres within +-3.6 (room centre 0,0; the visitor starts at 0,3; north is -Z). Facing: heading_deg (0 north, 90 east, clockwise) or face (an exhibit id, turns to its sound). Omit x/z to turn in place. Waits until the listener has caught up, then returns the new list_exhibits.",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number" },
        z: { type: "number" },
        heading_deg: { type: "number" },
        face: idEnum,
      },
    },
    call: async (a) => {
      const bad = placeVisitor(obj(a));
      if (bad) return bad;
      const err = await settle();
      return ok({ listenerErrorMetres: r2(err, 4), ...describeExhibits() });
    },
  },
  {
    name: "set_volume",
    description: "Set one exhibit's volume, 0 to 1 (what the console slider writes). Works with the console unmounted.",
    inputSchema: { type: "object", properties: { id: idEnum, volume: { type: "number", minimum: 0, maximum: 1 } }, required: ["id", "volume"] },
    call: async (a) => {
      const { id, volume } = obj(a);
      if (!isExhibit(id)) return fail(`id must be one of ${EXHIBIT_IDS.join(", ")}.`);
      const v = Number(volume);
      if (!Number.isFinite(v) || v < 0 || v > 1) return fail("volume must be a number from 0 to 1 (nothing was changed).");
      getEngine().setVolume(id, v);
      return ok({ id, volume: v });
    },
  },
  {
    name: "set_muted",
    description: "Mute or unmute one exhibit (what the console mute button writes).",
    inputSchema: { type: "object", properties: { id: idEnum, muted: { type: "boolean" } }, required: ["id", "muted"] },
    call: async (a) => {
      const { id, muted } = obj(a);
      if (!isExhibit(id)) return fail(`id must be one of ${EXHIBIT_IDS.join(", ")}.`);
      if (typeof muted !== "boolean") return fail("muted must be true or false.");
      getEngine().setMuted(id, muted);
      return ok({ id, muted });
    },
  },
  {
    name: "move_radio",
    description:
      'Carry the radio to the table ({ to: "table" }) or back to its turntable spot ({ to: "turntable" }). Runs what a drop does: the shell\'s snap onto the target, then the app\'s reparent (`attach`, world pose kept). Returns the radio\'s world position before and after and its new parent. The sound goes on playing; afterwards the turntable no longer carries it when it is on the table.',
    inputSchema: { type: "object", properties: { to: { type: "string", enum: ["table", "turntable"] } }, required: ["to"] },
    call: async (a) => {
      const to = obj(a).to;
      if (to !== "table" && to !== "turntable") return fail('to must be "table" or "turntable".');
      const b = session.binding;
      const g = session.gallery;
      if (!b || !g) return fail(NEEDS_SCENE);
      const m = b.dropRadio(to as DropTarget);
      return ok({
        to,
        parent: g.objects.radio.parent === g.objects.tableSpot ? "table" : "turntable",
        worldBefore: m.before.map((x) => r2(x, 3)),
        worldAfter: m.after.map((x) => r2(x, 3)),
        reparentStepMetres: m.step,
      });
    },
  },
  {
    name: "set_console",
    description:
      "Mount or unmount the React console (the panel with the sliders). The engine and the sound do not depend on it; the cells keep their values while it is gone.",
    inputSchema: { type: "object", properties: { mounted: { type: "boolean" } }, required: ["mounted"] },
    call: async (a) => {
      const m = obj(a).mounted;
      if (typeof m !== "boolean") return fail("mounted must be true or false.");
      getEngine().ui.consoleOn.value = m;
      await sleep(150);
      return ok({ consoleMounted: getEngine().ui.consoleOn.value, domHasConsole: !!document.querySelector('section[aria-label="Console"]') });
    },
  },
  {
    name: "set_scene",
    description:
      "Leave the gallery (entered:false shows the plain page) or enter it again (entered:true builds a fresh scene bound to the same engine). The sound never stops.",
    inputSchema: { type: "object", properties: { entered: { type: "boolean" } }, required: ["entered"] },
    call: async (a) => {
      const e = obj(a).entered;
      if (typeof e !== "boolean") return fail("entered must be true or false.");
      getEngine().ui.inGallery.value = e;
      for (let i = 0; i < 20 && !!session.gallery !== e; i++) await sleep(100);
      return ok({ sceneMounted: !!session.gallery, audioContextState: getEngine().core.state.value });
    },
  },
  {
    name: "set_bird_present",
    description: "Take the bird out of the scene (it goes silent) or put it back (it follows its loop again).",
    inputSchema: { type: "object", properties: { present: { type: "boolean" } }, required: ["present"] },
    call: async (a) => {
      const p = obj(a).present;
      if (typeof p !== "boolean") return fail("present must be true or false.");
      if (!session.binding) return fail(NEEDS_SCENE);
      session.binding.setBirdPresent(p);
      return ok({ present: p });
    },
  },
  {
    name: "set_view",
    description:
      "Switch between the first-person and top-down view. The listener stays on the visitor's head either way, so nothing you hear changes.",
    inputSchema: { type: "object", properties: { view: { type: "string", enum: ["firstPerson", "topDown"] } }, required: ["view"] },
    call: async (a) => {
      const v = obj(a).view;
      if (v !== "firstPerson" && v !== "topDown") return fail('view must be "firstPerson" or "topDown".');
      if (!session.gallery) return fail(NEEDS_SCENE);
      session.gallery.setView(v as ViewMode);
      return ok({ view: v });
    },
  },
  {
    name: "start_listening",
    description:
      "Resume the audio context and start the three exhibits (what Start listening does). A browser keeps audio suspended until someone has clicked the page: if so this returns an error asking for a click.",
    inputSchema: { type: "object", properties: {} },
    call: async () => {
      const eng = getEngine();
      const blocked = await audioBlockedResult(eng.core.context);
      if (blocked) return blocked;
      await eng.startListening();
      session.gallery?.setPlaying(true);
      return ok({ started: eng.started, audio: eng.core.state.value });
    },
  },
  {
    name: "measure_hearing",
    description:
      'Record what the visitor hears: a stereo capture of the master output, returned as numbers. levels: left/right RMS in dBFS, diffDb = left minus right (positive = louder in the left ear), balance -1..1. jump: the largest sample-to-sample step on either channel (linear, full scale 1) and its time; longestSilenceMs. Options: seconds (0.25..60, default 4); solo ("all" default; one exhibit id: the others are silenced for the capture only; "each": one capture per exhibit and a ranking by total level, so it takes 3 x seconds); window_ms (100) for the series; series:true adds per-window left/right/diff dB; fit_period:true fits the period of the left-minus-right curve (fit_range [min,max] seconds, default [3,20]) in audio seconds and in the shell\'s own seconds; hold_bird (true, or a world position [x,y,z]) freezes the bird where it is, or there, for the capture; during {at_sec, tool, args} calls another tool of this page at that time (for example move_radio) and reports the largest jump and longest silence around that moment against the rest. A drop of the radio (a real drag, key B) during the capture is reported the same way under events.',
    inputSchema: {
      type: "object",
      properties: {
        seconds: { type: "number", minimum: 0.25, maximum: 60 },
        solo: { type: "string", enum: ["all", "each", ...EXHIBIT_IDS] },
        window_ms: { type: "number" },
        series: { type: "boolean" },
        fit_period: { type: "boolean" },
        fit_range: { type: "array", items: { type: "number" } },
        hold_bird: { description: "true, or [x,y,z] in metres", anyOf: [{ type: "boolean" }, { type: "array", items: { type: "number" } }] },
        during: {
          type: "object",
          properties: { at_sec: { type: "number" }, tool: { type: "string" }, args: { type: "object" } },
          required: ["at_sec", "tool"],
        },
      },
    },
    call: async (a) => {
      try {
        return await measureHearing(obj(a));
      } catch (e) {
        return fail(`measure_hearing failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  },
];

export { tools as galleryTools };

let bridge: ReturnType<typeof connectMcpBridge> | null = null;

/** Connect the tools when the URL has `?mcp` (port after `=` optional, default 7777). One bridge per page. */
export function startMcpFromUrl(): void {
  if (bridge || typeof location === "undefined") return;
  const q = new URLSearchParams(location.search);
  if (!q.has("mcp")) return;
  const port = Number(q.get("mcp")) || 7777;
  bridge = connectMcpBridge(tools, `ws://127.0.0.1:${port}`, { audio: () => getEngine().core.context });
  import.meta.hot?.dispose(() => {
    bridge?.close();
    bridge = null;
  });
}
