// Adapted from the MIT-licensed open-webclap test host. See ../LICENSES/open-webclap-test-host.txt.
// Runs a WebCLAP module.wasm in an AudioWorklet with absolute-time MIDI scheduling.
//
// A minimal single-threaded CLAP host, enough to test a port: notes, parameters (in and out), state, audio
// ports (inputs from the node's inputs), clap.gui with the webview API and clap.webview. Calls that CLAP declares main-thread (receive, state,
// gui) run here too, between process calls, like in openDAW. Struct offsets are wasm32 (checked against
// the CLAP headers with emcc).

"use strict";

const QUANTUM = 128;
const PAGES_PER_MB = 16; // WebAssembly memory pages of 64 KiB
const EVENT_SLOT = 48; // bytes per input event slot (the largest event we send, clap_event_param_value)
const MAX_EVENTS = 512;
const SCRATCH_BYTES = 1 << 20; // for page messages; a larger one, such as a sound the page imports, makes it grow

const STATE_SETTLE_QUANTA = 1024;
const RAMP_STEP = 32; // frames between the value events of a parameter ramp
const EVENT = { NOTE_ON: 0, NOTE_OFF: 1, NOTE_CHOKE: 2, PARAM_VALUE: 5, GESTURE_BEGIN: 7, GESTURE_END: 8, MIDI: 10 };
const EXT = {
  PARAMS: "clap.params",
  STATE: "clap.state",
  GUI: "clap.gui",
  WEBVIEW: "clap.webview/3",
  AUDIO_PORTS: "clap.audio-ports",
  NOTE_PORTS: "clap.note-ports",
  LOG: "clap.log",
  THREAD_CHECK: "clap.thread-check",
  DEVICE_PANEL: "opendaw.device-panel/1",
  LATENCY: "clap.latency",
};
const PANEL_HEIGHT = 176; // openDAW's device panel surface

// The notes a note effect sends out, played sample exact: a sine per key, 5 ms attack, 120 ms release
class SineVoices {
  constructor() {
    this.voices = new Map();
  }
  start(key, velocity) {
    this.voices.set(key, {
      phase: 0,
      step: (440 * 2 ** ((key - 69) / 12)) / sampleRate,
      level: 0,
      target: 0.2 * velocity,
      rate: 1 / (0.005 * sampleRate),
    });
  }
  stop(key) {
    const voice = this.voices.get(key);
    if (voice) {
      voice.target = 0;
      voice.rate = voice.level / (0.12 * sampleRate);
    }
  }
  clear() {
    this.voices.clear();
  }
  render(left, right, from, to) {
    for (const [key, voice] of this.voices) {
      for (let i = from; i < to; i++) {
        voice.level =
          voice.level < voice.target
            ? Math.min(voice.target, voice.level + voice.rate * voice.target)
            : Math.max(voice.target, voice.level - voice.rate);
        const sample = Math.sin(voice.phase * 2 * Math.PI) * voice.level;
        voice.phase = (voice.phase + voice.step) % 1;
        left[i] += sample;
        right[i] += sample;
      }
      if (voice.target === 0 && voice.level === 0) this.voices.delete(key);
    }
  }
}

// AudioWorkletGlobalScope has no TextEncoder/TextDecoder
function encodeUtf8(text) {
  const bytes = [];
  for (const ch of text) {
    const c = ch.codePointAt(0);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return new Uint8Array(bytes);
}

function decodeUtf8(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i++];
    let c = b;
    if (b >= 0xf0) c = ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
    else if (b >= 0xe0) c = ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
    else if (b >= 0xc0) c = ((b & 31) << 6) | (bytes[i++] & 63);
    text += String.fromCodePoint(c);
  }
  return text;
}

// A wasm function wrapping a JS function, so it can go into the plugin's function table.
const VALTYPE = { i32: 0x7f, i64: 0x7e, f32: 0x7d, f64: 0x7c };
function trampoline(params, results, fn) {
  const name = (s) => [s.length, ...[...s].map((c) => c.charCodeAt(0))];
  const section = (id, bytes) => [id, bytes.length, ...bytes];
  const type = [1, 0x60, params.length, ...params.map((t) => VALTYPE[t]), results.length, ...results.map((t) => VALTYPE[t])];
  const bytes = new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    0x01,
    0x00,
    0x00,
    0x00,
    ...section(1, type),
    ...section(2, [1, ...name("e"), ...name("f"), 0x00, 0x00]),
    ...section(7, [1, ...name("f"), 0x00, 0x00]),
  ]);
  return new WebAssembly.Instance(new WebAssembly.Module(bytes), { e: { f: fn } }).exports.f;
}

// WASI preview1: console output, clocks, random. No files: no preopened directories (Rust's and wasi-libc's
// startup asks for them until EBADF), every other file call fails.
function wasiImports(entries, memory, log) {
  const view = () => new DataView(memory().buffer);
  const lines = ["", "", ""];
  const shim = {
    args_get: () => 0,
    environ_get: () => 0,
    args_sizes_get: (count, size) => (view().setUint32(count, 0, true), view().setUint32(size, 0, true), 0),
    environ_sizes_get: (count, size) => (view().setUint32(count, 0, true), view().setUint32(size, 0, true), 0),
    // currentTime stands still during a call, so both clocks use the wall clock (worklets have no performance.now)
    clock_time_get: (_id, _precision, out) => (view().setBigUint64(out, BigInt(Date.now()) * 1000000n, true), 0),
    fd_write: (fd, iovs, count, written) => {
      const v = view(),
        bytes = new Uint8Array(memory().buffer);
      let text = "",
        total = 0;
      for (let i = 0; i < count; i++) {
        const ptr = v.getUint32(iovs + i * 8, true),
          len = v.getUint32(iovs + i * 8 + 4, true);
        text += decodeUtf8(bytes.subarray(ptr, ptr + len));
        total += len;
      }
      v.setUint32(written, total, true);
      if (fd === 1 || fd === 2) {
        const parts = (lines[fd] + text).split("\n");
        lines[fd] = parts.pop();
        parts.forEach((line) => log(line));
      }
      return 0;
    },
    fd_prestat_get: () => 8, // EBADF
    fd_close: () => 8,
    fd_fdstat_get: (fd, out) => {
      if (fd > 2) return 8;
      new Uint8Array(memory().buffer).fill(0, out, out + 24);
      view().setUint8(out, 2);
      return 0;
    },
    proc_exit: (code) => {
      throw new Error(`plugin exited with ${code}`);
    },
    // Worklets have no crypto: seeds for oscillator drift and randomize buttons, nothing secret
    random_get: (ptr, len) => {
      const bytes = new Uint8Array(memory().buffer, ptr, len);
      for (let i = 0; i < len; i++) bytes[i] = Math.random() * 256;
      return 0;
    },
    sched_yield: () => 0,
  };
  const imports = Object.create(null);
  for (const entry of entries) {
    if (entry.kind !== "function") continue;
    const ns = imports[entry.module] || (imports[entry.module] = Object.create(null));
    ns[entry.name] = Object.hasOwn(shim, entry.name)
      ? shim[entry.name]
      : () => {
          log(`unsupported import ${entry.module}.${entry.name}`);
          return 52; // ENOSYS
        };
  }
  return imports;
}

// WebAssembly.compile validates the module before this reads the import section. Module.imports()
// supplies the name and kind, but the binary still supplies the memory limits.
function importedMemory(entries, bytes, imports, maxPages) {
  const memory = entries.find((entry) => entry.kind === "memory");
  if (!memory) return null;
  if (entries.filter((entry) => entry.kind !== "function").length !== 1)
    throw new Error("WebCLAP supports one imported memory alongside function imports.");
  const binary = new Uint8Array(bytes);
  let offset = 8; // magic and version
  const uint = () => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const byte = binary[offset++];
      value += (byte & 0x7f) * 2 ** shift;
      if ((byte & 0x80) === 0) return value;
    }
  };
  const skipName = () => {
    const length = uint();
    offset += length;
  };
  while (offset < binary.length) {
    const section = binary[offset++];
    const size = uint();
    if (section !== 2) {
      offset += size;
      continue;
    }
    const count = uint();
    for (let index = 0; index < count; index++) {
      skipName();
      skipName();
      const kind = binary[offset++];
      if (kind === 0) {
        uint(); // function type index
        continue;
      }
      const flags = uint();
      if (kind !== 2 || flags > 3) throw new Error("WebCLAP imported memory must use WASM32 limits.");
      const descriptor = { initial: uint() };
      if (flags & 1) descriptor.maximum = uint();
      if (flags & 2) {
        descriptor.shared = true;
        // A browser sets the whole maximum of a shared memory aside at once, and most modules allow 2 GB. A lower maximum is a valid import.
        descriptor.maximum = Math.max(descriptor.initial, Math.min(descriptor.maximum, maxPages));
      }
      const supplied = new WebAssembly.Memory(descriptor);
      imports[memory.module] ??= Object.create(null);
      imports[memory.module][memory.name] = supplied;
      return supplied;
    }
    break;
  }
  throw new Error("WebCLAP memory import could not be read.");
}

class ClapHost extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ready = false;
    this.disposed = false;
    this.events = []; // [{type, ...}] for the next process call
    this.scheduled = []; // absolute AudioContext times from Audiorective Clock: MIDI messages `{id, when, data}` and timed parameter values `{id, when, param, value, last}`
    this.sentNow = new Map(); // CLAP id -> the scheduled values given to the plug-in in the current process call, so its echo of them is not reported
    this.paramValues = new Map(); // CLAP id -> the last value this host sent, so a ramp starts where the plug-in is
    this.ramps = new Map(); // CLAP id -> { from, to, length, elapsed } of a continuous parameter moving to its new value
    this.mainThreadRequested = false;
    this.flushRequested = false;
    this.honourCallbacks = true;
    this.guiOpen = false;
    this.hasPanel = false;
    this.noteEffect = false;
    this.notesOut = []; // the note effect's output of the current call, [{offset, on, channel, key, velocity} | {offset, midi}]
    this.sine = new SineVoices();
    this.scratchBytes = SCRATCH_BYTES;
    this.playSine = true;
    this.port.onmessage = (event) => this.handle(event.data).catch((error) => this.fail(error));
  }

  fail(error) {
    this.ready = false;
    const message = error && typeof error.message === "string" ? error.message : String(error);
    this.port.postMessage({ type: "error", message, stack: error && typeof error.stack === "string" ? error.stack : undefined });
  }

  log(line) {
    this.port.postMessage({ type: "log", line });
  }

  // ---------------------------------------------------------------------------------------------------------
  // Memory helpers

  get view() {
    return new DataView(this.memory.buffer);
  }
  get u8() {
    return new Uint8Array(this.memory.buffer);
  }
  u32(ptr) {
    return this.view.getUint32(ptr, true);
  }
  fn(ptr) {
    return this.table.get(this.u32(ptr));
  }
  cstr(ptr) {
    const bytes = this.u8;
    if (ptr === 0) return "";
    let end = ptr;
    while (end < bytes.length && bytes[end] !== 0) end++;
    if (end >= bytes.length) throw new Error("WebCLAP returned an invalid string pointer.");
    return decodeUtf8(bytes.subarray(ptr, end));
  }
  alloc(size) {
    return this.malloc(size);
  }
  allocString(text) {
    const bytes = encodeUtf8(text);
    const ptr = this.alloc(bytes.length + 1);
    this.u8.set(bytes, ptr);
    this.u8[ptr + bytes.length] = 0;
    return ptr;
  }
  install(ptr, params, results, fn) {
    const index = this.table.grow(1);
    this.table.set(index, trampoline(params, results, fn));
    this.view.setUint32(ptr, index, true);
  }
  copyIn(bytes) {
    const size = bytes.byteLength;
    if (size > this.scratchBytes) {
      const larger = this.alloc(size);
      if (!larger) throw new Error(`message too large: ${size}`);
      this.free?.(this.scratch);
      this.scratch = larger;
      this.scratchBytes = size;
    }
    this.u8.set(new Uint8Array(bytes), this.scratch);
    return this.scratch;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Loading

  async handle(m) {
    switch (m.type) {
      case "load":
        return this.load(m);
      case "openGui":
        return this.openGui();
      case "closeGui":
        return this.closeGui();
      case "receive":
        if (!this.ready || !this.webview) return;
        this.fn(this.webview + 8)(this.plugin, this.copyIn(m.bytes), m.bytes.byteLength);
        break;
      case "param": {
        // A message with `ramp` (seconds) moves a parameter there in steps of RAMP_STEP frames, so a plug-in without smoothing of its own does not step; a stepped parameter (`step`) takes values on its grid only. Without it the value is one event.
        const from = this.paramValues.get(m.id) ?? m.from;
        if (m.ramp > 0 && Number.isFinite(from) && from !== m.value) {
          this.ramps.set(m.id, { from, to: m.value, step: m.step, length: Math.max(RAMP_STEP, Math.round(m.ramp * sampleRate)), elapsed: 0 });
        } else {
          this.ramps.delete(m.id);
          this.paramValues.set(m.id, m.value);
          this.events.push({ type: EVENT.PARAM_VALUE, id: m.id, value: m.value });
        }
        break;
      }
      case "note":
        this.events.push({ type: m.on ? EVENT.NOTE_ON : EVENT.NOTE_OFF, key: m.key, velocity: m.velocity });
        break;
      case "midi":
        this.events.push({ type: EVENT.MIDI, data: m.data });
        break;
      case "schedule":
        this.scheduled.push(m);
        break;
      case "scheduleParams":
        // One message carries a whole run of values of one parameter; the last entry reports the run as executed.
        m.times.forEach((when, i) => this.scheduled.push({ id: m.id, when, param: m.param, value: m.values[i], last: i === m.times.length - 1 }));
        break;
      case "cancelScheduled":
        // `from` withdraws only the entries of the run at or after that time.
        this.scheduled = this.scheduled.filter((e) => e.id !== m.id || (m.from !== undefined && e.when < m.from));
        break;
      case "clearScheduled":
        // Notes and controllers only: a parameter run belongs to an automation lane, which cancels it itself.
        this.scheduled = this.scheduled.filter((e) => e.param !== undefined);
        break;
      case "sync":
        return this.port.postMessage({ type: "synced" });
      case "saveState":
        this.flushParamEvents();
        this.afterMainThreadCall();
        if (m.withParams) this.port.postMessage({ type: "params", params: this.paramInfos() });
        this.port.postMessage({ type: "state", bytes: this.saveState() });
        this.resumeRamps();
        return;
      case "loadState":
        this.ramps.clear();
        this.paramValues.clear();
        this.loadState(m.bytes);
        if (m.settle) this.settleLoadedState(m.bytes);
        this.port.postMessage({ type: "params", params: this.paramInfos() });
        this.port.postMessage({ type: "stateLoaded" });
        break;
      case "dispose":
        if (this.ready) {
          this.fn(this.plugin + 28)(this.plugin);
          this.fn(this.plugin + 20)(this.plugin);
          this.fn(this.plugin + 12)(this.plugin);
        }
        this.ready = false;
        this.disposed = true;
        this.scheduled = [];
        break;
      case "valueText":
        return this.port.postMessage({ type: "valueText", id: m.id, text: this.valueText(m.id, m.value) });
      case "honourCallbacks":
        this.honourCallbacks = m.value;
        break;
      case "playSine":
        this.playSine = m.value;
        if (!m.value) this.sine.clear();
        break;
    }
    this.afterMainThreadCall();
  }

  async load({ bytes, pluginIndex = 0, pluginId, maxMemoryMB = 256 }) {
    const module = await WebAssembly.compile(bytes);
    const entries = WebAssembly.Module.imports(module);
    let memory = null;
    const imports = wasiImports(
      entries,
      () => memory,
      (line) => this.log(line),
    );
    memory = importedMemory(entries, bytes, imports, maxMemoryMB * PAGES_PER_MB);
    const instance = await WebAssembly.instantiate(module, imports);
    const exports = instance.exports;
    memory = exports.memory ?? memory;
    if (!memory || !exports.__indirect_function_table || !exports.malloc || !exports.clap_entry)
      throw new Error("module lacks memory, __indirect_function_table, malloc or clap_entry");
    if (exports._initialize) exports._initialize();
    this.memory = memory;
    this.table = exports.__indirect_function_table;
    this.malloc = exports.malloc;
    this.free = exports.free;

    const entry = exports.clap_entry.value;
    if (!this.fn(entry + 12)(this.allocString("/"))) throw new Error("clap_entry.init failed");
    const factory = this.fn(entry + 20)(this.allocString("clap.plugin-factory"));
    if (!factory) throw new Error("no plugin factory");
    const count = this.fn(factory)(factory) >>> 0;
    const descriptorAt = this.fn(factory + 4);
    let descriptor = 0;
    if (pluginId !== undefined) {
      for (let index = 0; index < count; index++) {
        const entry = descriptorAt(factory, index);
        if (entry && this.cstr(this.u32(entry + 12)) === pluginId) {
          descriptor = entry;
          break;
        }
      }
      if (!descriptor) throw new Error(`WebCLAP bundle has no plug-in with ID ${pluginId}.`);
    } else {
      if (Number.isInteger(pluginIndex) && pluginIndex >= 0 && pluginIndex < count) descriptor = descriptorAt(factory, pluginIndex);
      if (!descriptor) throw new RangeError(`WebCLAP bundle has no plug-in at index ${pluginIndex}.`);
    }
    const id = this.cstr(this.u32(descriptor + 12));

    this.createHost();
    this.plugin = this.fn(factory + 8)(factory, this.host, this.allocString(id));
    if (!this.plugin) throw new Error(`create_plugin(${id}) failed`);
    if (!this.fn(this.plugin + 8)(this.plugin)) throw new Error("plugin.init failed");

    const extension = (name) => this.fn(this.plugin + 40)(this.plugin, this.allocString(name));
    this.params = extension(EXT.PARAMS);
    this.state = extension(EXT.STATE);
    this.gui = extension(EXT.GUI);
    this.webview = extension(EXT.WEBVIEW);
    this.audioPorts = extension(EXT.AUDIO_PORTS);
    this.notePorts = extension(EXT.NOTE_PORTS);
    this.latencyExtension = extension(EXT.LATENCY);
    const devicePanel = extension(EXT.DEVICE_PANEL);

    this.createProcess();
    if (!this.fn(this.plugin + 16)(this.plugin, sampleRate, 1, QUANTUM)) throw new Error("plugin.activate failed");
    this.fn(this.plugin + 24)(this.plugin);
    this.ready = true;

    const features = [];
    for (let p = this.u32(descriptor + 44); p && this.u32(p); p += 4) features.push(this.cstr(this.u32(p)));
    const noteOutputs = this.notePorts ? this.fn(this.notePorts)(this.plugin, 0) : 0;
    const panel = this.panelInfo(devicePanel, features);
    this.hasPanel = panel !== null;
    this.noteEffect = features.includes("note-effect") || (noteOutputs > 0 && this.outputPorts.length === 0);
    this.port.postMessage({
      type: "loaded",
      descriptor: {
        id,
        name: this.cstr(this.u32(descriptor + 16)),
        vendor: this.cstr(this.u32(descriptor + 20)),
        version: this.cstr(this.u32(descriptor + 36)),
        features,
      },
      params: this.paramInfos(),
      hasGui: !!(this.gui && this.webview),
      memoryBytes: memory.buffer.byteLength,
      audioInputs: this.inputPorts.map((port) => port.info),
      audioOutputs: this.outputPorts.map((port) => port.info),
      noteOutputs,
      noteEffect: this.noteEffect,
      panel,
      latencySamples: this.latencyExtension ? this.fn(this.latencyExtension)(this.plugin) : 0,
    });
  }

  // the device panel page and its width at openDAW's panel height, null without feature or extension
  panelInfo(devicePanel, features) {
    if (!devicePanel || !features.includes("opendaw:device-panel")) return null;
    const length = this.fn(devicePanel)(this.plugin, this.textPtr, 256);
    const width = this.alloc(4);
    if (length <= 0 || !this.fn(devicePanel + 4)(this.plugin, PANEL_HEIGHT, width)) return null;
    return { uri: this.cstr(this.textPtr), width: this.u32(width), height: PANEL_HEIGHT };
  }

  createHost() {
    const host = this.alloc(48);
    const extensions = new Map();
    const ext = (name, size) => {
      const ptr = this.alloc(size);
      extensions.set(name, ptr);
      return ptr;
    };
    const strings = ["open-webclap test host", "open-webclap", "", "0.1"].map((text) => this.allocString(text));
    const v = this.view; // after the allocations, see createProcess
    v.setUint32(host, 1, true);
    v.setUint32(host + 4, 2, true);
    v.setUint32(host + 8, 0, true);
    v.setUint32(host + 12, 0, true);
    strings.forEach((ptr, i) => v.setUint32(host + 16 + i * 4, ptr, true));
    this.install(host + 32, ["i32", "i32"], ["i32"], (_h, idPtr) => extensions.get(this.cstr(idPtr)) || 0);
    this.install(host + 36, ["i32"], [], () => this.log("request_restart (ignored)"));
    this.install(host + 40, ["i32"], [], () => {});
    this.install(host + 44, ["i32"], [], () => {
      this.mainThreadRequested = true;
    });

    const params = ext("clap.params", 12);
    this.install(params, ["i32", "i32"], [], () => this.port.postMessage({ type: "params", params: this.paramInfos() }));
    this.install(params + 4, ["i32", "i32", "i32"], [], () => {});
    this.install(params + 8, ["i32"], [], () => {
      this.flushRequested = true;
    });

    const state = ext("clap.state", 4);
    this.install(state, ["i32"], [], () => this.port.postMessage({ type: "dirty" }));

    const gui = ext("clap.gui", 20);
    this.install(gui, ["i32"], [], () => {});
    this.install(gui + 4, ["i32", "i32", "i32"], ["i32"], (_h, width, height) => {
      this.port.postMessage({ type: "resize", width, height });
      return 1;
    });
    // request_show: a device panel page asks for the window, a host without panels has nothing to show
    this.install(gui + 8, ["i32"], ["i32"], () => {
      if (!this.hasPanel) return 0;
      this.port.postMessage({ type: "requestShow" });
      return 1;
    });
    this.install(gui + 12, ["i32"], ["i32"], () => 0);
    this.install(gui + 16, ["i32", "i32"], [], () => {});

    const webview = ext("clap.webview/3", 4);
    this.install(webview, ["i32", "i32", "i32"], ["i32"], (_h, ptr, size) => {
      if (!this.guiOpen) return 0;
      const bytes = this.u8.slice(ptr, ptr + size).buffer;
      this.port.postMessage({ type: "send", bytes }, [bytes]);
      return 1;
    });

    const log = ext("clap.log", 4);
    this.install(log, ["i32", "i32", "i32"], [], (_h, severity, msg) => this.log(`(${severity}) ${this.cstr(msg)}`));

    const threadCheck = ext("clap.thread-check", 8);
    this.install(threadCheck, ["i32"], ["i32"], () => (this.inProcess ? 0 : 1));
    this.install(threadCheck + 4, ["i32"], ["i32"], () => (this.inProcess ? 1 : 0));
    this.host = host;
  }

  // A DataView is taken after the allocations it writes into: malloc can grow the memory, which detaches the
  // buffer of every view taken before.
  // The plugin's audio ports, without clap.audio-ports a stereo output. Effects take their inputs from the
  // node's inputs, port by port (main first, then sidechains); unconnected inputs are silent.
  portInfos(isInput) {
    if (!this.audioPorts) return isInput ? [] : [{ name: "Output", channels: 2, main: true }];
    const count = this.fn(this.audioPorts)(this.plugin, isInput ? 1 : 0);
    const info = this.alloc(276);
    const list = [];
    for (let i = 0; i < count; i++) {
      if (!this.fn(this.audioPorts + 4)(this.plugin, i, isInput ? 1 : 0, info)) continue;
      list.push({ name: this.cstr(info + 4), channels: this.u32(info + 264), main: (this.u32(info + 260) & 1) !== 0 });
    }
    return list;
  }

  // clap_audio_buffer[] for the ports, 24 bytes each, the channels QUANTUM floats each
  createPorts(infos) {
    const buffers = this.alloc(Math.max(1, infos.length) * 24);
    const ports = infos.map((info) => {
      const data = this.alloc(info.channels * 4);
      const channels = Array.from({ length: info.channels }, () => this.alloc(QUANTUM * 4));
      return { info, data, channels };
    });
    const v = this.view;
    ports.forEach(({ data, channels }, i) => {
      const buffer = buffers + i * 24;
      channels.forEach((channel, ch) => v.setUint32(data + ch * 4, channel, true));
      v.setUint32(buffer, data, true);
      v.setUint32(buffer + 4, 0, true);
      v.setUint32(buffer + 8, channels.length, true);
      v.setUint32(buffer + 12, 0, true);
      v.setBigUint64(buffer + 16, 0n, true);
    });
    return { buffers, ports };
  }

  createProcess() {
    this.processPtr = this.alloc(40);
    const inputs = this.createPorts(this.portInfos(true));
    const outputs = this.createPorts(this.portInfos(false));
    this.inputPorts = inputs.ports;
    this.outputPorts = outputs.ports;
    const audioIn = inputs.buffers,
      audioOut = outputs.buffers;
    let v = this.view;
    this.eventSlots = this.alloc(EVENT_SLOT * MAX_EVENTS);
    this.eventCount = 0;
    this.inEvents = this.alloc(12);
    this.install(this.inEvents + 4, ["i32"], ["i32"], () => this.eventCount);
    this.install(this.inEvents + 8, ["i32", "i32"], ["i32"], (_l, index) => (index < this.eventCount ? this.eventSlots + index * EVENT_SLOT : 0));
    this.outEvents = this.alloc(8);
    this.install(this.outEvents + 4, ["i32", "i32"], ["i32"], (_l, ptr) => (this.outputEvent(ptr), 1));

    v = this.view;
    v.setBigUint64(this.processPtr, 0n, true);
    v.setUint32(this.processPtr + 12, 0, true); // no transport
    v.setUint32(this.processPtr + 16, audioIn, true);
    v.setUint32(this.processPtr + 20, audioOut, true);
    v.setUint32(this.processPtr + 32, this.inEvents, true);
    v.setUint32(this.processPtr + 36, this.outEvents, true);
    this.scratch = this.alloc(SCRATCH_BYTES);
    this.textPtr = this.alloc(256);
    this.valuePtr = this.alloc(8);
    this.infoPtr = this.alloc(1320);
    this.steadyTime = 0n;

    this.ostream = this.alloc(8);
    this.install(this.ostream + 4, ["i32", "i32", "i64"], ["i64"], (_s, ptr, size) => {
      this.writeChunks.push(this.u8.slice(ptr, ptr + Number(size)));
      return size;
    });
    this.istream = this.alloc(8);
    this.install(this.istream + 4, ["i32", "i32", "i64"], ["i64"], (_s, ptr, size) => {
      const source = this.readSource;
      const n = Math.min(Number(size), source.bytes.length - source.cursor);
      this.u8.set(source.bytes.subarray(source.cursor, source.cursor + n), ptr);
      source.cursor += n;
      return BigInt(n);
    });
  }

  // ---------------------------------------------------------------------------------------------------------
  // Parameters, state, gui

  paramInfos() {
    if (!this.params) return [];
    const count = this.fn(this.params)(this.plugin);
    const list = [];
    for (let i = 0; i < count; i++) {
      if (!this.fn(this.params + 4)(this.plugin, i, this.infoPtr)) continue;
      const v = this.view,
        info = this.infoPtr;
      const id = v.getUint32(info, true);
      this.fn(this.params + 8)(this.plugin, id, this.valuePtr);
      const value = this.view.getFloat64(this.valuePtr, true);
      list.push({
        id,
        flags: v.getUint32(info + 4, true),
        name: this.cstr(info + 12),
        module: this.cstr(info + 268),
        min: v.getFloat64(info + 1296, true),
        max: v.getFloat64(info + 1304, true),
        defaultValue: v.getFloat64(info + 1312, true),
        value,
        text: this.valueText(id, value),
      });
    }
    return list;
  }

  valueText(id, value) {
    if (!this.params) return "";
    return this.fn(this.params + 12)(this.plugin, id, value, this.textPtr, 256) ? this.cstr(this.textPtr) : "";
  }

  saveState() {
    if (!this.state) return null;
    this.writeChunks = [];
    if (!this.fn(this.state)(this.plugin, this.ostream)) return null;
    const bytes = new Uint8Array(this.writeChunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const c of this.writeChunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    this.writeChunks = null;
    return bytes.buffer;
  }

  loadState(buffer) {
    if (!this.state) return;
    this.readSource = { bytes: new Uint8Array(buffer), cursor: 0 };
    this.fn(this.state + 4)(this.plugin, this.istream);
    this.readSource = null;
  }

  openGui() {
    if (!this.gui || !this.webview) return this.port.postMessage({ type: "gui", uri: null });
    const api = this.allocString("webview");
    if (!this.fn(this.gui + 8)(this.plugin, api, 0)) return this.port.postMessage({ type: "gui", uri: null });
    const size = this.alloc(8);
    this.fn(this.gui + 20)(this.plugin, size, size + 4);
    const window = this.alloc(8);
    this.view.setUint32(window, api, true);
    this.view.setUint32(window + 4, 0, true);
    this.fn(this.gui + 40)(this.plugin, window);
    this.fn(this.gui + 52)(this.plugin);
    const length = this.fn(this.webview)(this.plugin, this.textPtr, 256);
    this.guiOpen = true;
    this.port.postMessage({ type: "gui", uri: length > 0 ? this.cstr(this.textPtr) : null, width: this.u32(size), height: this.u32(size + 4) });
  }

  closeGui() {
    if (!this.guiOpen) return;
    this.guiOpen = false;
    this.fn(this.gui + 56)(this.plugin);
    this.fn(this.gui + 12)(this.plugin);
  }

  // ---------------------------------------------------------------------------------------------------------
  // Events

  /** The value events of every running ramp for the next quantum, one every RAMP_STEP frames; the last one is the target itself. */
  rampEvents() {
    for (const [id, ramp] of this.ramps) {
      for (let offset = 0; offset < QUANTUM; offset += RAMP_STEP) {
        ramp.elapsed += RAMP_STEP;
        const done = ramp.elapsed >= ramp.length;
        if (offset === 0) ramp.sent = []; // the values of this quantum: the plug-in's echo of them arrives with the same process call
        let value = done ? ramp.to : ramp.from + (ramp.to - ramp.from) * (ramp.elapsed / ramp.length);
        if (ramp.step && !done) value = Math.round(value / ramp.step) * ramp.step;
        if (value !== this.paramValues.get(id)) {
          this.events.push({ type: EVENT.PARAM_VALUE, id, value, offset });
          this.paramValues.set(id, value);
          ramp.sent.push(value);
        }
        if (done) {
          this.ramps.delete(id);
          break;
        }
      }
    }
  }

  writeEvents() {
    const v = this.view;
    // The plug-in takes a quantum's events in time order; the sort is stable, so events at one time keep the order they arrived in.
    this.events.sort((a, b) => (a.offset ?? 0) - (b.offset ?? 0));
    const events = this.events.splice(0, MAX_EVENTS);
    events.forEach((e, i) => {
      const p = this.eventSlots + i * EVENT_SLOT;
      new Uint8Array(this.memory.buffer, p, EVENT_SLOT).fill(0);
      v.setUint32(p + 4, e.offset ?? 0, true); // time within quantum
      v.setUint16(p + 8, 0, true); // core space
      v.setUint16(p + 10, e.type, true);
      if (e.type === EVENT.PARAM_VALUE) {
        v.setUint32(p, 48, true);
        v.setUint32(p + 16, e.id, true);
        v.setInt32(p + 24, -1, true);
        v.setInt16(p + 28, -1, true);
        v.setInt16(p + 30, -1, true);
        v.setInt16(p + 32, -1, true);
        v.setFloat64(p + 40, e.value, true);
      } else if (e.type === EVENT.MIDI) {
        v.setUint32(p, 24, true);
        v.setUint16(p + 16, 0, true);
        e.data.slice(0, 3).forEach((b, k) => v.setUint8(p + 18 + k, b));
      } else {
        v.setUint32(p, 40, true);
        v.setInt32(p + 16, -1, true);
        v.setInt16(p + 20, 0, true);
        v.setInt16(p + 22, 0, true);
        v.setInt16(p + 24, e.key, true);
        v.setFloat64(p + 32, e.velocity, true);
      }
    });
    this.eventCount = events.length;
  }

  outputEvent(ptr) {
    const v = this.view;
    if (v.getUint16(ptr + 8, true) !== 0) return;
    const type = v.getUint16(ptr + 10, true);
    if (type === EVENT.PARAM_VALUE) {
      const id = v.getUint32(ptr + 16, true),
        value = v.getFloat64(ptr + 40, true);
      // The plug-in echoing a value this host scheduled for it (an automation lane) is not news either.
      if ((this.sentNow.get(id) ?? []).some((sent) => Math.abs(sent - value) <= 1e-9 * Math.max(1, Math.abs(sent)))) return;
      // The plug-in echoing the steps of a ramp is not news: the page hears of the value when the ramp is done.
      // A value that is not one of those steps is the plug-in's own change (its automation, the person at its GUI): it ends the ramp and is reported.
      const ramp = this.ramps.get(id);
      if (ramp) {
        if ((ramp.sent ?? []).some((sent) => Math.abs(sent - value) <= 1e-9 * Math.max(1, Math.abs(sent)))) return;
        this.ramps.delete(id);
      }
      this.paramValues.set(id, value);
      this.port.postMessage({ type: "paramOut", id, value, text: this.valueText(id, value) });
    } else if (type === EVENT.GESTURE_BEGIN || type === EVENT.GESTURE_END) {
      this.port.postMessage({ type: "gesture", id: v.getUint32(ptr + 16, true), begin: type === EVENT.GESTURE_BEGIN });
    } else if (!this.noteEffect) {
      return;
    } else if (type === EVENT.NOTE_ON || type === EVENT.NOTE_OFF || type === EVENT.NOTE_CHOKE) {
      this.notesOut.push({
        offset: v.getUint32(ptr + 4, true),
        on: type === EVENT.NOTE_ON,
        channel: v.getInt16(ptr + 22, true),
        key: v.getInt16(ptr + 24, true),
        velocity: v.getFloat64(ptr + 32, true),
      });
    } else if (type === EVENT.MIDI) {
      const midi = [0, 1, 2].map((index) => v.getUint8(ptr + 18 + index));
      const status = midi[0] & 0xf0;
      if (status === 0x90 || status === 0x80) {
        this.notesOut.push({
          offset: v.getUint32(ptr + 4, true),
          on: status === 0x90 && midi[2] > 0,
          channel: midi[0] & 15,
          key: midi[1],
          velocity: midi[2] / 127,
        });
      } else {
        this.notesOut.push({ offset: v.getUint32(ptr + 4, true), midi });
      }
    }
  }

  // the note effect's output: sample exact on the sine, then to the page for the monitor and Web MIDI
  playNotesOut(left, right, time) {
    const events = this.notesOut.splice(0);
    if (left && right && this.playSine) {
      let position = 0;
      for (const event of events) {
        const offset = Math.min(QUANTUM, event.offset);
        if (offset > position) {
          this.sine.render(left, right, position, offset);
          position = offset;
        }
        if (event.key === undefined || event.key < 0) continue;
        if (event.on) this.sine.start(event.key, event.velocity);
        else this.sine.stop(event.key);
      }
      this.sine.render(left, right, position, QUANTUM);
    }
    if (events.length > 0) this.port.postMessage({ type: "notesOut", time: Number(time), events });
  }

  // A parameter set just before a save may still wait for process(), which does not run while the context is
  // suspended. Hand it to the plugin now so the saved state includes it; notes stay queued for their quantum.
  flushParamEvents() {
    if (!this.ready || !this.params) return false;
    const queued = this.events;
    // A ramp still running is saved at the value it moves to; `resumeRamps` puts the sound back where the ramp is once the state has been read.
    const targets = [...this.ramps].map(([id, ramp]) => ({ type: EVENT.PARAM_VALUE, id, value: ramp.to }));
    const params = [...queued.filter((event) => event.type === EVENT.PARAM_VALUE), ...targets];
    if (!params.length) return false;
    this.events = params;
    while (this.events.length) {
      this.writeEvents();
      this.fn(this.params + 20)(this.plugin, this.inEvents, this.outEvents);
      this.eventCount = 0;
    }
    this.events = queued.filter((event) => event.type !== EVENT.PARAM_VALUE);
    return true;
  }

  /** After a save that applied the targets of the running ramps: the next quantum starts from where each ramp is. */
  resumeRamps() {
    for (const id of this.ramps.keys()) this.events.push({ type: EVENT.PARAM_VALUE, id, value: this.paramValues.get(id) });
  }

  // Some plug-ins apply loaded state inside process(), which never runs on a context that is not rendering yet (an
  // offline render being prepared, or a suspended page). Give them silent quanta after a load. Audio output is discarded;
  // note output stays queued for the next real quantum. A plain save never does this: it would advance ringing tails.
  runSilentQuantum() {
    const v = this.view;
    this.eventCount = 0;
    v.setBigUint64(this.processPtr, this.steadyTime, true);
    v.setUint32(this.processPtr + 8, QUANTUM, true);
    for (const port of this.inputPorts) for (const channel of port.channels) new Float32Array(this.memory.buffer, channel, QUANTUM).fill(0);
    v.setUint32(this.processPtr + 24, this.inputPorts.length, true);
    v.setUint32(this.processPtr + 28, this.outputPorts.length, true);
    this.inProcess = true;
    this.fn(this.plugin + 36)(this.plugin, this.processPtr);
    this.inProcess = false;
    this.flushRequested = false;
    this.steadyTime += BigInt(QUANTUM);
    this.afterMainThreadCall();
  }

  settleLoadedState(buffer) {
    if (!this.ready || !this.state) return;
    const expected = new Uint8Array(buffer);
    for (let quantum = 0; quantum < STATE_SETTLE_QUANTA; quantum++) {
      if (quantum % 4 === 0) {
        const saved = this.saveState();
        if (saved && saved.byteLength === expected.length && new Uint8Array(saved).every((byte, index) => byte === expected[index])) return;
      }
      this.runSilentQuantum();
    }
  }

  // Between process calls: flush if the plugin asked (so its output events arrive even while the audio is
  // suspended), and run on_main_thread if requested.
  afterMainThreadCall() {
    if (!this.ready) return;
    if (this.flushRequested && this.params) {
      this.flushRequested = false;
      this.writeEvents();
      this.fn(this.params + 20)(this.plugin, this.inEvents, this.outEvents);
      this.eventCount = 0;
    }
    if (this.mainThreadRequested && this.honourCallbacks) {
      this.mainThreadRequested = false;
      this.fn(this.plugin + 44)(this.plugin);
    }
  }

  // ---------------------------------------------------------------------------------------------------------

  process(inputs, outputs) {
    if (this.disposed) return false;
    if (!this.ready) return true;
    try {
      const v = this.view;
      const end = currentTime + QUANTUM / sampleRate;
      const due = this.scheduled.filter((e) => e.when < end);
      this.scheduled = this.scheduled.filter((e) => e.when >= end);
      this.sentNow.clear();
      for (const e of due) {
        const offset = Math.max(0, Math.min(QUANTUM - 1, Math.round((e.when - currentTime) * sampleRate)));
        if (e.param === undefined) {
          this.events.push({ type: EVENT.MIDI, data: e.data, offset });
          continue;
        }
        // A timed parameter value replaces a ramp the parameter was in the middle of.
        this.ramps.delete(e.param);
        this.paramValues.set(e.param, e.value);
        this.events.push({ type: EVENT.PARAM_VALUE, id: e.param, value: e.value, offset });
        const sent = this.sentNow.get(e.param);
        if (sent) sent.push(e.value);
        else this.sentNow.set(e.param, [e.value]);
      }
      this.rampEvents();
      this.writeEvents();
      v.setBigUint64(this.processPtr, this.steadyTime, true);
      v.setUint32(this.processPtr + 8, QUANTUM, true);
      this.inputPorts.forEach((port, k) => {
        const source = inputs[k];
        port.channels.forEach((channel, ch) => {
          const target = new Float32Array(this.memory.buffer, channel, QUANTUM);
          if (source && source.length) target.set(source[Math.min(ch, source.length - 1)]);
          else target.fill(0);
        });
      });
      v.setUint32(this.processPtr + 24, this.inputPorts.length, true);
      v.setUint32(this.processPtr + 28, this.outputPorts.length, true);
      this.inProcess = true;
      this.fn(this.plugin + 36)(this.plugin, this.processPtr);
      this.inProcess = false;
      for (const e of due)
        if (e.param === undefined || e.last)
          this.port.postMessage({ type: "executed", id: e.id, when: e.when, data: e.data, lateMs: Math.max(0, currentTime - e.when) * 1000 });
      this.sentNow.clear();
      this.eventCount = 0;
      this.flushRequested = false;
      this.steadyTime += BigInt(QUANTUM);

      const out = outputs[0],
        main = this.outputPorts[0];
      if (main)
        for (let ch = 0; ch < out.length; ch++)
          out[ch].set(new Float32Array(this.memory.buffer, main.channels[Math.min(ch, main.channels.length - 1)], QUANTUM));
      if (this.noteEffect) this.playNotesOut(out[0], out[1] ?? out[0], this.steadyTime - BigInt(QUANTUM));

      if (this.mainThreadRequested && this.honourCallbacks) {
        this.mainThreadRequested = false;
        this.fn(this.plugin + 44)(this.plugin);
      }
    } catch (error) {
      this.inProcess = false;
      this.fail(error);
    }
    return true;
  }
}

registerProcessor("clap-host", ClapHost);
