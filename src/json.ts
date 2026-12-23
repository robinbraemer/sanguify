// JSON for a schema: texts that fit, and texts with exactly one thing wrong, at every place there is.
import type { Op, Rule } from "./model.ts"
import { rulesOf } from "./schema.ts"
import type { Check, Node } from "./schemas.ts"

const BROKEN = ["", " ", "{", "[1,]", "{\"a\":1,}", "01", "nul", "\"\\x\"", "NaN", "{} {}", "'a'", "\ufeff{}", "\"a\nb\""]
const OTHERS = ["null", "\"x\"", "\"\"", "1", "1.5", "true", "[]", "{}", "[null]", "{\"a\":1}", "-0", "2.0", "1e3", "1e400", "9007199254740991", "9007199254740993", "123456789012345678901234567890"]
const NUMBERS = ["0", "1", "-7", "2.0", "1.5", "-0", "1e3", "12E-1", "0.1", "1e400", "-1e400", "9007199254740991", "9007199254740992", "123456789012345678901234567890", "5e-324"]
const WHOLE = ["0", "1", "-7", "2.0", "1e3", "42", "-9007199254740991", "9007199254740991", "-0"]

const HOLDS: Partial<Record<Op, (a: number, b: number) => boolean>> = { Less: (a, b) => a < b, LessEqual: (a, b) => a <= b, Greater: (a, b) => a > b, GreaterEqual: (a, b) => a >= b, Equal: (a, b) => a === b }
const fits = (x: number, r: Rule): boolean => r === "Whole" ? Number.isSafeInteger(x) : r === "Finite" ? Number.isFinite(x) : "OneOf" in r || [r.Than, r.Length, r.Characters].every((c) => !c || HOLDS[c.op]!(x, Number(c.to)))
const rules = (cs: ReadonlyArray<Check>): ReadonlyArray<Rule> => cs.flatMap((c) => rulesOf(c) ?? [])
/** The numbers around the bounds of the checks. */
const near = (rs: ReadonlyArray<Rule>): ReadonlyArray<number> => rs.flatMap((r) => typeof r === "object" && !("OneOf" in r) ? [r.Than, r.Length, r.Characters].flatMap((c) => c ? [Number(c.to), Number(c.to) - 1, Number(c.to) + 1, Number(c.to) - 0.25, Number(c.to) + 0.25] : []) : [])

export class JsonTexts {
  constructor(private readonly nodes: ReadonlyArray<Node>, private readonly int: (n: number) => number, private readonly word: () => string) {}
  private pick<A>(xs: ReadonlyArray<A>): A { return xs[this.int(xs.length)]! }
  /** Places passed so far, and the one to get wrong. */
  private at = 0
  private bad = -1

  /** One text for every place that can be wrong, the broken ones and some that fit. */
  all(root: number): string[] {
    const out = [...BROKEN]
    for (let i = 0; i < 6; i++) out.push(this.write(root, -1))
    for (let round = 0; round < 3; round++) for (let bad = 0; bad < 40; bad++) { out.push(this.write(root, bad)); if (this.at <= bad) break }
    return [...new Set(out)]
  }
  one(root: number): string { return this.write(root, this.int(3) === 0 ? this.int(12) : -1) }

  private write(root: number, bad: number): string { this.at = 0; this.bad = bad; return this.value(root, 0) }
  private hit(): boolean { return this.at++ === this.bad }
  /** One that fits, or now and then one that doesn't. */
  private number(rs: ReadonlyArray<Rule>): string {
    const all = [...NUMBERS, ...rs.includes("Whole") ? WHOLE : [], ...near(rs).map(String)]
    if (rs.length === 0 || this.hit()) return this.pick(all)
    const good = all.filter((x) => rs.every((r) => fits(Number(x), r)))
    return this.pick(good.length > 0 ? good : all)
  }
  /** How long a text or a list with these checks is. */
  private size(rs: ReadonlyArray<Rule>): number | undefined {
    const all = [0, 1, 2, 3, ...near(rs)].filter((n) => Number.isInteger(n) && n >= 0 && n < 5000), good = all.filter((n) => rs.every((r) => fits(n, r)))
    return rs.length === 0 ? undefined : this.pick(this.hit() || good.length === 0 ? all : good)
  }
  private text(rs: ReadonlyArray<Rule>): string {
    const size = this.size(rs), units = rs.some((r) => typeof r === "object" && "Length" in r), wide = this.int(3) === 0, pick = () => wide ? this.pick(["😀", "ß", "€"]) : this.pick(["a", "b", "z", " "])
    let w = size === undefined ? this.word() : ""
    if (size !== undefined) for (let n = 0; n < size;) { const c = units && size - n === 1 ? "a" : pick(); w += c; n += units ? c.length : 1 }
    const s = JSON.stringify(w)
    return this.int(4) > 0 ? s : [...s.slice(1, -1).replaceAll(/\\./g, "")].reduce((o, c) => o + (this.int(3) > 0 ? c : [...c].length === 1 && c.length === 1 ? `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}` : c), "\"") + "\""
  }
  private value(id: number, depth: number): string {
    const n = this.nodes[id]!
    if (this.hit()) return this.pick(OTHERS)
    const gap = this.int(6) === 0 ? " " : ""
    switch (n.kind) {
      case "Text": return this.text(rules(n.checks))
      case "Number": return this.number(rules(n.checks))
      case "Bool": return this.pick(["true", "false"])
      case "Null": return "null"
      case "Literal": return JSON.stringify(n.value)
      case "List": return `[${gap}${Array.from({ length: this.size(rules(n.checks)) ?? (depth > 3 ? 0 : this.int(4)) }, () => this.value(n.of, depth + 1)).join(`,${gap}`)}]`
      case "Union": { const of = n.of.filter((i) => this.nodes[i]!.kind !== "Undefined"); return this.value(this.pick(of), depth) }
      case "Json": return JSON.stringify(this.value(n.of, depth + 1))
      case "Record": {
        const parts = n.fields.flatMap((f) => {
          const v = this.value(f.of, depth + 1), key = JSON.stringify(f.name)
          if (this.nodes[f.of]!.optional ? depth > 3 || this.int(2) === 0 : this.hit()) return []
          // the last one counts
          return this.int(30) === 0 ? [`${key}:${this.pick(OTHERS)}`, `${key}:${v}`] : [`${key}:${gap}${v}`]
        })
        if (this.int(6) === 0) parts.splice(this.int(parts.length + 1), 0, `${JSON.stringify(this.word())}:${this.pick(OTHERS)}`)
        if (this.int(4) === 0) parts.reverse()
        return `{${gap}${parts.join(`${gap},${gap}`)}${gap}}`
      }
      default: return "null"
    }
  }
}
