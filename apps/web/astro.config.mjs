// @ts-check
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import starlight from "@astrojs/starlight";
import { unified } from "@astrojs/markdown-remark";
import { readdirSync } from "node:fs";
import { ortWasm } from "./vite-ort.mjs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const docsDirectory = resolve(fileURLToPath(new URL("../../docs", import.meta.url)));
const publishedDocs = new Set(
  readdirSync(docsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name),
);

/** @typedef {{ type: string; url?: string; children?: MarkdownNode[] }} MarkdownNode */
/** Keep repository/skill Markdown links intact while rendering known sibling docs as site routes.
 * @returns {(tree: MarkdownNode, file: { path?: string }) => void}
 */
function remarkDocLinks() {
  return (tree, file) => {
    if (!file.path || dirname(file.path) !== docsDirectory) return;
    /** @param {MarkdownNode} node */
    const visit = (node) => {
      if ((node.type === "link" || node.type === "definition") && node.url) {
        const target = /^(?:\.\/)?([^/\\?#]+)\.md([?#].*)?$/.exec(node.url);
        if (target && publishedDocs.has(`${target[1]}.md`)) node.url = `/docs/${target[1]}/${target[2] ?? ""}`;
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(tree);
  };
}

/** The sidebar badge on core, where every app starts. */
const startHere = /** @type {const} */ ({ text: "Start here", variant: "default" });

export default defineConfig({
  output: "static",
  site: "https://audiorective.rytho.ai",
  // The FX Chain demo was published as /showroom/fx-rack; Get Started was merged into the overview page.
  redirects: { "/showroom/fx-rack": "/showroom/fx-chain", "/docs/get-started": "/docs/overview" },
  // The analysis demo runs onnxruntime-web in module workers; ortWasm() serves its wasm and loader as URLs.
  vite: { plugins: [ortWasm()], worker: { format: "es", plugins: () => [ortWasm()] } },
  markdown: { processor: unified({ remarkPlugins: [remarkDocLinks] }) },
  integrations: [
    starlight({
      title: "Audiorective",
      favicon: "/favicon.png",
      // The white logo is for the dark theme, the black one for the light theme.
      logo: { dark: "./src/assets/rytho-logo-white.png", light: "./src/assets/rytho-logo-black.png", alt: "Rytho.ai" },
      head: [
        { tag: "meta", attrs: { property: "og:image", content: "https://audiorective.rytho.ai/og.png" } },
        { tag: "meta", attrs: { name: "twitter:card", content: "summary_large_image" } },
        { tag: "link", attrs: { rel: "apple-touch-icon", href: "/apple-touch-icon.png" } },
      ],
      customCss: ["./src/styles/docs.css"],
      components: { ThemeSelect: "./src/components/docs/ThemeSelect.astro" },
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/rytho-ai/audiorective" }],
      sidebar: [
        {
          label: "Start",
          items: [
            { label: "Get Started", slug: "docs/overview" },
            { label: "Installation", slug: "docs/installation" },
          ],
        },
        {
          label: "Guides",
          items: [
            { label: "Designing Audio Apps", slug: "docs/designing-audio-apps" },
            { label: "Choose a Capability", slug: "docs/capabilities" },
            { label: "Choosing Playback", slug: "docs/choosing-playback" },
            { label: "Authoring Processors", slug: "docs/authoring-processors" },
            { label: "Automation", slug: "docs/automation" },
            { label: "Server-rendered Frameworks", slug: "docs/client-boundary" },
            { label: "PixiJS", slug: "docs/pixijs" },
          ],
        },
        // Package pages follow the layers in docs/architecture.md; "Start here" marks core, where every app starts.
        {
          label: "1 · Foundation",
          items: [
            { label: "Core", slug: "docs/core", badge: startHere },
            { label: "Core: Params and State", slug: "docs/core-params" },
            { label: "Core: Processors and Graphs", slug: "docs/core-processors" },
            { label: "Core: Time", slug: "docs/core-time" },
            { label: "Core: Sound Playback", slug: "docs/core-playback" },
            { label: "Core: Rendering, PCM and WAV", slug: "docs/core-pcm" },
            { label: "Core: The Engine", slug: "docs/core-engine" },
            { label: "Modules", slug: "docs/modules" },
          ],
        },
        {
          label: "2 · Capabilities",
          items: [
            {
              label: "Time and notes",
              items: [
                { label: "Clock", slug: "docs/clock" },
                { label: "Clock: advanced", slug: "docs/clock-advanced" },
                { label: "Sequencer", slug: "docs/sequencer" },
                { label: "Sequencer: advanced", slug: "docs/sequencer-advanced" },
                { label: "Launcher", slug: "docs/launcher" },
                { label: "Launcher: advanced", slug: "docs/launcher-advanced" },
                { label: "MIDI and Piano Roll", slug: "docs/midi" },
                { label: "Score", slug: "docs/score" },
              ],
            },
            {
              label: "Sound",
              items: [
                { label: "Effects", slug: "docs/effects" },
                { label: "Effects: Built-in", slug: "docs/effects-builtin" },
                { label: "Effects: Writing Your Own", slug: "docs/effects-writing" },
                { label: "Effects: Pitch and Time", slug: "docs/effects-pitch" },
                { label: "Effects: Mixing and DJ", slug: "docs/effects-mixing" },
                { label: "Effects: Reference", slug: "docs/effects-reference" },
                { label: "Synth modules", slug: "docs/synth" },
                { label: "Pads", slug: "docs/pads" },
                { label: "Rack", slug: "docs/rack" },
                { label: "WebCLAP host", slug: "docs/host" },
                { label: "DAW plugins", slug: "docs/plugin" },
              ],
            },
            {
              label: "Media",
              items: [
                { label: "Player", slug: "docs/player" },
                { label: "Recorder", slug: "docs/recorder" },
                { label: "Samples", slug: "docs/samples" },
              ],
            },
            { label: "Analysis", slug: "docs/analysis" },
            { label: "Analysis: The Socket and Your Own", slug: "docs/analysis-socket" },
            { label: "Analysis: Beats, Key, Chords, Tags", slug: "docs/analysis-music" },
            { label: "Analysis: Loudness, Pitch, Live", slug: "docs/analysis-signal" },
            { label: "Analysis: Reference", slug: "docs/analysis-reference" },
          ],
        },
        {
          label: "3 · App layer",
          items: [
            { label: "Widgets", slug: "docs/widgets" },
            { label: "Widgets: advanced", slug: "docs/widgets-advanced" },
            { label: "DAW and DAWproject", slug: "docs/daw" },
            { label: "DAW: Files and Exchange", slug: "docs/daw-files" },
            { label: "DAW: Arranging Clips", slug: "docs/daw-arrange" },
            { label: "DAW: Edits, History and Agents", slug: "docs/daw-editing" },
            { label: "DAW: The Live Workspace", slug: "docs/daw-workspace" },
            { label: "DAW: Mixing, Effects and Automation", slug: "docs/daw-mixing" },
            { label: "DAW: Session and Clip Launcher", slug: "docs/daw-session" },
            { label: "DAW: Score in a Song", slug: "docs/daw-score" },
            { label: "DAW: Reference", slug: "docs/daw-reference" },
            { label: "DAWproject support", slug: "docs/dawproject-support" },
            { label: "DAWproject: What Audiorective Writes", slug: "docs/dawproject-format" },
            { label: "DAWproject: Files from Other Apps", slug: "docs/dawproject-other-apps" },
            { label: "MCP", slug: "docs/mcp" },
            { label: "MCP: DAW Tools", slug: "docs/mcp-daw" },
          ],
        },
        {
          label: "Beside core",
          items: [
            { label: "React", slug: "docs/react" },
            { label: "Three.js", slug: "docs/threejs" },
            { label: "PlayCanvas", slug: "docs/playcanvas" },
            { label: "Devtools", slug: "docs/devtools" },
          ],
        },
        {
          label: "Reference",
          items: [
            { label: "Architecture", slug: "docs/architecture" },
            { label: "Vocabulary", slug: "docs/vocabulary" },
            { label: "Rules in depth", slug: "docs/rules-in-depth" },
          ],
        },
      ],
    }),
    react(),
  ],
});
