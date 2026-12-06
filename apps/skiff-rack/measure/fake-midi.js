// A synthetic MIDIAccess for the page (no hardware here), the shape midi.md's "Test a controller without hardware" recipe describes.
// `fakeMidi.plug(name)` returns a device with `send(...bytes)`; `fakeMidi.access` is what `rack.player.open(access)` takes.
(() => {
  class FakeInput extends EventTarget {
    state = "connected";
    constructor(id, name) {
      super();
      this.id = id;
      this.name = name;
    }
    send(...bytes) {
      const e = new Event("midimessage");
      Object.defineProperties(e, { data: { value: new Uint8Array(bytes) }, timeStamp: { value: performance.now() } });
      this.dispatchEvent(e);
    }
  }
  class FakeAccess extends EventTarget {
    inputs = new Map();
    outputs = new Map();
    plug(name) {
      const d = new FakeInput("fake" + (this.inputs.size + 1), name);
      this.inputs.set(d.id, d);
      this.dispatchEvent(new Event("statechange"));
      return d;
    }
    unplug(d) {
      this.inputs.delete(d.id);
      d.state = "disconnected";
      this.dispatchEvent(new Event("statechange"));
    }
  }
  const access = new FakeAccess();
  window.fakeMidi = { access, plug: (n) => access.plug(n), unplug: (d) => access.unplug(d) };
  return "fakeMidi ready";
})();
