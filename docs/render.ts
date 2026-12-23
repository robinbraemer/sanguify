// bun docs/render.ts  renders how-it-works.html for light and dark pages with the browser built into Bun (on a Mac)
import * as path from "node:path"

const page = Bun.pathToFileURL(path.join(import.meta.dir, "how-it-works.html")).href
for (const theme of ["light", "dark"]) {
  await using view = new Bun.WebView({ width: 960, height: 500 })
  await view.navigate(`${page}#${theme}`)
  await Bun.write(path.join(import.meta.dir, `how-it-works-${theme}.png`), await view.screenshot())
}
