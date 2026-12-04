// A fake Web MIDI implementation for headless runs (no MIDI hardware): `navigator.requestMIDIAccess` resolves a
// MIDIAccess whose ports can be plugged and unplugged at will, and whose inputs can be sent raw messages.
// Injected before the page loads (addInitScript) or evaluated into a running page (agent-browser eval).
(() => {
  if (window.__fakeMidi) return;
  const inputs = new Map();
  const outputs = new Map();
  const access = Object.assign(new EventTarget(), { inputs, outputs, sysexEnabled: false });
  const state = { mode: "allow", requests: 0 };
  const port = (type, id, name, manufacturer) =>
    Object.assign(new EventTarget(), {
      id,
      name,
      manufacturer,
      type,
      state: "connected",
      connection: "open",
      open: async () => undefined,
      close: async () => undefined,
    });
  const announce = (p) => {
    const e = new Event("statechange");
    Object.defineProperty(e, "port", { value: p });
    access.dispatchEvent(e);
  };
  const fake = {
    state,
    /** "allow" | "deny" | "unsupported" */
    mode(m) {
      state.mode = m;
    },
    plug(type, id, name, manufacturer = "Fake Inc.") {
      const p = port(type, id, name, manufacturer);
      (type === "input" ? inputs : outputs).set(id, p);
      announce(p);
      return p;
    },
    unplug(id) {
      for (const map of [inputs, outputs]) {
        const p = map.get(id);
        if (!p) continue;
        map.delete(id);
        p.state = "disconnected";
        announce(p);
      }
    },
    send(id, bytes, timeStamp = performance.now()) {
      const p = inputs.get(id);
      if (!p) throw new Error(`no fake input ${id}`);
      const e = new Event("midimessage");
      Object.defineProperties(e, { data: { value: new Uint8Array(bytes) }, timeStamp: { value: timeStamp } });
      p.dispatchEvent(e);
    },
  };
  window.__fakeMidi = fake;
  const real = navigator.requestMIDIAccess;
  Object.defineProperty(navigator, "requestMIDIAccess", {
    configurable: true,
    value: async () => {
      state.requests++;
      if (state.mode === "deny") throw new DOMException("MIDI access denied", "NotAllowedError");
      return access;
    },
  });
  fake.restore = () => Object.defineProperty(navigator, "requestMIDIAccess", { configurable: true, value: real });
})();
