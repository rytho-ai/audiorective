import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  build: {
    assetsDir: "guitar-studio/assets",
    rolldownOptions: {
      input: ["index.html", "guitar-studio/index.html", "guitar-rig/index.html"],
    },
  },
});
