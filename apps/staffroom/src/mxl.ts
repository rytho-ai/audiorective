/**
 * Reading a MusicXML file the person gives the app: plain `.musicxml` / `.xml` text or a compressed `.mxl` (a zip whose
 * `META-INF/container.xml` names the score file). Returns the score as text for `importMusicXml`. App layer: it needs a
 * zip reader, which `score/` must not have.
 */
import { unzipSync } from "fflate";
import { MusicXmlError, parseXml } from "@audiorective/score/musicxml";

/** Text of a file's bytes: UTF-8, or UTF-16 when a byte-order mark says so. A leading BOM is dropped. */
export function decodeXml(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes.subarray(2));
  const text = new TextDecoder("utf-8").decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

const isZip = (b: Uint8Array) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5);

/**
 * The score text of a file. Throws a `MusicXmlError` saying what is wrong when the zip is broken, has no score in it, or
 * the file is empty.
 */
export function readMusicXmlFile(bytes: Uint8Array): string {
  if (!bytes.length) throw new MusicXmlError("The file is empty.");
  if (!isZip(bytes)) return decodeXml(bytes);
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => !f.name.endsWith("/") });
  } catch {
    throw new MusicXmlError("The file looks like a zip archive (.mxl) but cannot be unpacked.");
  }
  const find = (path: string) => {
    const wanted = path.replace(/^\/+/, "").toLowerCase();
    const name = Object.keys(files).find((n) => n.replace(/\\/g, "/").toLowerCase() === wanted);
    return name ? files[name] : undefined;
  };
  let root: string | undefined;
  const container = find("META-INF/container.xml");
  if (container) {
    try {
      const rootfiles = parseXml(decodeXml(container)).children.find((c) => c.name === "rootfiles");
      const list = rootfiles?.children.filter((c) => c.name === "rootfile") ?? [];
      const pick = list.find((r) => !r.attrs["media-type"] || /xml/.test(r.attrs["media-type"])) ?? list[0];
      root = pick?.attrs["full-path"];
    } catch {
      // A broken container is not fatal: fall through to the first score file.
    }
  }
  const named = root ? find(root) : undefined;
  if (named) return decodeXml(named);
  const fallback = Object.keys(files).find((n) => !/^META-INF\//i.test(n) && /\.(musicxml|xml)$/i.test(n));
  if (fallback) return decodeXml(files[fallback]);
  throw new MusicXmlError("The .mxl archive holds no MusicXML file.");
}
