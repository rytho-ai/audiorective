// WebCLAP plug-in wiring: the host worklet, the bundles the page trusts, and the bundled Oxo Synth2.
import { cell } from "@audiorective/core";
import type { WorkspaceOptions } from "@audiorective/daw/runtime";
import catalog from "../../../plugins/catalog.json";

export const OXO_SYNTH = { bundleUrl: "plugin/oxo-synth2.wclap", pluginId: "com.oxo.music.oxosynth2", name: "Oxo Synth2" } as const;

const STORE_KEY = "audiorective-studio-webclap-bundles";
const abs = (url: string) => URL.parse(url, location.href)?.href;
const trusted = new Set<string>([abs(OXO_SYNTH.bundleUrl)!]);
/** The studio's own catalogue needs no approval and is not listed among the approved addresses. */
const catalogue = new Set(Object.keys(catalog.bundles).map((name) => abs(`plugin-catalogue/${name}.wclap`)));
try {
  for (const url of JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as string[]) if (typeof url === "string" && abs(url)) trusted.add(abs(url)!);
} catch {
  /* storage can be disabled; the session list still works */
}

/** The approved bundle URLs (the built-in synth first), for 設定 > 外掛. */
export const trustedBundleUrls = cell<string[]>([...trusted]);

const persist = () => {
  trustedBundleUrls.value = [...trusted];
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify([...trusted]));
  } catch {
    /* session only */
  }
};

/** Approve a bundle the person typed in, so a saved song that names it can be reopened (remembered per browser). */
export function trustBundle(url: string): void {
  const href = abs(url);
  if (!href) return;
  trusted.add(href);
  persist();
}

/** Forget an approved bundle (the built-in one stays). Songs that name it stop loading it until it is approved again. */
export function untrustBundle(url: string): void {
  if (url === abs(OXO_SYNTH.bundleUrl)) return;
  trusted.delete(url);
  persist();
}

export const isBuiltinBundle = (url: string): boolean => url === abs(OXO_SYNTH.bundleUrl);

/** Options every Workspace of the studio is created / opened with. A project file's bundle URL is only a hint: it loads when approved here. */
export const webclapOptions: Pick<WorkspaceOptions, "workletUrl" | "resolveBundle"> = {
  workletUrl: new URL("../../../../../packages/host/dist/webclap-worklet.js", import.meta.url).href,
  resolveBundle(device) {
    const url = abs(device.bundleUrl);
    return url && (trusted.has(url) || catalogue.has(url)) ? url : undefined;
  },
};
