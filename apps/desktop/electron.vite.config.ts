import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";

const core = resolve("../../packages/core/src/index.ts");

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ["@kom/core"] })],
    resolve: { alias: { "@kom/core": core } },
    build: {
      watch: {
        // Coalesce bursty multi-file edits (agents, formatters) into one rebuild/relaunch.
        buildDelay: 1500,
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      watch: {
        buildDelay: 1500,
      },
      rollupOptions: {
        output: {
          format: "cjs",
          entryFileNames: "[name].cjs",
        },
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        "@": resolve("src/renderer/src"),
        "@kom/core": core,
      },
    },
    plugins: [react(), tailwindcss()],
  },
});
