# @audiorective/daw

A small audio and MIDI project model with browser playback and save/open of `.dawproject` files. Reach for it when you are building a DAW-style editor, or when a tool needs to read and write projects in Node without any audio.

## Install

```sh
npm install @audiorective/daw @audiorective/core
```

## Example

```ts
import { Project } from "@audiorective/daw/project";
import { saveDawProject, openDawProject } from "@audiorective/daw/dawproject";

const project = new Project({ title: "Demo", bpm: 120, signature: [4, 4] });
project.addTrack("Keys", "midi");
project.addTrack("Mic", "audio");

const bytes = saveDawProject(project); // a .dawproject ZIP
const { project: reopened, warnings } = openDawProject(bytes);
project.dispose();
reopened.dispose();
```

## What's inside

- `/project`: `Project`, tracks, clips, tempo map and edits (Node or browser, no `AudioContext`).
- `/dawproject`: the `.dawproject` codec (Node or browser, no `AudioContext`).
- `/runtime`: `Workspace`, which plays a project through a caller-owned `AudioContext`.
- `/selection`: shared selection state; `/mcp`: agent tools for a workspace (see `@audiorective/mcp`).
- The root entry re-exports the four and adds `openWorkspace` and `saveWorkspace`.

## Docs

- [DAW guide](https://audiorective-showroom.vercel.app/docs/daw/)
- [DAWproject support](https://audiorective-showroom.vercel.app/docs/dawproject-support/)

Part of [audiorective](https://github.com/audiorective/audiorective).
