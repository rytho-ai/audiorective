# One Engine, Four Faces

Start the beat and toggle a kick. Switch views with 1–4, press 5 to edit the same loop in all four views, or press 6 to remove every instrument view. The transport stays available.

- [engine.ts](engine.ts) makes one Clock, one StepSequencer and one PadBank. The sequencer owns all 64 step velocities. The clock schedules the hits ahead of time so loading a renderer has room to take time. A stall longer than the scheduling window can still interrupt playback.
- [Faces.tsx](Faces.tsx) keeps the engine above the removable panels. React renders the drum machine and provides the same accessible hit targets over each canvas. Every panel edits the actual sequencer steps.
- [views.ts](views.ts) shares hit positions and draws Orbit. [sculpture.ts](sculpture.ts) uses Three.js and [resonator.ts](resonator.ts) uses PlayCanvas. Each samples the clock for animation. No view triggers a drum on a frame or collision. The 3D views fall back to Orbit if WebGL initialization fails.

See the [sequencer guide](../../../../../docs/sequencer.md) for how edits refresh queued hits.

## Film controls

Press F for a clean stage or open the example with `?film`. Space toggles playback. Press T to start a tour on the audio clock. It spends two bars on each view, then shows the shared grid and removes the instrument panels. The beat continues. Press 1–6 for a manual cut, or F to return to the controls.
