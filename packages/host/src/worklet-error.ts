/**
 * The Error the main thread raises for an `error` message from the worklet: `message` is one line, and the worklet's stack is kept in `stack` and in `cause`.
 * A worklet that posts no separate `stack` (a custom `workletUrl` from an older build) put the stack inside `message`; its first line becomes the message.
 */
export function workletError(data: Readonly<Record<string, unknown>>): Error {
  const text = String(data.message ?? "WebCLAP worklet error.");
  const lines = text.split("\n");
  const first = lines[0].replace(/^[A-Za-z]*Error: /, "").trim();
  const stack = typeof data.stack === "string" && data.stack ? data.stack : lines.length > 1 ? text : undefined;
  const error = new Error(first || "WebCLAP worklet error.");
  if (stack) {
    const origin = new Error(first, { cause: undefined });
    origin.stack = stack;
    error.cause = origin;
    error.stack = stack;
  }
  return error;
}
