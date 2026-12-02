import { describe, expect, test } from "vitest";
import { REPLACED_CODE as pageSideCode, bridgeProtocols } from "../src/protocol";
import { REPLACED_CODE as serverSideCode } from "../src/index";
import { tokenProtocols, tokenFromProtocolHeader } from "../src/security";

describe("the wire protocol both ends share", () => {
  test("the token travels as the second WebSocket subprotocol, and the server reads it back", () => {
    const token = "abcdefghijklmnopqrstuvwxyz0123456789_-AB";
    expect(bridgeProtocols(token)).toEqual(["audiorective.v1", `audiorective.token.${token}`]);
    expect(tokenProtocols(token)).toEqual(bridgeProtocols(token));
    expect(tokenFromProtocolHeader(bridgeProtocols(token).join(", "))).toBe(token);
    expect(() => bridgeProtocols("short")).toThrow(/connectMcpBridge: token must be at least 22 characters/);
    expect(() => bridgeProtocols("has spaces in it, 22+ characters long")).toThrow(/token must be/);
  });

  test("the server and the page use one replaced close code", () => {
    expect(serverSideCode).toBe(pageSideCode);
    expect(pageSideCode).toBe(4000);
  });
});
