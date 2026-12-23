// The converter's core is written in Blood. It is built on first use and kept until its source changes.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import type { Converted, Program } from "./model.ts"

const SOURCE = path.join(import.meta.dir, "..", "core")

/** Builds the core, or finds the one built before. */
const binary = async (): Promise<string> => {
  const files = fs.readdirSync(SOURCE).filter((f) => f.endsWith(".blood") && f !== ".blood").sort()
  const version = Bun.spawnSync(["blood", "-V"]).stdout.toString()
  const hash = new Bun.CryptoHasher("sha256").update(version)
  for (const f of files) hash.update(f).update(fs.readFileSync(path.join(SOURCE, f)))
  const dir = path.join(process.env["XDG_CACHE_HOME"] ?? path.join(os.homedir(), ".cache"), "transfuse"), app = path.join(dir, `core-${hash.digest("hex").slice(0, 16)}`)
  if (fs.existsSync(app)) return app
  console.error("  building the converter with your Blood, only the first time")
  // built next to its place and moved there, so two runs at once don't meet
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "transfuse-"))
  try {
    for (const f of files) fs.copyFileSync(path.join(SOURCE, f), path.join(work, f))
    const p = Bun.spawn(["blood", "build", "-o", "core"], { cwd: work, stdout: "pipe", stderr: "pipe" })
    const said = await new Response(p.stdout).text() + await new Response(p.stderr).text()
    if (await p.exited !== 0) throw new Error(`the core does not build with ${version.trim()}:\n${said.slice(0, 1500)}`)
    fs.mkdirSync(dir, { recursive: true })
    const near = `${app}.${process.pid}`
    fs.copyFileSync(path.join(work, "core"), near)
    fs.renameSync(near, app)
    return app
  } finally { fs.rmSync(work, { recursive: true, force: true }) }
}
let built: Promise<string> | undefined

export const core = async (program: Program): Promise<Converted> => {
  const app = await (built ??= binary())
  const p = Bun.spawn([app], { stdin: new Blob([JSON.stringify(program)]), stdout: "pipe", stderr: "pipe" })
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  if (await p.exited !== 0) throw new Error(`the core stopped: ${err.slice(0, 500)}`)
  return JSON.parse(out) as Converted
}
