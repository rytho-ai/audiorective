// Chromium launch arguments shared by every package's browser tests.

/**
 * Keeps the page from hanging for good when a test file ends. With this feature on, Chromium's audio thread waits for the worklet thread without a
 * time limit. If no answer comes, the main thread waits for the audio thread in turn, and Vitest's own timeouts stop with it. In CI that ran into the
 * job's time limit. `--disable-features` would replace Playwright's own list, so this uses the separate Blink switch.
 */
export const noAudioHang = "--disable-blink-features=WebAudioBypassOutputBuffering";

/** Audio plays without a click, and the page does not hang at the end of a file. */
export const chromiumArgs = ["--autoplay-policy=no-user-gesture-required", noAudioHang];
