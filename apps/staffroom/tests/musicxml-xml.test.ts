import { describe, expect, it } from "vitest";
import { child, childNumber, childText, childrenNamed, decodeEntities, parseXml, XmlError } from "../src/score/musicxml/xml";

describe("the small XML reader", () => {
  it("reads nested elements, attributes in both quote styles and text", () => {
    const root = parseXml(`<a x="1" y='two'><b>hello</b><c d="e"/><b>again</b></a>`);
    expect(root.name).toBe("a");
    expect(root.attrs).toEqual({ x: "1", y: "two" });
    expect(root.children.map((c) => c.name)).toEqual(["b", "c", "b"]);
    expect(childrenNamed(root, "b").map((b) => b.text)).toEqual(["hello", "again"]);
    expect(child(root, "c")?.attrs).toEqual({ d: "e" });
    expect(child(root, "c")?.children).toEqual([]);
  });

  it("decodes the five named entities and numeric references in text and attributes", () => {
    const root = parseXml(`<a t="&lt;&amp;&quot;&apos;&gt;">&#65;&#x42;&#x266D; &amp; more</a>`);
    expect(root.attrs.t).toBe(`<&"'>`);
    expect(root.text).toBe("AB♭ & more");
    expect(decodeEntities("&unknown; &#xZZ;")).toBe("&unknown; &#xZZ;");
  });

  it("keeps CDATA literally and skips comments, the declaration, processing instructions and DOCTYPE", () => {
    const root = parseXml(
      `﻿<?xml version="1.0"?>\n<!-- top -->\n<!DOCTYPE a [ <!ENTITY e "x>y"> <!-- ] --> ]>\n<?pi stuff?>\n<a><!-- inside <b/> --><![CDATA[<raw> & text]]><b/><?pi x?></a>\n<!-- after -->\n`,
    );
    expect(root.name).toBe("a");
    expect(root.text).toBe("<raw> & text");
    expect(root.children.map((c) => c.name)).toEqual(["b"]);
  });

  it("skips a public DOCTYPE with quoted URLs", () => {
    const root = parseXml(`<!DOCTYPE score-partwise PUBLIC "-//X//DTD>//EN" "http://x/y.dtd"><score-partwise/>`);
    expect(root.name).toBe("score-partwise");
  });

  it("accepts namespaced names and whitespace inside tags", () => {
    const root = parseXml(`<a:x  k = "v" ><a:y  /></a:x >`);
    expect(root.name).toBe("a:x");
    expect(root.attrs).toEqual({ k: "v" });
    expect(root.children[0].name).toBe("a:y");
  });

  it("has helpers for text and numbers", () => {
    const root = parseXml(`<a><n> 12 </n><s> hi </s><bad>x</bad></a>`);
    expect(childNumber(root, "n")).toBe(12);
    expect(childText(root, "s")).toBe("hi");
    expect(childNumber(root, "bad")).toBeUndefined();
    expect(childNumber(root, "missing")).toBeUndefined();
  });

  const bad: [string, string, RegExp][] = [
    ["a closing tag that does not match", "<a><b></a>", /does not match <b>/],
    ["an unclosed element", "<a><b></b>", /Unclosed element <a>/],
    ["an unterminated comment", "<a><!-- x </a>", /Unterminated comment/],
    ["an unterminated CDATA section", "<a><![CDATA[ x </a>", /Unterminated CDATA/],
    ["an unquoted attribute", "<a x=1/>", /must be quoted/],
    ["an unterminated attribute value", `<a x="1/>`, /Unterminated value/],
    ["a duplicate attribute", `<a x="1" x="2"/>`, /Duplicate attribute/],
    ["text before the root", "hello <a/>", /Text before the root/],
    ["text after the root", "<a/> tail", /Text outside/],
    ["a second root", "<a/><b/>", /More than one root/],
    ["no root at all", "<!-- only -->", /No root element/],
    ["a stray closing tag", "<a/></a>", /Unexpected closing tag/],
    ["a start tag cut short", "<a x=", /Attribute "x"|quoted|Unterminated/],
  ];
  it.each(bad)("rejects %s with a position", (_name, src, message) => {
    let error: unknown;
    try {
      parseXml(src);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(XmlError);
    const e = error as XmlError;
    expect(e.message).toMatch(message);
    expect(e.message).toMatch(/line \d+, column \d+/);
    expect(e.line).toBeGreaterThanOrEqual(1);
    expect(e.column).toBeGreaterThanOrEqual(1);
  });

  it("reports line and column of the offending spot", () => {
    try {
      parseXml("<a>\n  <b>\n  </c>\n</a>");
      expect.unreachable();
    } catch (e) {
      const err = e as XmlError;
      expect(err.line).toBe(3);
      expect(err.column).toBe(3);
      expect(err.offset).toBe(12);
    }
  });
});
