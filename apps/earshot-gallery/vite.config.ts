import { defineConfig } from "vite";

// Vite 8's built-in oxc transform compiles .tsx; no React plugin needed.
export default defineConfig({
  // relative asset URLs, so the build also runs under a subpath such as /showroom/apps/earshot-gallery/
  base: "./",
  oxc: { jsx: { runtime: "automatic" } },
  // @audiorective/react and the app must share one React: without this the production bundle carries two copies and every hook throws
  resolve: { dedupe: ["react", "react-dom"] },
});
