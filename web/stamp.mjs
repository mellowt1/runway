// A short mark of everything the page is built from, so a page that was not rebuilt after
// a change is noticed. Line endings do not count.
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

const here = import.meta.dirname
const files = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]))
export function stamp() {
  const h = createHash("sha256")
  for (const f of [...files(path.join(here, "src")), path.join(here, "index.html"), path.join(here, "package-lock.json"), path.join(here, "vite.config.ts")].sort((a, b) => (path.relative(here, a).replaceAll("\\", "/") < path.relative(here, b).replaceAll("\\", "/") ? -1 : 1)))
    h.update(path.relative(here, f).replaceAll("\\", "/") + "\n" + fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n") + "\n")
  return h.digest("hex").slice(0, 16)
}
