#!/usr/bin/env bun
import { Data, Effect } from "effect"
import * as fs from "node:fs"
import * as path from "node:path"
import { compare, type Report } from "./compare.ts"
import { OWN } from "./library.ts"
import { advice, left } from "./advice.ts"
import { addGaps, functionsOf, snake } from "./gaps.ts"
import { convert, packageName, runs, writePackage } from "./package.ts"
import type { Refusal } from "./model.ts"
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
const many = (n: number): string => `${n} ${n === 1 ? "function" : "functions"}`
const row = (name: string, r: Run, needs: string): string => `  ${name.padEnd(8)}${time(r.ms).padStart(8)}${`${Math.round(r.mb)} MB`.padStart(9)}   ${needs}`

const list = (refused: ReadonlyArray<Refusal>, before = "", named = false): string => [...refused].sort((a, b) => a.line - b.line).map((r) => `${before}${named && r.within ? `${snake(r.within)}  ` : ""}${r.file}:${r.line}: ${r.why}`).join("\n")
/** The first lines, and how many are left. */
const few = (lines: ReadonlyArray<string>, before = "  "): string => [...lines.slice(0, 20).map((l) => before + l), ...(lines.length > 20 ? [`${before}and ${lines.length - 20} more`] : [])].join("\n")

/** What the inputs didn't come by, so that nobody takes it for checked. */
const unseen = (r: Report): string => {
  const n = r.missed.length
  if (n === 0) return ""
  return `\n\n  No input came by ${n === 1 ? "this place" : `these ${n} places`}, so nothing is known about ${n === 1 ? "it" : "them"}:\n\n${few(r.missed.map((p) => `${path.relative(process.cwd(), p.file)}:${p.line}  ${p.within}: ${p.text}${p.outcome === undefined ? "" : ` is never ${p.outcome}`}`), "    ")}`
}

const checks = (r: Report): { ok: boolean; text: string } => {
  const bad = r.rows.filter((x) => x.differ > 0), total = r.rows.reduce((n, x) => n + x.inputs, 0)
  if (r.error) return { ok: false, text: `  The check itself failed: ${r.error}` }
  if (r.rows.length === 0) return { ok: true, text: "" }
  if (bad.length === 0) return { ok: true, text: `  ${total.toLocaleString("en-US")} checks against your TypeScript: all identical${unseen(r)}` }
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
  const own = path.join(out, "gaps.blood"), written = fs.existsSync(own) ? fs.readFileSync(own, "utf8") : ""
  const { converted, refused, library, gaps, waiting } = yield* Effect.tryPromise({ try: () => convert(file, name, { native, written }), catch: (e) => new Refused({ text: `Please report this: ${e instanceof Error ? e.message : String(e)}` }) })
  // a function whose types have no counterpart only matters to those who need it
  const program = runs(converted), byHand = functionsOf(written).map((w) => w.name), stop = refused.filter((r) => converted.functions.length === 0 || r.within === "" || r.within === "main" || converted.unfit.includes(r))
  if (stop.length > 0) return yield* new Refused({ text: list(stop) + advice(stop) })
  yield* Effect.sync(() => { writePackage(out, name, converted.text, program, converted.exact, library); addGaps(own, name, gaps) })
  const open = new Set(gaps.map((g) => g.name)), foreign = refused.filter((r) => !byHand.includes(snake(r.within)))
  const by = converted.functions.filter((f) => byHand.includes(f.blood)).length, count = converted.functions.filter((f) => f.name !== "main" && !open.has(f.name) && !byHand.includes(f.blood)).length
  console.log(`\n  ${many(count)} converted to ${path.join(out, "main.blood")}${by ? `, ${by} written by hand in gaps.blood` : ""}`)
  const rest = [
    ...(gaps.length > 0 ? [left(gaps, own)] : []),
    ...(foreign.length > 0 ? [`
  These have types without a counterpart in Blood, and what takes or returns such a type can't be compared.
  Write a function with the name in front into gaps.blood, with types of your choice, and it counts as done:

${list(foreign, "    ", true)}`] : [])
  ].join("\n") + advice([...gaps, ...foreign])
  if (args.includes("--no-check")) return rest ? console.log(rest) : undefined

  const app = path.resolve(out, name)
  const [report, build] = yield* Effect.all([
    Effect.promise(() => compare(file, path.join(path.dirname(path.resolve(out)), ".check"), { native, ...(fs.existsSync(own) ? { gaps: { file: own, name } } : {}) })),
    Effect.promise(async () => {
      const p = Bun.spawn(["blood", ...(program ? ["build", "-o", app] : ["check"])], { cwd: out, stdout: "pipe", stderr: "pipe" })
      return { text: await new Response(p.stdout).text() + await new Response(p.stderr).text(), code: await p.exited }
    })
  ], { concurrency: 2 })
  if (build.code !== 0) return yield* new Refused({ text: `  Blood refuses the result${by > 0 ? "" : ", please report this"}:\n${build.text.slice(0, 1500)}` })
  const c = checks(report)
  if (c.text) console.log(c.text)
  const compared = new Set([...report.rows.map((x) => x.name), ...refused.map((r) => r.within)]), alone = new Map(report.skipped.filter(([n]) => !compared.has(n)).reverse())
  if (alone.size + report.stops.length > 0) console.log(`\n${few([...[...alone].reverse().map(([n, why]) => `not checked on its own: ${n}, ${why}`), ...report.stops])}`)

  if (waiting.size > gaps.length) console.log(`  ${many([...waiting].filter((n) => !open.has(n) && n !== "main").length)} can be compared when what they use is written`)
  if (rest) console.log(rest)
  if (rest || !c.ok) process.exitCode = 1
  if (!program || gaps.length > 0) return
  const before = yield* measure(["bun", file]), after = yield* measure([app])
  if (!native && (before.output !== after.output || before.code !== after.code)) return yield* new Refused({ text: "  The whole program prints something else than the original." })
  console.log(`\n${row("before", before, "needs Bun")}\n${row("after", after, `one file, ${Math.round(fs.statSync(app).size / 1000)} KB`)}\n`)
}).pipe(Effect.catchTag("Refused", (e) => Effect.sync(() => { console.error(e.text); process.exitCode = 1 })))
await Effect.runPromise(main)
