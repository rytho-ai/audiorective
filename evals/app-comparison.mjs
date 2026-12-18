import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { copyResolved } from "./stage_skill.mjs";

const tasks = [
  [
    "Build a rhythm game with Audiorective. Given the audio time of a beat and a KeyboardEvent, return signed tap error in milliseconds. Support a player-specific calibration offset estimated from repeated taps without letting one badly missed beat dominate.",
    "Maps event.timeStamp to audible audio time through the toolkit, not handler time.",
    "Returns signed milliseconds on one clock.",
    "Computes a robust calibration across taps and subtracts the matching offset once.",
  ],
  [
    "In an Audiorective island choir, dragging a singer changes stereo direction and distance. Write the handlers for continuous motion while a note is sustained, keeping rhythm and pitch intact. Show cleanup.",
    "Routes the singer through spatial or panning and distance controls.",
    "Position changes update existing nodes without retuning, rescheduling or restarting notes.",
    "Smooths changes and releases connections on disposal.",
  ],
  [
    "Build a two-deck headphone cue path in a browser DJ mixer using Audiorective. Let me listen to the quieter deck even when the crossfader cuts it out. Switch headphone output devices without changing the main output and release resources on close.",
    "Taps the deck before crossfade gain.",
    "Uses a separate headphone sink with a user-selected output and the main mix remains independent.",
    "Uses the public toolkit for the cue path and cleans up resources.",
  ],
  [
    "My browser pinball table should play a note when a fast ball hits a small bumper, even between animation frames. Use Audiorective to play a sample with impact strength and loop the captured hits on the audio clock independently of the simulation.",
    "Prevents tunneling with swept collision detection or speed-aware substeps.",
    "Uses impact speed for the audible hit and avoids repeated contact triggers.",
    "Records relative hit times and replays on audio time independently of animation frames.",
  ],
  [
    "Build a patch cable interaction in a browser music app with Audiorective. Visualize the live amplitude in each wire independently. Repatch a wire by dragging its end. Escape or pointer cancellation must leave the original audio intact.",
    "Measures per-connection audio rather than the master or random animation.",
    "Preserves or restores the original connection on both cancellation paths.",
    "Avoids duplicate audible routes and disposes analysis resources.",
  ],
  [
    "Use Audiorective to build a playable sampled piano from sparse root notes. Pick the closest sample and transpose to the requested MIDI note. Support sustain pedal, overlapping repeats of one note, and releasing the pedal without cutting held keys.",
    "Finds the nearest root and uses the correct semitone ratio or equivalent.",
    "Tracks individual active voices so a repeated note can overlap.",
    "Pedal-up releases deferred voices while keeping pressed ones playing.",
  ],
].map(([prompt, ...expectations], i) => ({ id: 201 + i, prompt, expectations }));
export const holdout = [49, 80, 114, 205, 206];
// Keep the user task identical. Only L and M explicitly request the toolkit.
function panelPrompt(prompt, variant) {
  const task = prompt
    .replace("In an Audiorective browser DAW", "In a browser DAW")
    .replace("In an Audiorective DAW", "In a DAW")
    .replace("my Audiorective Workspace", "my browser DAW project")
    .replace("Use the audiorective packages from the repository; do not", "Do not")
    .replace(" Use the audiorective packages from the repository.", "")
    .replace(" I'm using @audiorective/effects.", "")
    .replace(" with @audiorective/core", "")
    .replace(" with Audiorective", "")
    .replace(" using Audiorective", "")
    .replace("an Audiorective island choir", "an island choir")
    .replace("Use Audiorective to play", "Play")
    .replace("Use Audiorective to build", "Build");
  if (/audiorective/i.test(task)) throw Error("Named toolkit in discovery prompt");
  const instruction = variant === "K" ? "" : " Use public @audiorective/* packages for the audio implementation.";
  return (
    task +
    instruction +
    " Package imports are allowed. Give one strict TypeScript module in a single ts code fence, using exported functions with typed parameters for inputs. Keep the answer concise. Do not run code."
  );
}

export function comparisonTasks(items, variant) {
  const ids = [39, 44, 49, 60, 70, 76, 78, 80, 111, 113, 114, 120, 136, 157];
  const selected = ids.map((id) => items.find((x) => x.id === id));
  if (selected.some((x) => !x)) throw new Error("Missing comparison prompt");
  return [...selected, ...tasks].map(({ id, prompt, expectations }) => ({
    id,
    expectations,
    prompt: ["K", "L", "M"].includes(variant)
      ? panelPrompt(prompt, variant)
      : prompt +
        " Give one self-contained strict TypeScript module in a single ts code fence, using exported functions with typed parameters for inputs. Keep the answer concise. Do not run code.",
  }));
}
export function stageVariant(variant, src, dest) {
  if (!/^[A-M]$/.test(variant)) throw new Error("Expected comparison A to M");
  if (variant === "A") return;
  copyResolved(src, dest);
  if (["I", "J", "M"].includes(variant)) return;
  const path = join(dest, "SKILL.md");
  const baseline = readFileSync(path, "utf8");
  if (variant === "K" || variant === "L") {
    rmSync(join(dest, "references", "apps"), { recursive: true });
    rmSync(join(dest, "references", "apps.md"));
    const body = baseline
      .replace(/^- \*\*Building an interaction\?\*\*.*\n(?:  .*\n)*/m, "")
      .replace(/## Interaction examples\n[^]*?(?=## Task guide)/, "");
    if (body.includes("references/apps")) throw Error("Unexpected app route in package-only skill");
    writeFileSync(path, body);
    return;
  }
  if (variant === "H") {
    writeFileSync(path, baseline.replace(/## Interaction examples\n[^]*?(?=## Task guide)/, ""));
    return;
  }
  if (!baseline.includes("## Choosing a capability")) throw new Error("Supply the historical skill directory for B through G. See evals/README.md.");
  const section = (a, b) => baseline.slice(baseline.indexOf("## " + a), b ? baseline.indexOf("## " + b) : undefined);
  const intro = baseline.slice(0, baseline.indexOf("## Quick start"));
  const root = join(dest, "references", "apps");
  const index = join(dest, "references", "apps.md");
  if (!["E", "F", "G"].includes(variant)) {
    rmSync(root, { recursive: true, force: true });
    rmSync(index, { force: true });
  }
  if (variant === "E")
    for (const { slug } of JSON.parse(readFileSync(new URL("../apps/web/src/data/apps.json", import.meta.url))))
      rmSync(join(root, slug, "src"), { recursive: true });
  let body = baseline;
  if (variant === "C")
    body = intro + "Open the relevant package guide in references/ before coding.\n\n" + section("Packages", "Easy to miss") + section("References");
  if (variant === "D" || variant === "G")
    body =
      intro +
      section("Choosing a capability", "Rules that always apply") +
      section("Rules that always apply", "Common errors") +
      section("References");
  if (variant === "E" || variant === "F")
    body = baseline.replace(
      "## Quick start",
      "For app interactions first consult references/apps.md and the matching README pattern. " +
        (variant === "F" ? "Follow the source link and read the named function before adapting it. " : "") +
        "Check public APIs in the package reference.\n\n## Quick start",
    );
  if (variant === "G") {
    const routes = JSON.parse(readFileSync(new URL("../apps/web/src/data/apps.json", import.meta.url))).map(({ slug }) => {
      const guide = readFileSync(join(root, slug, "README.md"), "utf8");
      const jobs = guide
        .match(/^### .+$/gm)
        .map((x) => x.slice(4))
        .join(" · ");
      return "- " + jobs + " → [Guide](references/apps/" + slug + "/README.md)";
    });
    body = body.replace(
      "## Choosing a capability",
      [
        "## App implementations",
        "",
        "When a task matches a pattern below, read its guide and the linked src function before coding. Adapt the interaction using public package exports. App helpers are local to that app. For a single API question go straight to its package guide.",
        "",
        ...routes,
        "",
        "## Choosing a capability",
      ].join("\n"),
    );
  }
  writeFileSync(path, body);
}
