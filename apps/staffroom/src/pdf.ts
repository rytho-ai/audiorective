/**
 * A minimal PDF writer for pages that are one picture each (the score drawn at print resolution): A4 pages, an 8-bit grey image per page,
 * deflated with fflate. No fonts, no fancy objects; every viewer opens it.
 *
 * Reads: nothing.
 */

import { zlibSync } from "fflate";

export type PdfImage = Readonly<{ width: number; height: number; /** One byte per pixel, 255 = white. */ gray: Uint8Array }>;

const A4_PT = { width: 595.276, height: 841.89 } as const;

const ascii = (text: string) => new TextEncoder().encode(text);

/** A PDF text string: plain ASCII in parentheses, otherwise UTF-16 with a byte-order mark in hex. */
function textString(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return `(${text.replace(/[\\()]/g, "\\$&")})`;
  let hex = "FEFF";
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, "0");
  return `<${hex}>`;
}

/** The bytes of a PDF with one A4 page per image, each image stretched over the whole page. */
export function writePdf(images: readonly PdfImage[], title: string): Uint8Array {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, head: string, stream?: Uint8Array) => {
    offsets[id] = length;
    push(ascii(`${id} 0 obj\n<<${head}${stream ? ` /Length ${stream.length}` : ""}>>\n`));
    if (stream) {
      push(ascii("stream\n"));
      push(stream);
      push(ascii("\nendstream\n"));
    }
    push(ascii("endobj\n"));
  };
  push(ascii("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n"));
  // 1 catalog, 2 page tree, 3 info; then page, content and image for each page.
  const pageIds = images.map((_, i) => 4 + i * 3);
  object(1, "/Type /Catalog /Pages 2 0 R");
  object(2, `/Type /Pages /Count ${images.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}]`);
  object(3, `/Title ${textString(title)} /Producer (Staffroom)`);
  images.forEach((image, i) => {
    const page = 4 + i * 3;
    object(
      page,
      `/Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_PT.width} ${A4_PT.height}] /Resources << /XObject << /Im0 ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R`,
    );
    object(page + 1, "", ascii(`q ${A4_PT.width} 0 0 ${A4_PT.height} 0 0 cm /Im0 Do Q`));
    object(
      page + 2,
      `/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`,
      zlibSync(image.gray, { level: 6 }),
    );
  });
  const xref = length;
  const count = 4 + images.length * 3;
  let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let id = 1; id < count; id++) table += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  push(ascii(`${table}trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
