#!/usr/bin/env bun
import { Data, Effect } from "effect"
import * as fs from "node:fs"
import * as path from "node:path"
import { compare, type Report } from "./compare.ts"
import { OWN } from "./library.ts"
import { advice } from "./advice.ts"
import { convert, packageName, writePackage } from "./package.ts"
import { prove } from "./prove.ts"

const USAGE = `transfuse PROGRAM.ts [OUT_DIR]
transfuse prove [--brief] ENTRY.ts...

Converts an Effect program to native Blood, checks it against the original and builds it.
OUT_DIR is transfused/PROGRAM unless given.

  --native     format floats the way Blood does (1e17), not the way JavaScript does
  --no-check   only write the Blood code

prove compares entries of the library with the functions they stand for, such as
${OWN}/js/Array/at.ts. CONTRIBUTING.md says how to write one.`

class Refused extends Data.TaggedError("Refused")<{ readonly text: string }> {}
const needsBlood = Effect.suspend(() => Bun.which("blood") ? Effect.void : Effect.fail(new Refused({ text: "Install Blood first: https://github.com/anomalyco/blood" })))

interface Run { readonly output: string; readonly code: number; readonly ms: number; readonly mb: number }
/** The fastest of three runs. */
const measure = (cmd: string[]) => Effect.sync((): Run => Array.from({ length: 3 }, () => {
  const start = performance.now(), p = Bun.spawnSync(cmd, { stderr: "ignore" })
  return { output: p.stdout.toString(), code: p.exitCode ?? -1, ms: performance.now() - start, mb: p.resourceUsage.maxRSS / 2 ** 20 }
}).reduce((a, b) => b.ms < a.ms ? b : a))

const time = (ms: number): string => ms < 995 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`
const row = (name: string, r: Run, needs: string): string => `  ${name.padEnd(8)}${time(r.ms).padStart(8)}${`${Math.round(r.mb)} MB`.padStart(9)}   ${needs}`

const checks = (r: Report): { ok: boolean; text: string } => {
  const bad = r.rows.filter((x) => x.differ > 0), total = r.rows.reduce((n, x) => n + x.inputs, 0)
  if (r.error) return { ok: false, text: `  The check itself failed: ${r.error}` }
  if (bad.length === 0) return { ok: true, text: `  ${total.toLocaleString("en-US")} checks against your TypeScript: all identical` }
  return { ok: false, text: `  ${bad.length} of ${r.rows.length} functions differ from your TypeScript:\n${bad.map((x) => `    ${x.name}(${x.shortest})`).join("\n")}` }
}

/** Compares entries of the library. Each has a process of its own, the original is stopped when it takes too long. */
const proving = (args: ReadonlyArray<string>) => Effect.gen(function* () {
  const files = args.filter((a) => a !== "--brief"), brief = files.length < args.length
  if (files.length === 0) return yield* new Refused({ text: USAGE })
  if (files.length === 1) {
    const p = yield* Effect.promise(() => prove(files[0]!, path.resolve("transfused", ".check")))
    console.log(`${p.ok ? "proven" : "NOT PROVEN"}  ${p.key}\n${p.lines.map((l) => `  ${l}`).join("\n")}`)
    if (p.blood && !brief) console.log(`\nThis is how it reads in Blood:\n\n${p.blood.trim()}`)
    if (!p.ok) process.exitCode = 1
    return
  }
  const codes = yield* Effect.forEach(files, (f) => Effect.promise(() => {
    return Bun.spawn(["bun", import.meta.filename, "prove", "--brief", f], { stdout: "inherit", stderr: "inherit" }).exited
  }), { concurrency: 4 })
  if (codes.some((c) => c !== 0)) process.exitCode = 1
})

const main = Effect.gen(function* () {
  if (process.argv[2] === "prove") return yield* needsBlood.pipe(Effect.andThen(proving(process.argv.slice(3))))
  const args = process.argv.slice(2), files = args.filter((a) => !a.startsWith("--")), known = ["--native", "--no-check", "--help"]
  const [input, given] = files
  if (args.includes("--help")) return console.log(USAGE)
  if (!input || files.length > 2 || args.some((a) => a.startsWith("--") && !known.includes(a))) return yield* new Refused({ text: USAGE })
  const file = path.resolve(input), native = args.includes("--native")
  const out = given ?? path.join("transfused", path.basename(input, path.extname(input)))
  const name = packageName(path.basename(path.resolve(out)))

  if (!fs.existsSync(file)) return yield* new Refused({ text: `${input} does not exist` })
  yield* needsBlood
  const { converted, refused, library } = yield* Effect.tryPromise({ try: () => convert(file, name, { native }), catch: (e) => new Refused({ text: `Please report this: ${e instanceof Error ? e.message : String(e)}` }) })
  if (refused.length > 0) return yield* new Refused({ text: [...refused].sort((a, b) => a.line - b.line).map((r) => `${r.file}:${r.line}: ${r.why}`).join("\n") + advice(refused) })
  yield* Effect.sync(() => writePackage(out, name, converted.text, converted.exact, library))
  const count = converted.functions.filter((f) => f.name !== "main").length
  console.log(`\n  ${count} ${count === 1 ? "function" : "functions"} converted to ${path.join(out, "main.blood")}`)
  if (args.includes("--no-check")) return

  const app = path.resolve(out, name)
  const [report, build] = yield* Effect.all([
    Effect.promise(() => compare(file, path.join(path.dirname(path.resolve(out)), ".check"), { native })),
    Effect.promise(async () => {
      const p = Bun.spawn(["blood", "build", "-o", app], { cwd: out, stdout: "pipe", stderr: "pipe" })
      return { text: await new Response(p.stdout).text() + await new Response(p.stderr).text(), code: await p.exited }
    })
  ], { concurrency: 2 })
  if (build.code !== 0) return yield* new Refused({ text: `  Blood refuses the result, please report this:\n${build.text.slice(0, 1500)}` })
  const c = checks(report)
  console.log(c.text)
  for (const [n, why] of report.skipped) console.log(`  not checked on its own: ${n}, ${why}`)

  const before = yield* measure(["bun", file]), after = yield* measure([app])
  if (!native && (before.output !== after.output || before.code !== after.code)) return yield* new Refused({ text: "  The whole program prints something else than the original." })
  console.log(`\n${row("before", before, "needs Bun")}\n${row("after", after, `one file, ${Math.round(fs.statSync(app).size / 1000)} KB`)}\n`)
  if (!c.ok) process.exitCode = 1
}).pipe(Effect.catchTag("Refused", (e) => Effect.sync(() => { console.error(e.text); process.exitCode = 1 })))
await Effect.runPromise(main)
