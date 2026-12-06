// P4 MIDI check against a synthetic MIDIAccess: notes, pitch bend, mod wheel, CC A / CC B, sustain pedal, the toolbar light, hot-unplug.
// Run in the page after `setup-poly.js` and `fake-midi.js`; returns a JSON string with every reading.
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const { engine, store, player } = window.rack;
  const kb = engine.modules.get("m1");
  const ctx = engine.ctx;
  // read what a jack carries: a test analyser on it (a harness node, outside any processor)
  const probe = (jack) => {
    const a = new AnalyserNode(ctx, { fftSize: 256 });
    kb.outJacks[jack].connect(a);
    return () => {
      const b = new Float32Array(256);
      a.getFloatTimeDomainData(b);
      return +b[255].toFixed(4);
    };
  };
  const bend = probe("bend"),
    mod = probe("mod"),
    cca = probe("cca"),
    ccb = probe("ccb");
  const dev = fakeMidi.plug("Synthetic Keyboard");
  await player.open(fakeMidi.access);
  await wait(100);
  const out = {};
  out.inputs = player.inputs;
  out.dot = {
    connected: document.querySelector("#tb-midi").dataset.connected,
    bg: getComputedStyle(document.querySelector("#tb-midi")).backgroundColor,
    title: document.querySelector("#tb-midi").title,
  };
  dev.send(0x90, 60, 100);
  dev.send(0x90, 64, 80);
  dev.send(0x90, 67, 60);
  await wait(150);
  out.notesHeld = {
    mask: kb.gatedMask,
    notes: kb
      .voiceStates()
      .slice(0, 4)
      .map((v) => v.note),
    strip: document.querySelector("#ks-voices").textContent,
  };
  out.velVoice0 = probe("vel")();
  dev.send(0xe0, 127, 127); // full bend up
  dev.send(0xb0, 1, 127); // mod wheel
  dev.send(0xb0, 74, 127); // CC A default number
  dev.send(0xb0, 71, 64); // CC B default number
  await wait(150);
  out.up = { bend: bend(), expectBend: +(((2 / 12) * 0.2 * (16383 - 8192)) / 8192).toFixed(4), mod: mod(), cca: cca(), ccb: ccb() };
  dev.send(0xe0, 0, 0); // full bend down
  dev.send(0xb0, 1, 0);
  await wait(150);
  out.down = { bend: bend(), mod: mod() };
  // CC A follows another number once chosen (the same command a jack menu sends)
  store.dispatch({ type: "setValue", module: "m1", param: "cca", value: 20 });
  dev.send(0xb0, 74, 0);
  dev.send(0xb0, 20, 127);
  await wait(150);
  out.rebind = { cca: cca(), number: store.value("m1", "cca") };
  // sustain: note 60 released with the pedal down keeps its gate
  dev.send(0xb0, 64, 127);
  dev.send(0x80, 60, 0);
  await wait(100);
  out.sustainHolds = kb.gatedMask;
  dev.send(0xb0, 64, 0);
  await wait(100);
  out.afterPedalUp = kb.gatedMask;
  dev.send(0x80, 64, 0);
  dev.send(0x80, 67, 0);
  await wait(100);
  out.allOff = kb.gatedMask;
  window.__dev = dev;
  return JSON.stringify(out);
})();
