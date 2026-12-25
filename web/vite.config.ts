import fs from "node:fs"
import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"
import { stamp } from "./stamp.mjs"

const root = path.resolve(import.meta.dirname, "..")

/** The site is one file: GitHub Pages serves index.html from the repo root and sw.js keeps that one page.
 *  So the scripts and styles go inside it, with a stamp of the source it was made from (npm test checks it). */
const oneFile = (): Plugin => ({
  name: "one-file", enforce: "post", apply: "build",
  generateBundle(_, bundle) {
    const page = bundle["index.html"] as any
    let html = String(page.source)
    for (const [name, f] of Object.entries(bundle) as [string, any][]) {
      if (name.endsWith(".js")) html = html.replace(new RegExp(`\\s*<script[^>]*src="[^"]*${path.basename(name).replace(/[.$]/g, "\\$&")}"[^>]*></script>`), "").replace("</body>", () => `<script type="module">${f.code.replace(/<\/script/g, "<\\/script")}</script>\n</body>`)
      else if (name.endsWith(".css")) html = html.replace(new RegExp(`\\s*<link[^>]*href="[^"]*${path.basename(name).replace(/[.$]/g, "\\$&")}"[^>]*>`), () => `\n<style>${f.source}</style>`)
      else continue
      delete bundle[name]
    }
    if (/<script[^>]+src=|href="[^"]*assets\//.test(html)) throw new Error("something was left outside the page")
    page.source = html.replace("</head>", `<meta name="runway-source" content="${stamp()}">\n</head>`)
  },
  closeBundle() { fs.copyFileSync(path.join(root, "web/dist/index.html"), path.join(root, "index.html")) },
})

export default defineConfig({
  base: "./", plugins: [react(), tailwindcss(), oneFile()],
  build: { modulePreload: false, cssCodeSplit: false, assetsInlineLimit: 0 },
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
})
