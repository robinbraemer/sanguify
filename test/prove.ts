// bun test/prove.ts  An entry of the library without a real proof has to be turned down.
import { Effect } from "effect"
import * as fs from "node:fs"
import * as path from "node:path"

const entry = `export const at = <A>(xs: ReadonlyArray<A>, index: number): A | undefined => {
  const n = Number.isNaN(index) ? 0 : Math.trunc(index), i = n < 0 ? xs.length + n : n
  return i >= 0 && i < xs.length ? xs[i] : undefined
}`
const uses = "export const one = (xs: ReadonlyArray<string>, i: number): string | undefined => xs.at(i)"
const trim = (blood: string) => `import { blood } from "transfuse"\nexport const trim = (s: string): string => blood("${blood}", s)\nexport const clean = (s: string): string => s.trim()`
interface Case { readonly key: string; readonly says: string; readonly ts: string; readonly blood?: string }
const cases: Record<string, Case> = {
  "a good one": { key: "js/Array/at", says: "proven", ts: `${entry}\n${uses}` },
  "a wrong result": { key: "js/Array/at", says: "one differs for", ts: `${entry.replace("xs.length + n", "0")}\n${uses}` },
  "a wrong result for NaN only": { key: "js/Array/at", says: "once a number can be a fraction or NaN", ts: `${entry.replace("Number.isNaN(index) ? 0 : ", "")}\n${uses}` },
  "no proof": { key: "js/Array/at", says: "nothing is proven", ts: entry },
  "a proof without the original": { key: "js/Array/at", says: "nothing is proven", ts: `${entry}\nexport const one = (xs: ReadonlyArray<string>): number => xs.length` },
  "a proof that can't be compared": { key: "js/Array/at", says: "two could not be compared", ts: `${entry}\n${uses}\nexport const two = (m: Map<string, number>): number => m.size` },
  "a type error": { key: "js/Array/at", says: "is not assignable", ts: `${entry}\nexport const one = (xs: ReadonlyArray<string>): number => xs.at(0)` },
  "another name than its file": { key: "js/Array/at", says: "has no entry", ts: `${entry.replace("at", "get")}\n${uses}` },
  "a function of Blood that reaches the system": { key: "js/String/trim", says: "this function of Blood", ts: trim("std.sys.Fs.read_text") },
  "Blood code that writes to the screen": { key: "js/String/trim", says: "Blood refuses", ts: trim("library.trim"), blood: `pub fn trim(s: str) -> str needs { std.sys.Stdio } {\n    std.sys.Stdio.write_out(s) ?? ()\n    s.trim()\n}` },
  "a helper with a name others may use": { key: "js/String/trim", says: "has to start with trim", ts: trim("library.trim"), blood: `pub fn trim(s: str) -> str { is_empty(s) }\npriv fn is_empty(s: str) -> str { s.trim() }` }
}

const dir = path.join(import.meta.dir, "..", "out", "prove")
const check = ([name, c]: readonly [string, Case], i: number) => Effect.promise(async () => {
  const home = path.join(dir, `${i}`), file = path.join(home, "library", `${c.key}.ts`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, c.ts)
  if (c.blood) fs.writeFileSync(file.replace(".ts", ".blood"), c.blood)
  const p = Bun.spawn(["bun", path.join(import.meta.dir, "..", "src", "cli.ts"), "prove", "--brief", file], { cwd: home, stdout: "pipe", stderr: "pipe" })
  const said = await new Response(p.stdout).text() + await new Response(p.stderr).text(), good = await p.exited === 0
  if (said.includes(c.says) && good === (c.says === "proven")) return true
  console.log(`WRONG ${name}: ${said}`)
  return false
})
const all = Object.entries(cases), right = (await Effect.runPromise(Effect.forEach(all, check, { concurrency: 3 }))).filter(Boolean).length
console.log(`proofs: ${right} of ${all.length} as expected`)
process.exitCode = right === all.length ? 0 : 1
