#!/usr/bin/env node
// Architecture check: fails when a package's source breaks the layering rules
// documented in AGENTS.md. Pure Node, no dependencies.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCOPE = "@audiorective/";

// ---------------------------------------------------------------- rule data

/**
 * The headless capability packages: each imports only `@audiorective/core*`. `entry` is the module its root export
 * builds from; `helpers` maps a module to the relative targets it may import (`dir/*` = whole dir). Anything else
 * under `src/` is unclassified.
 */
const CAPABILITIES = {
  player: {
    entry: "index.ts",
    helpers: {
      "index.ts": ["WavePlayer.ts", "LivePlayer.ts", "stretch-types.ts"],
      "WavePlayer.ts": ["source.ts"],
      "LivePlayer.ts": ["stretch-types.ts"],
    },
    private: ["WavePlayer.ts", "LivePlayer.ts", "stretch-types.ts", "source.ts"],
  },
  recorder: {
    entry: "AudioRecorder.ts",
    helpers: { "AudioRecorder.ts": ["recording/*", "MicrophoneInput.ts", "placement.ts"] },
    private: ["recording/*", "MicrophoneInput.ts", "placement.ts"],
  },
  samples: { entry: "SampleLibrary.ts", helpers: {}, private: [] },
  pads: { entry: "PadBank.ts", helpers: {}, private: [] },
  analysis: {
    entry: "index.ts",
    // The category entries (`@audiorective/analysis/onsets`, `/beats`, `/key`, `/loudness`, `/tags`, `/chords`, `/pitch`, `/live`, `/dsp`) are further public entries; each may
    // import the root and its own helpers. The socket lives in private modules the root re-exports, so a helper never imports the root.
    extraEntries: ["onsets.ts", "beats.ts", "key.ts", "loudness.ts", "tags.ts", "chords.ts", "pitch.ts", "live.ts", "dsp.ts"],
    helpers: {
      "index.ts": ["socket.ts", "kinds.ts", "catalog.ts", "define.ts", "create.ts", "compose.ts", "generic-tags.ts"],
      // `createAnalyzer` reaches the category entries only through dynamic `import()` (so the root loads no model code) and type imports.
      "create.ts": ["socket.ts", "define.ts", "catalog.ts", "onsets.ts", "beats.ts", "key.ts", "loudness.ts", "tags.ts", "chords.ts", "pitch.ts"],
      "compose.ts": ["socket.ts"],
      "generic-tags.ts": ["socket.ts"],
      // The kinds registry: the gates of the built-in kinds and the gate context sit below it, the errors below those; the types they check are imports of `socket.ts` (type imports only).
      "socket.ts": ["errors.ts", "gate-context.ts", "kinds.ts", "builtin-gates.ts"],
      "errors.ts": ["socket.ts"],
      "gate-context.ts": ["errors.ts", "socket.ts"],
      "builtin-gates.ts": ["errors.ts", "gate-context.ts", "socket.ts"],
      "kinds.ts": ["builtin-gates.ts", "errors.ts", "gate-context.ts", "socket.ts"],
      // `create.ts` and `define.ts` are type imports (the id and factory types); the registry itself imports no value from them.
      "catalog.ts": ["socket.ts", "kinds.ts", "create.ts", "define.ts"],
      "define.ts": ["socket.ts", "kinds.ts", "catalog.ts", "prepare.ts", "queue.ts", "pitch.ts"],
      "fetch-verified.ts": ["socket.ts"],
      "dsp-key.ts": ["spectral.ts"],
      "onsets.ts": ["index.ts", "catalog.ts", "model-analyzer.ts", "madmom.ts", "vendor/openmirlab/ddc-onset/*"],
      "beats.ts": ["index.ts", "catalog.ts", "grid.ts", "beat-this/*", "model-analyzer.ts", "madmom.ts", "vendor/openmirlab/beat-this/*"],
      "key.ts": [
        "index.ts",
        "catalog.ts",
        "socket.ts",
        "dsp-key.ts",
        "model-analyzer.ts",
        "madmom.ts",
        "vendor/openmirlab/skey/*",
        "vendor/openmirlab/madmom/*",
      ],
      "loudness.ts": ["index.ts", "catalog.ts", "socket.ts", "bs1770.ts"],
      "tags.ts": ["index.ts", "catalog.ts", "model-analyzer.ts", "vendor/openmirlab/efficientat/*"],
      // `vendor/openmirlab/lv-chordia/*` includes its generated Soxr loader (`assets/soxr-factory.mjs`), reached through a dynamic `import()`.
      "chords.ts": ["index.ts", "catalog.ts", "model-analyzer.ts", "madmom.ts", "chord-label.ts", "vendor/openmirlab/lv-chordia/*"],
      // The four madmom adapters (each in its category entry) share this helper: the licence acknowledgement, the instance and the failure mapping. It reads the vendored madmom entry and the private modules below it.
      "madmom.ts": ["define.ts", "socket.ts", "errors.ts", "model-analyzer.ts", "vendor/openmirlab/madmom/*"],
      "pitch.ts": ["index.ts", "catalog.ts", "dsp-pitch.ts"],
      "dsp-pitch.ts": ["spectral.ts"],
      "live.ts": ["live-analyzer.ts", "live-loudness.ts", "live-pitch.ts"],
      "live-pitch.ts": ["dsp-pitch.ts", "live-pitch.worklet.ts"],
      "dsp.ts": ["spectral.ts", "prepare.ts", "fetch-verified.ts", "queue.ts"],
      "live-loudness.ts": ["bs1770.ts", "live-loudness.worklet.ts"],
    },
    private: [
      "socket.ts",
      "errors.ts",
      "gate-context.ts",
      "builtin-gates.ts",
      "kinds.ts",
      "catalog.ts",
      "define.ts",
      "create.ts",
      "compose.ts",
      "generic-tags.ts",
      "prepare.ts",
      "queue.ts",
      "fetch-verified.ts",
      "live-analyzer.ts",
      "live-loudness.ts",
      "live-loudness.worklet.ts",
      "live-pitch.ts",
      "live-pitch.worklet.ts",
      "dsp-pitch.ts",
      "bs1770.ts",
      "spectral.ts",
      "grid.ts",
      "dsp-key.ts",
      "chord-label.ts",
      "beat-this/*",
      "model-analyzer.ts",
      "madmom.ts",
      // OpenMIRLab inference entries, vendored unmodified (see each folder's PROVENANCE.md); reachable only from their adapter entry.
      "vendor/openmirlab/*",
    ],
  },
  sequencer: {
    entry: "StepSequencer.ts",
    helpers: { "StepSequencer.ts": ["notation.ts", "sounds.ts"], "sounds.ts": ["notation.ts"] },
    private: ["notation.ts", "sounds.ts"],
  },
  launcher: { entry: "ClipLauncher.ts", helpers: { "ClipLauncher.ts": ["types.ts", "stretch.ts"] }, private: ["types.ts", "stretch.ts"] },
};

/** Packages that may import `@audiorective/core*` and nothing else of ours. */
const CORE_ONLY = ["clock", "midi", "host", "effects", "devtools", "synth", "rack", "react", "threejs", "playcanvas", ...Object.keys(CAPABILITIES)];

const DAW_PROJECT = [
  "project.ts",
  "model.ts",
  "effect-preset.ts",
  "device-parameters.ts",
  "generator.ts",
  "rack-patch.ts",
  "sidechain.ts",
  "modulation.ts",
  "media.ts",
  "clip-time-map.ts",
  "clip-warp.ts",
  "warp-from-beats.ts",
  "varispeed.ts",
  "clip-loop.ts",
  "tempo-map.ts",
  "tuning.ts",
  "track-sampler.ts",
  "meter-map.ts",
  "midi-file.ts",
  "clip-events.ts",
  "clip-envelope.ts",
  "controller-lane.ts",
  "project-persistence.ts",
  "extensions.ts",
  "project-edits.ts",
  "ripple-delete.ts",
  "selection.ts",
  "session.ts",
  "session-state.ts",
];
const DAW_CODEC = ["dawproject.ts"];
const DAW_INTERNAL = ["internal/*"];
const DAW_RUNTIME = [
  "runtime.ts",
  "runtime-entry.ts",
  "audio-fallback.ts",
  "mix-range.ts",
  "render-session.ts",
  "exchange.ts",
  "offline-render.ts",
  "level-meters.ts",
  "arrangement-loop.ts",
  "opfs-media.ts",
  "audio-track-session.ts",
  "mixer-routing.ts",
  "mixer-latency.ts",
  "schedule-clip-envelope.ts",
  "track-runtime.ts",
  "width-path.ts",
  "clip-scheduler.ts",
  "midi-sink.ts",
  "live-notes.ts",
  "stored-sampler.ts",
  "mixer.ts",
  "audition.ts",
  "clip-stretch.ts",
  "warp-playback.ts",
  "take-placement.ts",
  "track-reconcile.ts",
  "track-effects.ts",
  "rack-runtime.ts",
  "modulation-runtime.ts",
  "module-effect.ts",
  "device-parameter-link.ts",
  "lane-targets.ts",
  "gesture.ts",
  "generator-playback.ts",
  "effect-macro.ts",
  "project-lookup.ts",
  "session-notes.ts",
  "song-parser.ts",
  "pitch-filter.ts",
  "workspace-warning.ts",
];
const DAW_ROOT = ["index.ts", "compose.ts"];
/** The score entry (`@audiorective/daw/score`): the notation rules of `@audiorective/score` applied to a Project. It sits beside the runtime and never touches the audio graph. */
const DAW_SCORE = ["score/*"];
/**
 * The capability packages `daw/runtime` may import (layer 3 may import capability modules), each with the reason it is there. A new edge needs a line here.
 * `@audiorective/core*` is always allowed.
 */
const DAW_RUNTIME_CAPABILITIES = {
  clock: "transport and tempo",
  effects: "effect chains, channel strips and offline stretch",
  host: "WebCLAP plug-ins",
  launcher: "session clip launching",
  midi: "note data and take recording",
  player: "range playback",
  recorder: "take capture",
  analysis: "render results carry the loudness measurement (`measureLoudness`) of the analysis package",
  rack: "a track's patch: a rack insert and a patch instrument are hosted `createRack` racks",
};

/** The mcp entry: tools over a live Workspace. It sits beside the runtime and may also use the root's `saveWorkspace`. */
const DAW_MCP = ["mcp.ts", "mcp-policy.ts"];

/**
 * Packages that take no `@audiorective/*` package at runtime: `mcp` (a Node server and its browser-safe page entry) and `score`
 * (notation rules as pure functions of plain data; `daw/score` is where they meet a Project).
 */
const STANDALONE = ["mcp", "score"];

/** The mcp package's browser-safe entry: `@audiorective/mcp/page` its param-tools file and the protocol file it shares with the server. They import nothing else. */
const MCP_PAGE = ["page.ts", "param-tools.ts", "protocol.ts"];

const MCP_EXTERNAL = ["@audiorective/core", "@toon-format/toon"];

const PROJECT_EXTERNAL = ["@audiorective/core", "@audiorective/midi", "@audiorective/effects/equalizer-bands", "@audiorective/rack"];
const CODEC_EXTERNAL = [...PROJECT_EXTERNAL, "fflate", "@xmldom/xmldom"];

// ---------------------------------------------------------------- parsing

/** Blank out comments, keeping newlines so line numbers survive. */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/^[ \t]*\/\/.*$/gm, (m) => " ".repeat(m.length));
}

const STATIC_RE = /\b(import|export)\s+(type\s+)?((?:[\w$]+\s*,\s*)?(?:\{[^}]*\}|\*\s*as\s+[\w$]+|[\w$]+|\*)\s*from\s*)?(["'])([^"'\n]+)\4/g;
const DYNAMIC_RE = /\bimport\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g;

/** @returns {{specifier: string, line: number, typeOnly: boolean}[]} */
export function parseImports(source) {
  const src = stripComments(source);
  const out = [];
  const lineAt = (idx) => src.slice(0, idx).split("\n").length;
  for (const m of src.matchAll(STATIC_RE)) {
    const clause = m[3] ?? "";
    const braces = clause.match(/\{([^}]*)\}/);
    const items = braces
      ? braces[1]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
    const allInlineType = items.length > 0 && !/^[\w$]+\s*,/.test(clause) && items.every((s) => /^type\s/.test(s));
    out.push({ specifier: m[5], line: lineAt(m.index), typeOnly: Boolean(m[2]) || allInlineType });
  }
  for (const m of src.matchAll(DYNAMIC_RE)) {
    out.push({ specifier: m[2], line: lineAt(m.index), typeOnly: false });
  }
  return out.sort((a, b) => a.line - b.line);
}

// ---------------------------------------------------------------- helpers

const isRelative = (s) => s.startsWith("./") || s.startsWith("../");
const isScoped = (s) => s.startsWith(SCOPE);
const pkgOf = (s) => s.slice(SCOPE.length).split("/")[0];
/** `@audiorective/core/peaks` is within `@audiorective/core`. */
const within = (spec, base) => spec === base || spec.startsWith(base + "/");
const matchesAny = (spec, list) => list.some((b) => within(spec, b));
const stripExt = (p) => p.replace(/\.(d\.)?(tsx?|jsx?|mjs|cjs)$/, "");

/** Does a src-relative path match a pattern (`a/b.ts` exact, `dir/*` whole dir)? */
function matchPattern(path, pattern) {
  if (pattern.endsWith("/*")) return path.startsWith(pattern.slice(0, -1));
  return path === pattern;
}
const inGroup = (path, group) => group.some((p) => matchPattern(path, p));

/** Resolve a relative specifier to a src-relative file path (with extension), or null if unresolvable. */
function resolveRelative(fromRel, spec, srcFiles) {
  const base = posix.normalize(posix.join(posix.dirname(fromRel), spec));
  const stem = stripExt(base);
  for (const cand of [base, `${stem}.ts`, `${stem}.tsx`, `${stem}.js`, `${base}/index.ts`, `${base}/index.tsx`, `${base}/index.js`]) {
    if (srcFiles.has(cand)) return cand;
  }
  return null;
}

// ---------------------------------------------------------------- core check

/**
 * @param {{ files: Record<string, string>, manifests: Record<string, { dependencies?: Record<string,string>, peerDependencies?: Record<string,string> }> }} input
 *   files: `packages/<pkg>/src/<path>` -> source text. manifests: `<pkg>` -> package.json contents.
 * @returns {{ file: string, line: number, specifier: string, rule: string }[]}
 */
/** Ways an app times repeating sound by hand. They match the text, so a loop in a draw function that calls a voice is not seen. */
const OWN_TIMING = {
  "look-ahead loop": /\bwhile\s*\([^;{}]*<=?\s*[\w.]*\bcurrentTime\s*\+/g,
  "time of the next note": /\b(?:[\w$]+\.)?(?:_?next\w*|due)\s*(?:\+=|=\s*(?:Math\.\w+\()?[\w.$]*\b(?:now|currentTime|t)\s*\+)/gi,
  "page timer":
    /\bsetInterval\s*\(\s*(?:\(\)\s*=>\s*\{?\s*(?:if\s*\([^)]*\)\s*)?)?(?:this\.)?_?(?:schedule\w*|sequence\w*|advance|next\w*|step\w*|play\w*|repeat\w*|beat\w*|grains?|pluck\w*|strum\w*)\b/g,
};
const BIRD = "bird phrases of random length: no tempo, position or pattern to share";
/** Files where one of them is right, with the reason. Everything else that repeats in time goes on a `Clock`. */
const OWN_TIMING_ALLOWED = {
  "apps/earshot-gallery/src/engine/processors.ts": { "look-ahead loop": BIRD, "time of the next note": BIRD, "page timer": BIRD },
  "apps/singing-garden/src/main.js": { "time of the next note": "the season changes every 12 seconds, on no beat" },
  "apps/mochi/src/grain.ts": { "time of the next note": "the grains of one held note, counted in samples inside a dsp() kernel" },
  "apps/dj-booth/src/features/mcp/tools.ts": { "page timer": "moves the crossfader over a few bars and plays no note" },
};

export function checkLayers({ files, manifests }) {
  const violations = [];
  const used = {}; // pkg -> Set of scoped package names imported
  const byPkg = {};
  for (const [file, content] of Object.entries(files)) {
    // Apps never import an `@audiorective/<pkg>/internal` entry: those are for sibling packages only.
    if (file.startsWith("apps/")) {
      const code = stripComments(content);
      for (const [kind, pattern] of Object.entries(OWN_TIMING)) {
        if (OWN_TIMING_ALLOWED[file]?.[kind]) continue;
        for (const match of code.matchAll(pattern))
          violations.push({
            file,
            line: content.slice(0, match.index).split("\n").length,
            specifier: match[0],
            rule: `apps schedule repeating sound with @audiorective/clock, not their own ${kind} (docs/clock.md, Run your own code on every step)`,
          });
      }
      for (const imp of parseImports(content)) {
        if (isScoped(imp.specifier) && imp.specifier.split("/")[2] === "internal")
          violations.push({
            file,
            line: imp.line,
            specifier: imp.specifier,
            rule: "apps must not import an /internal entry (for sibling @audiorective packages only)",
          });
      }
      continue;
    }
    const m = file.match(/^packages\/([^/]+)\/src\/(.+)$/);
    if (!m) continue;
    (byPkg[m[1]] ??= new Map()).set(m[2], { file, content });
  }

  for (const [pkg, srcMap] of Object.entries(byPkg)) {
    const srcFiles = new Set(srcMap.keys());
    used[pkg] = new Set();
    for (const [rel, { file, content }] of srcMap) {
      const v = (imp, rule) => violations.push({ file, line: imp.line, specifier: imp.specifier, rule });
      for (const imp of parseImports(content)) {
        const spec = imp.specifier;
        if (isScoped(spec) && pkgOf(spec) !== pkg) used[pkg].add(SCOPE + pkgOf(spec));
        const target = isRelative(spec) ? resolveRelative(rel, spec, srcFiles) : null;

        if (pkg === "core") {
          if (isScoped(spec)) v(imp, "core imports no @audiorective/* package");
        } else if (CORE_ONLY.includes(pkg)) {
          if (isScoped(spec) && pkgOf(spec) !== pkg && !within(spec, "@audiorective/core")) v(imp, `${pkg} may import only @audiorective/core*`);
          if (CAPABILITIES[pkg]) checkCapabilityRelative(pkg, rel, imp, target, v);
        } else if (STANDALONE.includes(pkg)) {
          if (isScoped(spec) && pkgOf(spec) !== pkg) v(imp, `${pkg} imports no @audiorective/* package`);
          if (pkg === "mcp" && inGroup(rel, MCP_PAGE) && !(isRelative(spec) && target !== null && inGroup(target, MCP_PAGE)))
            v(
              imp,
              "mcp page entry files (page.ts, param-tools.ts, protocol.ts) may import only each other: no ws, MCP SDK or node:* in a browser entry",
            );
        } else if (pkg === "widgets") {
          checkWidgets(imp, v);
        } else if (pkg === "daw") {
          checkDaw(rel, imp, target, v);
        }
      }
      if (
        CAPABILITIES[pkg] &&
        rel !== CAPABILITIES[pkg].entry &&
        !CAPABILITIES[pkg].extraEntries?.includes(rel) &&
        !inGroup(rel, CAPABILITIES[pkg].private)
      ) {
        violations.push({
          file,
          line: 1,
          specifier: "",
          rule: `unclassified ${pkg} file: add it to its entry or private helpers in CAPABILITIES in scripts/check-layers.mjs`,
        });
      }
      if (pkg === "daw" && !dawGroup(rel)) {
        violations.push({
          file,
          line: 1,
          specifier: "",
          rule: "unclassified daw file: place it in a group in scripts/check-layers.mjs",
        });
      }
    }
  }

  // Rule 6: declared vs used @audiorective/* dependencies.
  for (const [pkg, usedSet] of Object.entries(used)) {
    const manifest = manifests[pkg];
    if (!manifest) continue;
    const declared = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})].filter(isScoped));
    const manifestFile = `packages/${pkg}/package.json`;
    for (const name of [...usedSet].sort()) {
      if (!declared.has(name))
        violations.push({
          file: manifestFile,
          line: 1,
          specifier: name,
          rule: "imported by src but missing from dependencies/peerDependencies",
        });
    }
    for (const name of [...declared].sort()) {
      if (!usedSet.has(name))
        violations.push({
          file: manifestFile,
          line: 1,
          specifier: name,
          rule: "declared in dependencies/peerDependencies but never imported by src",
        });
    }
  }
  return violations;
}

function checkCapabilityRelative(pkg, rel, imp, target, v) {
  const spec = imp.specifier;
  if (!isRelative(spec)) return;
  const { entry, helpers, private: priv } = CAPABILITIES[pkg];
  const resolved = target ?? posix.normalize(posix.join(posix.dirname(rel), spec));
  // Helpers may import siblings within their own directory group (e.g. recording/*).
  const sameDirHelper = inGroup(rel, priv) && rel.includes("/") && resolved.startsWith(posix.dirname(rel) + "/");
  if (sameDirHelper || inGroup(resolved, helpers[rel] ?? [])) return;
  v(
    imp,
    resolved === entry || stripExt(resolved) === stripExt(entry)
      ? `${pkg} helpers must not import the package entry`
      : `${pkg} relative imports are limited to the module's allowlisted private helpers`,
  );
}

function checkWidgets(imp, v) {
  const spec = imp.specifier;
  if (!isScoped(spec)) return;
  if (within(spec, "@audiorective/core") || within(spec, "@audiorective/midi")) return;
  if (within(spec, "@audiorective/player")) {
    if (spec !== "@audiorective/player") v(imp, "widgets may import only @audiorective/player (type-only)");
    else if (!imp.typeOnly) v(imp, "widgets must import @audiorective/player as `import type`");
    return;
  }
  if (within(spec, "@audiorective/daw")) v(imp, "widgets never import @audiorective/daw");
  else v(imp, "widgets may import only core*, midi and type-only @audiorective/player");
}

function dawGroup(rel) {
  if (inGroup(rel, DAW_PROJECT)) return "project";
  if (inGroup(rel, DAW_CODEC)) return "codec";
  if (inGroup(rel, DAW_INTERNAL)) return "internal";
  if (inGroup(rel, DAW_RUNTIME)) return "runtime";
  if (inGroup(rel, DAW_ROOT)) return "root";
  if (inGroup(rel, DAW_MCP)) return "mcp";
  if (inGroup(rel, DAW_SCORE)) return "score";
  return null;
}

function checkDaw(rel, imp, target, v) {
  const spec = imp.specifier;
  const group = dawGroup(rel);
  if (!group) return;
  if (isScoped(spec) && within(spec, "@audiorective/widgets")) {
    v(imp, "daw never imports @audiorective/widgets");
    return;
  }
  const targetGroup = target ? dawGroup(target) : null;
  if (isRelative(spec) && !target) {
    v(imp, "unresolvable relative import");
    return;
  }
  switch (group) {
    case "project":
      if (isRelative(spec)) {
        if (targetGroup !== "project") v(imp, "daw project files may import only other project files");
      } else if (!matchesAny(spec, PROJECT_EXTERNAL)) {
        v(imp, "daw project files may import only core*, midi, effects/equalizer-bands and each other");
      }
      break;
    case "codec":
    case "internal":
      if (isRelative(spec)) {
        const ok = targetGroup === "project" || targetGroup === "internal";
        if (!ok) v(imp, `daw ${group} files may import only project files and internal/*`);
      } else if (!matchesAny(spec, CODEC_EXTERNAL)) {
        v(imp, `daw ${group} files may import only core*, midi, effects/equalizer-bands, fflate and @xmldom/xmldom`);
      }
      break;
    case "runtime":
      if (isRelative(spec) && targetGroup === "codec") v(imp, "daw runtime files must not import the DAWproject codec");
      if (isRelative(spec) && targetGroup === "root") v(imp, "daw runtime files must not import the root composition");
      if (isScoped(spec) && within(spec, "@audiorective/daw")) v(imp, "daw runtime files must not import the daw package entries");
      if (
        isScoped(spec) &&
        !within(spec, "@audiorective/core") &&
        !within(spec, "@audiorective/daw") &&
        !Object.hasOwn(DAW_RUNTIME_CAPABILITIES, pkgOf(spec))
      )
        v(imp, "daw runtime files may import only core* and the capability packages listed in DAW_RUNTIME_CAPABILITIES");
      break;
    case "mcp":
      if (isRelative(spec) && targetGroup === "codec") v(imp, "daw mcp files must not import the DAWproject codec");
      if (isScoped(spec) && within(spec, "@audiorective/daw")) v(imp, "daw mcp files must not import the daw package entries");
      if (!isRelative(spec) && !matchesAny(spec, MCP_EXTERNAL)) v(imp, "daw mcp files may import only core*, @toon-format/toon and other daw files");
      break;
    case "score":
      if (isRelative(spec) && targetGroup !== "project" && targetGroup !== "score")
        v(imp, "daw score files may import only project files and each other");
      if (isScoped(spec) && !within(spec, "@audiorective/core") && !within(spec, "@audiorective/score"))
        v(imp, "daw score files may import only core* and @audiorective/score* (the rules; never the runtime, codec, mcp or another package)");
      break;
    case "root":
      break;
  }
}

// ---------------------------------------------------------------- filesystem

const SKIP_DIRS = new Set(["node_modules", "dist", "tests", "__tests__"]);
const SRC_FILE = /\.(ts|tsx|js)$/;
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|\.d\.ts$/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(p, out);
    } else if (SRC_FILE.test(name) && !TEST_FILE.test(name)) out.push(p);
  }
  return out;
}

export function loadWorkspace(root) {
  const files = {};
  const manifests = {};
  const pkgsDir = join(root, "packages");
  for (const pkg of readdirSync(pkgsDir)) {
    const pkgDir = join(pkgsDir, pkg);
    if (!statSync(pkgDir).isDirectory()) continue;
    const manifestPath = join(pkgDir, "package.json");
    if (existsSync(manifestPath)) manifests[pkg] = JSON.parse(readFileSync(manifestPath, "utf8"));
    const src = join(pkgDir, "src");
    if (!existsSync(src)) continue;
    for (const f of walk(src)) files[relative(root, f).split("\\").join("/")] = readFileSync(f, "utf8");
  }
  const appsDir = join(root, "apps");
  if (existsSync(appsDir))
    for (const app of readdirSync(appsDir)) {
      const src = join(appsDir, app, "src");
      if (existsSync(src)) for (const f of walk(src)) files[relative(root, f).split("\\").join("/")] = readFileSync(f, "utf8");
    }
  return { files, manifests };
}

function main() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const violations = checkLayers(loadWorkspace(root));
  if (violations.length === 0) {
    console.log("check-layers: ok");
    return;
  }
  for (const x of violations) console.error(`${x.file}:${x.line}  ${x.specifier}  — ${x.rule}`);
  console.error(`\ncheck-layers: ${violations.length} violation(s)`);
  process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
