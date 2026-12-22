import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "tailwindcss";
import autoprefixer from "autoprefixer";
import { readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

/* KaTeX ships WOFF2, WOFF and TTF for every face. Modern browsers only need
   WOFF2; removing the other two keeps ~793 KB of dead fallbacks out of the
   build. KaTeX_Size3 has no WOFF2, so its WOFF is the one deliberate keep. */
const keepKatexWoff2 = {
  postcssPlugin: "keep-katex-woff2",
  Once(root) {
    root.walkDecls("src", (decl) => {
      if (!decl.value.includes("KaTeX_")) return;
      decl.value = decl.value
        .replace(/,\s*url\([^)]*\.woff\)\s*format\((["']?)woff\1\)/gi, (match) =>
          match.includes("KaTeX_Size3-Regular") ? match : ""
        )
        .replace(/,\s*url\([^)]*\.ttf\)\s*format\((["']?)truetype\1\)/gi, "");
    });
  },
};

/* macOS recreates .DS_Store in public/; Vite copies it into dist as if it
   were a site asset. Drop every copy after the public directory is written so
   none can be served, including font/image subdirectories. */
const removeFinderMetadata = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = resolve(dir, entry.name);
    if (entry.isDirectory()) removeFinderMetadata(file);
    else if (entry.name === ".DS_Store") rmSync(file, { force: true });
  }
};

const dropFinderMetadata = {
  name: "drop-finder-metadata",
  closeBundle() {
    removeFinderMetadata(resolve(__dirname, "dist"));
  },
};

const apiProxyTarget = process.env.VITE_API_PROXY_TARGET || "http://localhost:5000";

export default defineConfig({
  plugins: [react(), dropFinderMetadata],
  resolve: {
    // shadcn/ui components import through the `@/` alias (components.json).
    alias: { "@": resolve(__dirname, "src") },
  },
  css: {
    postcss: {
      // An inline PostCSS config replaces postcss.config.js, so Tailwind and
      // Autoprefixer have to be listed here: without them `@tailwind utilities`
      // reached the browser as a literal at-rule and every Tailwind class was
      // inert.
      plugins: [tailwind(), autoprefixer(), keepKatexWoff2],
    },
  },
  esbuild: {
    drop: ["console", "debugger"],
    legalComments: "none",
  },
  build: {
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: {
      // One entry: index.html → src/main.plane.jsx → src/v2/App.jsx.
      input: { main: resolve(__dirname, "index.html") },
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-katex": ["katex"],
        },
      },
    },
  },
  test: {
    // Node by default: path-based tests read files via import.meta.url. DOM
    // suites opt in with `// @vitest-environment jsdom`.
    setupFiles: [resolve(__dirname, "src/__tests__/setup.js")],
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: true,
        secure: apiProxyTarget.startsWith("https://"),
      },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      "/api": {
        target: apiProxyTarget,
        changeOrigin: true,
        secure: apiProxyTarget.startsWith("https://"),
      },
    },
  },
});
