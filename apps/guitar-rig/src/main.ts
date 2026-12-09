import { createRig } from "./shell";

// A silent app: it wires only the shell, logs every event and fakes nothing audible.
// Implementers replace this file and add src/engine/.
const rig = createRig(document.getElementById("root")!);

for (const ev of ["chain", "bypass", "knob", "mic", "input", "pluck", "riff", "select"] as const) {
  rig.on(ev, (payload) => {
    console.log(`[rig] ${ev}`, payload);
  });
}

rig.setMeter("in", -Infinity);
rig.setMeter("out", -Infinity);
rig.setLatency({ input: null, processing: null, output: null });
rig.setInputStatus("尚未接上聲音引擎", "info");

// Handy for poking the shell from the devtools console and for the browser checks.
(window as unknown as { rig: typeof rig }).rig = rig;
