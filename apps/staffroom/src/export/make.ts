/**
 * The PDF and PNG files of the score: its print pages (pages.ts) encoded one at a time, so only one page's pixels are in memory at once.
 * Loaded the first time one of them is asked for, with the zip writer.
 *
 * Reads: the printed pages.
 */

import { zipSync } from "fflate";
import { writePdf, type PdfImage } from "../pdf";
import { printScore, type PrintHead } from "./pages";

export type Made = { bytes: Uint8Array; pages: number; type: string; extension: "pdf" | "png" | "zip" };

/** Run `encode` over every page in turn; `progress` hears the page about to be made. */
async function eachPage<T>(head: PrintHead, encode: (canvas: HTMLCanvasElement) => Promise<T>, progress?: (page: number, of: number) => void) {
  const printed = await printScore(head);
  try {
    const out: T[] = [];
    for (let n = 0; n < printed.count; n++) {
      progress?.(n + 1, printed.count);
      out.push(await encode(await printed.page(n)));
    }
    return out;
  } finally {
    printed.dispose();
  }
}

/** One grey byte per pixel (the pages are black on white). */
function grayOf(canvas: HTMLCanvasElement): PdfImage {
  const { width, height } = canvas;
  const rgba = canvas.getContext("2d")!.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0, j = 1; i < gray.length; i++, j += 4) gray[i] = rgba[j];
  return { width, height, gray };
}

const png = (canvas: HTMLCanvasElement) =>
  new Promise<Uint8Array>((resolve, reject) =>
    canvas.toBlob(
      async (blob) => (blob ? resolve(new Uint8Array(await blob.arrayBuffer())) : reject(new Error("The page could not be encoded."))),
      "image/png",
    ),
  );

export async function makePdf(head: PrintHead, progress?: (page: number, of: number) => void): Promise<Made> {
  const images = await eachPage(head, async (canvas) => grayOf(canvas), progress);
  return { bytes: writePdf(images, head.title), pages: images.length, type: "application/pdf", extension: "pdf" };
}

/** One page is one PNG; several are `page-1.png`… in a zip (the images are compressed already, so the zip only stores them). */
export async function makePng(head: PrintHead, progress?: (page: number, of: number) => void): Promise<Made> {
  const files = await eachPage(head, png, progress);
  if (files.length === 1) return { bytes: files[0], pages: 1, type: "image/png", extension: "png" };
  const entries = Object.fromEntries(files.map((bytes, i) => [`page-${i + 1}.png`, [bytes, { level: 0 as const }] as [Uint8Array, { level: 0 }]]));
  return { bytes: zipSync(entries), pages: files.length, type: "application/zip", extension: "zip" };
}
