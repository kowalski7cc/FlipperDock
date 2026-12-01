import { fileURLToPath } from "node:url"
import { resolve } from "node:path"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

const root = fileURLToPath(new URL(".", import.meta.url))

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  publicDir: false,
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "chrome116",
    rolldownOptions: {
      input: {
        app: resolve(root, "app.html"),
        popup: resolve(root, "popup.html"),
        offscreen: resolve(root, "offscreen.html"),
        background: resolve(root, "src/background.ts"),
        mfkey: resolve(root, "src/workers/mfkey.js")
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]"
      }
    }
  }
})
