/**
 * The Download menu in the top bar: PDF, PNG, MusicXML, MIDI and audio. Opening it, keyboard use and the toasts that say what each file
 * is and what it could not hold live here; the heavy parts (the print pages, the zip, the audio render) are fetched the first time one is chosen.
 *
 * Reads: the Project, the playback Project and the Workspace.
 */

import { $ } from "../app/dom";
import { whenFilled, fillPending } from "../app/fill";
import { project } from "../app/model";
import { state } from "../app/state";
import { exportFileName } from "../import-report";
import { t } from "../i18n";
import { exportXml } from "./file-dialog";
import { focusFirstOnKey, navigateMenu } from "./menus";
import { saveFile } from "./save-file";
import { toast } from "./toast";
import { stopPlay } from "./transport";

export const DOWNLOADS = ["pdf", "png", "xml", "midi", "wav"] as const;
export type Download = (typeof DOWNLOADS)[number];

let busy = false;

const closeMenu = () => {
  $("#downloadMenu").classList.remove("on");
  $("#downloadBtn").setAttribute("aria-expanded", "false");
};

/** Resolve when `ready()` is true (checked a few times a second), or reject after `ms`. */
const until = <T>(ready: () => T | undefined, ms: number) =>
  new Promise<T>((resolve, reject) => {
    const started = performance.now();
    const look = () => {
      const value = ready();
      if (value !== undefined) resolve(value);
      else if (performance.now() - started > ms) reject(new Error(t("dl.waitEngine")));
      else setTimeout(look, 100);
    };
    look();
  });

/** The pages: the score drawn for A4, as a PDF or as PNG images. */
async function pages(kind: "pdf" | "png") {
  toast(t("dl.drawing"), true);
  const { makePdf, makePng } = await import("../export/make");
  const head = { title: project.title };
  const progress = (page: number, of: number) => toast(t("dl.encoding", { page, n: of }), true);
  const made = await (kind === "pdf" ? makePdf : makePng)(head, progress);
  const name = exportFileName(project.title, made.extension);
  saveFile(made.bytes as BlobPart, name, made.type);
  toast(t("dl.donePages", { name, n: made.pages }));
}

async function midi() {
  const playback = await until(() => state.playback, 30000);
  const { midiBytes } = await import("../export/audio");
  const name = exportFileName(project.title, "mid");
  saveFile(midiBytes(playback.project) as BlobPart, name, "audio/midi");
  const notes = playback.project.tracks.reduce(
    (n, track) => n + track.clips.reduce((m, clip) => m + ("midi" in clip ? clip.midi.notes.value.length : 0), 0),
    0,
  );
  toast(t("dl.doneMidi", { name, n: notes }));
}

async function wav() {
  stopPlay();
  toast(t("dl.waitEngine"), true);
  const [workspace, playback] = await until(
    () => (state.workspace && state.playback ? ([state.workspace, state.playback] as const) : undefined),
    60000,
  );
  // The first set of sounds plays a part from the notes it uses; the full set is fetched after the page is playable. Wait for it, but not forever.
  let partial = false;
  if (fillPending()) {
    toast(t("dl.waitSounds"), true);
    await Promise.race([whenFilled(), new Promise<void>((resolve) => setTimeout(resolve, 45000))]);
    partial = fillPending();
  }
  toast(t("dl.rendering"), true);
  await new Promise((resolve) => requestAnimationFrame(resolve)); // let the message show before the render takes the thread
  const { wavBytes } = await import("../export/audio");
  const { bytes, seconds } = await wavBytes(workspace, playback.plan().totalBeats);
  const name = exportFileName(project.title, "wav");
  saveFile(bytes as BlobPart, name, "audio/wav");
  toast(t(partial ? "dl.doneWavPartial" : "dl.doneWav", { name, seconds: Math.round(seconds * 10) / 10 }));
}

/** Make and download one kind of file; one at a time. Every outcome ends in a toast. */
export async function download(kind: Download) {
  closeMenu();
  if (busy) return toast(t("dl.busy"));
  busy = true;
  const button = $("#downloadBtn");
  button.setAttribute("aria-busy", "true");
  $("#downloadMenu")
    .querySelectorAll("button")
    .forEach((b) => (b.disabled = true));
  try {
    if (kind === "xml") exportXml();
    else if (kind === "midi") await midi();
    else if (kind === "wav") await wav();
    else await pages(kind);
    state.downloads++;
  } catch (error) {
    toast(t("dl.failed", { why: (error as Error).message }));
  } finally {
    busy = false;
    button.removeAttribute("aria-busy");
    $("#downloadMenu")
      .querySelectorAll("button")
      .forEach((b) => (b.disabled = false));
  }
}

/** The button, the menu's keys and the choice of an item. Call once at start. */
export function bindDownload() {
  const button = $("#downloadBtn");
  const menu = $("#downloadMenu");
  button.addEventListener("click", (ev) => {
    menu.classList.toggle("on");
    button.setAttribute("aria-expanded", String(menu.classList.contains("on")));
    focusFirstOnKey(ev, button, () => menu);
  });
  $(".dlwrap").addEventListener("keydown", (ev) => {
    if (menu.classList.contains("on")) navigateMenu(ev, menu, button, closeMenu);
  });
  document.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    const item = target.closest<HTMLElement>("[data-download]");
    if (item) void download(item.dataset.download as Download);
    else if (!target.closest(".dlwrap")) closeMenu();
  });
}
