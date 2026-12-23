// bun test/compare.ts [--native] [--cases N] [--seed N] PROGRAM.ts  compares a program function by function
import * as path from "node:path"
import { compare, passed } from "../src/compare.ts"

const argv = process.argv.slice(2)
const opt = (n: string, d: number) => { const i = argv.indexOf(n); return i < 0 ? d : Number(argv.splice(i, 2)[1]) }
const cases = opt("--cases", 300), seed = opt("--seed", 1)
const r = await compare(path.resolve(argv.find((a) => !a.startsWith("--"))!), path.join(import.meta.dir, "..", "out"), { cases, seed, native: argv.includes("--native") })
if (r.error) console.log(r.error)
for (const n of [...r.notes, ...r.stops]) console.log(`  ${n}`)
for (const x of r.rows) {
  const extra = [x.beyond ? ` (${x.beyond} differ beyond 2^53)` : "", x.zeros ? ` (${x.zeros} give 0 for -0)` : ""].join("")
  console.log(x.inputs === 0 ? `UNTESTED  ${x.name}: no input was usable` : `${x.differ ? "DIFFERENT" : "same     "} ${x.name}: ${x.inputs} inputs${x.differ ? `, ${x.differ} differ, shortest: ${x.shortest}` : ""}${extra}`)
}
for (const p of r.missed) console.log(`  not reached ${path.basename(p.file)}:${p.line} ${p.within}: ${p.text}${p.outcome === undefined ? "" : ` is never ${p.outcome}`}`)
for (const [n, why] of r.skipped) console.log(`skipped   ${n}: ${why}`)
process.exitCode = passed(r) ? 0 : 1
