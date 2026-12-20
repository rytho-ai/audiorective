/**
 * A small, tolerant XML reader for the MusicXML import: elements, attributes, text, comments, CDATA, the five
 * predefined entities and numeric character references, self-closing tags. The XML declaration, processing
 * instructions and DOCTYPE (with an internal subset) are skipped. No namespaces, no DTD validation, no
 * external entities. Pure: no DOM, no Node APIs.
 */

export type XmlElement = {
  name: string;
  attrs: Record<string, string>;
  /** Child elements in document order. */
  children: XmlElement[];
  /** The element's own text (character data and CDATA between children), concatenated. */
  text: string;
  /** Offset in the source where the element's start tag begins. */
  pos: number;
};

/** A malformed document. `offset` is a 0-based character index into the text; `line` and `column` are 1-based. */
export class XmlError extends Error {
  /** Where the problem is, as a 0-based character index into the text. */
  readonly offset: number;
  /** The line of the problem, counting from 1. */
  readonly line: number;
  /** The column of the problem, counting from 1. */
  readonly column: number;
  constructor(message: string, source: string, offset: number) {
    const before = source.slice(0, offset);
    const line = before.split("\n").length;
    const column = offset - before.lastIndexOf("\n");
    super(`${message} (line ${line}, column ${column})`);
    this.name = "XmlError";
    this.offset = offset;
    this.line = line;
    this.column = column;
  }
}

const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/** Replace entities in character data or an attribute value. An unknown entity is kept as written. */
export function decodeEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][\w.-]*);/g, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[body] ?? whole;
  });
}

const NAME_START = /[A-Za-z_:À-￿]/;
const NAME_CHAR = /[\w:.\-·À-￿]/;
const SPACE = /\s/;

/** Parse a document and return its root element. Throws {@link XmlError} with a position on malformed input. */
export function parseXml(source: string): XmlElement {
  let i = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = source.length;
  const fail = (message: string, at = i): never => {
    throw new XmlError(message, source, at);
  };
  const skipSpace = () => {
    while (i < n && SPACE.test(source[i])) i++;
  };
  const readName = (what: string): string => {
    const start = i;
    if (i >= n || !NAME_START.test(source[i])) fail(`Expected ${what}`);
    while (i < n && NAME_CHAR.test(source[i])) i++;
    return source.slice(start, i);
  };
  /** Skip a `<!DOCTYPE ...>`, including a bracketed internal subset and quoted literals. */
  const skipDoctype = () => {
    const start = i;
    i += 9;
    let depth = 0;
    while (i < n) {
      const c = source[i];
      if (c === '"' || c === "'") {
        const end = source.indexOf(c, i + 1);
        if (end < 0) fail("Unterminated string in DOCTYPE", i);
        i = end + 1;
        continue;
      }
      if (source.startsWith("<!--", i)) {
        const end = source.indexOf("-->", i + 4);
        if (end < 0) fail("Unterminated comment", i);
        i = end + 3;
        continue;
      }
      if (c === "[") depth++;
      else if (c === "]") depth--;
      else if (c === ">" && depth <= 0) {
        i++;
        return;
      }
      i++;
    }
    fail("Unterminated DOCTYPE", start);
  };
  /** Skip comments, processing instructions (including the XML declaration) and DOCTYPE. True if something was skipped. */
  const skipMisc = (): boolean => {
    if (source.startsWith("<!--", i)) {
      const end = source.indexOf("-->", i + 4);
      if (end < 0) fail("Unterminated comment", i);
      i = end + 3;
      return true;
    }
    if (source.startsWith("<?", i)) {
      const end = source.indexOf("?>", i + 2);
      if (end < 0) fail("Unterminated processing instruction", i);
      i = end + 2;
      return true;
    }
    if (source.startsWith("<!DOCTYPE", i)) {
      skipDoctype();
      return true;
    }
    return false;
  };

  const readAttributes = (): { attrs: Record<string, string>; selfClosing: boolean } => {
    const attrs: Record<string, string> = {};
    for (;;) {
      const before = i;
      skipSpace();
      if (i >= n) fail("Unterminated start tag", before);
      if (source[i] === ">") {
        i++;
        return { attrs, selfClosing: false };
      }
      if (source[i] === "/") {
        if (source[i + 1] !== ">") fail('Expected ">" after "/"', i + 1);
        i += 2;
        return { attrs, selfClosing: true };
      }
      if (i === before) fail("Expected whitespace between attributes");
      const name = readName("an attribute name");
      skipSpace();
      if (source[i] !== "=") fail(`Attribute "${name}" has no value`);
      i++;
      skipSpace();
      const quote = source[i];
      if (quote !== '"' && quote !== "'") fail(`Attribute "${name}" value must be quoted`);
      const end = source.indexOf(quote, i + 1);
      if (end < 0) fail(`Unterminated value of attribute "${name}"`, i);
      if (name in attrs) fail(`Duplicate attribute "${name}"`, i);
      attrs[name] = decodeEntities(source.slice(i + 1, end));
      i = end + 1;
    }
  };

  // Prolog
  while (i < n) {
    skipSpace();
    if (!skipMisc()) break;
  }
  if (i >= n) fail("No root element");
  if (source[i] !== "<") fail("Text before the root element");

  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  let text = "";
  const flushText = () => {
    if (text && stack.length) stack[stack.length - 1].text += decodeEntities(text);
    text = "";
  };

  while (i < n) {
    if (source[i] !== "<") {
      const end = source.indexOf("<", i);
      const stop = end < 0 ? n : end;
      const chunk = source.slice(i, stop);
      if (!stack.length) {
        if (chunk.trim()) fail("Text outside the root element");
      } else text += chunk;
      i = stop;
      continue;
    }
    if (source.startsWith("<![CDATA[", i)) {
      const end = source.indexOf("]]>", i + 9);
      if (end < 0) fail("Unterminated CDATA section", i);
      if (!stack.length) fail("CDATA outside the root element");
      flushText();
      stack[stack.length - 1].text += source.slice(i + 9, end);
      i = end + 3;
      continue;
    }
    if (source.startsWith("<!--", i) || source.startsWith("<?", i) || source.startsWith("<!DOCTYPE", i)) {
      skipMisc();
      continue;
    }
    if (source.startsWith("</", i)) {
      const at = i;
      i += 2;
      const name = readName("an element name");
      skipSpace();
      if (source[i] !== ">") fail('Expected ">" to end the closing tag');
      i++;
      const open = stack[stack.length - 1];
      if (!open) fail(`Unexpected closing tag </${name}>`, at);
      if (open.name !== name) fail(`Closing tag </${name}> does not match <${open.name}>`, at);
      flushText();
      stack.pop();
      continue;
    }
    if (source[i + 1] === "!") fail("Unsupported markup declaration");
    // Start tag
    flushText();
    const at = i;
    i++;
    const name = readName("an element name");
    const { attrs, selfClosing } = readAttributes();
    const el: XmlElement = { name, attrs, children: [], text: "", pos: at };
    if (stack.length) stack[stack.length - 1].children.push(el);
    else if (root) fail("More than one root element", at);
    else root = el;
    if (!selfClosing) stack.push(el);
  }
  flushText();
  if (stack.length) fail(`Unclosed element <${stack[stack.length - 1].name}>`, stack[stack.length - 1].pos);
  if (!root) fail("No root element");
  return root as XmlElement;
}

/** First child element with this name. */
export const child = (el: XmlElement | undefined, name: string): XmlElement | undefined => el?.children.find((c) => c.name === name);
/** All child elements with this name. */
export const childrenNamed = (el: XmlElement | undefined, name: string): XmlElement[] => el?.children.filter((c) => c.name === name) ?? [];
/** Trimmed text of the first child with this name, or undefined. */
export const childText = (el: XmlElement | undefined, name: string): string | undefined => {
  const c = child(el, name);
  return c ? c.text.trim() : undefined;
};
/** Number in the first child with this name, or undefined when absent or not a number. */
export const childNumber = (el: XmlElement | undefined, name: string): number | undefined => {
  const t = childText(el, name);
  if (t === undefined || t === "") return undefined;
  const v = Number(t);
  return Number.isFinite(v) ? v : undefined;
};
