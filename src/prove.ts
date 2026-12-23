// An entry of the library counts only with its proof: functions in the same file that call the original.
import * as fs from "node:fs"
import * as path from "node:path"
import { compare } from "./compare.ts"
import { entryOf } from "./library.ts"

/** Fewer inputs than this say little. A function without parameters has only one. */
const ENOUGH = 50

/** `blood` is the entry and its proof as they come out. */
export interface Proof { readonly key: string; readonly ok: boolean; readonly lines: ReadonlyArray<string>; readonly blood?: string }

/** What the Blood file beside an entry must not have, or nothing. */
const foreign = (file: string, key: string): ReadonlyArray<string> => {
  const beside = file.replace(/\.ts$/, ".blood")
  if (!fs.existsSync(beside)) return []
  // every program that needs several entries gets their code in one file
  const own = path.basename(key).replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), text = fs.readFileSync(beside, "utf8")
  return [...text.matchAll(/^(?:pub |priv )?(?:fn|const|struct|enum) (\w+)/gm)].map((m) => m[1]!).filter((n) => !n.toLowerCase().startsWith(own)).map((n) => `${n} in ${path.basename(beside)} has to start with ${own}, so that it doesn't meet a function of another entry`)
}

/** Compares an entry with the original and says what its proof lacks. */
export const prove = async (file: string, out: string): Promise<Proof> => {
  const at = entryOf(file)
  if (!at) return { key: file, ok: false, lines: ["An entry is a file like library/js/Array/at.ts or library/effect/Effect/mapError.ts."] }
  if (!fs.existsSync(file)) return { key: at.key, ok: false, lines: [`${file} does not exist`] }
  // entries for different types share their names, and may be proven at the same time
  const dir = path.join(out, path.dirname(at.key))
  const r = await compare(path.resolve(file), dir, { library: at.root }), lines: string[] = [], bad: string[] = [...foreign(path.resolve(file), at.key)]
  if (r.error) bad.push(r.error)
  for (const [n, why] of r.skipped) bad.push(`${n} could not be compared, ${why}`)
  for (const x of r.rows) {
    if (x.differ > 0) bad.push(`${x.name} differs for ${x.differ} of ${x.inputs} inputs: ${x.shortest}`)
    else if (x.inputs < ENOUGH && x.takes > 0) bad.push(`${x.name} was compared on ${x.inputs} inputs only${[...r.notes, ...r.stops].filter((n) => n.startsWith(`${x.name}:`)).map((n) => `, ${n.slice(x.name.length + 2)}`).join("")}`)
    else lines.push(`${x.name}: ${x.inputs} inputs, all the same`)
  }
  // a caller may have fractions where the proof got by with integers
  const numbers = new Set(r.rows.filter((x) => x.numbers).map((x) => x.name))
  if (bad.length === 0 && numbers.size > 0) {
    const f = await compare(path.resolve(file), dir, { library: at.root, floats: true })
    if (f.error) bad.push(`With fractions: ${f.error}`)
    for (const [n, why] of f.skipped) lines.push(`${n} is refused for fractions, ${why}`)
    for (const x of f.rows) {
      if (!numbers.has(x.name)) continue
      if (x.differ > 0) bad.push(`${x.name} differs for ${x.differ} of ${x.inputs} inputs, once a number can be a fraction or NaN: ${x.shortest}`)
      else lines.push(`${x.name}: ${x.inputs} inputs with fractions and NaN, all the same`)
    }
  }
  if (bad.length === 0 && !r.used.has(at.key)) bad.push("None of the functions below the entry calls the original, so nothing is proven. If they do, transfuse knows this function itself and needs no entry.")
  return { key: at.key, ok: bad.length === 0, lines: [...lines, ...bad], blood: r.blood }
}
