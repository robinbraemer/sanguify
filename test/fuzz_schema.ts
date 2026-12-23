// bun test/fuzz_schema.ts [--seed N] [--count N]  random schemas read JSON in Blood as they do in Effect, with the same messages
import * as path from "node:path"
const arg = (n: string, d: number) => { const i = process.argv.indexOf(n); return i < 0 ? d : Number(process.argv[i + 1]) }
const seed = arg("--seed", 1), count = arg("--count", 25)
let s = seed * 7919 + 1
const rnd = (n: number) => { s = (s * 48271) % 2147483647; return Math.floor(s / 7) % n }
const pick = <A>(xs: ReadonlyArray<A>): A => xs[rnd(xs.length)]!

const lines: string[] = []
let n = 0
const some = (xs: ReadonlyArray<string>): string => { const of = xs.filter(() => rnd(xs.length) === 0); return of.length > 0 ? `.check(${of.join(", ")})` : "" }
const said = (): string => rnd(6) === 0 ? `, { message: ${pick(['"no"', '"it\\"s wrong"', '"line\\nbreak"', '"${x}"'])} }` : ""
const bounds = (from: number) => { const a = rnd(from) - 2, b = a + rnd(9); return [`Schema.isGreaterThan(${a}${said()})`, `Schema.isGreaterThanOrEqualTo(${a}.5${said()})`, `Schema.isLessThan(${b}.25${said()})`, `Schema.isLessThanOrEqualTo(${b}${said()})`, `Schema.isBetween({ minimum: ${a}, maximum: ${b}${pick(["", ", exclusiveMinimum: true", ", exclusiveMaximum: true"])} }${said()})`] }
const lengths = () => { const a = rnd(3), b = a + rnd(3); return [`Schema.isMinLength(${a}${said()})`, `Schema.isMaxLength(${b}${said()})`, `Schema.isBetweenLength(${a}, ${b}${said()})`] }
const text = () => pick([() => "Schema.String", () => "Schema.NonEmptyString", () => `Schema.String${some([...lengths(), "Schema.isMaxCodePoints(2)", "Schema.isMinCodePoints(1)"])}`, () => 'Schema.String.pipe(Schema.brand("Id"))'])()
const number = () => pick([() => "Schema.Number", () => "Schema.Int", () => "Schema.Finite", () => `Schema.${pick(["Number", "Finite", "Int"])}${some(bounds(9))}`])()
const words = () => pick(['Schema.Literals(["a", "b"])', 'Schema.Literal("x y")', 'Schema.Literals(["é", "\\"", "z"])', 'Schema.Union([Schema.Literal("k"), Schema.Literal("l")])'])
const field = (d: number): string => pick([() => value(d), () => value(d), () => `Schema.optionalKey(${value(d)})`, () => `Schema.optional(${value(d)})`, () => `Schema.optionalKey(${orNull(d)})`, () => `Schema.optional(${orNull(d)})`, () => orNull(d)])()
const names = ["a", "b", "camelCase", "with space", "type", "é", "x1", "fn"]
const fields = (d: number, max: number): string => { const own = names.filter(() => rnd(names.length) < max); return `{ ${own.map((k) => `${JSON.stringify(k)}: ${field(d)}`).join(", ")} }` }
/** Something with fields, by name. */
const made = (d: number): string => {
  const base = fields(d - 1, 3).replace(/^\{ {2}\}$/, "{ only: Schema.Boolean }"), name = `T${++n}`
  lines.push(pick([
    () => `const ${name} = Schema.Struct(${base})`,
    () => `const ${name} = Schema.Struct(${base}).annotate({ identifier: "Some ${name}" })`,
    () => `class ${name} extends Schema.Class<${name}>("${name}")(${base}) {}`,
    () => `const ${name} = Schema.TaggedStruct("${name}", ${base})`,
    () => `class ${name} extends Schema.TaggedClass<${name}>()("${name}", ${base}) {}`
  ])())
  return name
}
const union = (d: number): string => {
  const parts = Array.from({ length: 2 + rnd(2) }, (_, i) => `Schema.TaggedStruct("${"ABC"[i]}", ${fields(d - 1, 2)})`), name = `U${++n}`
  lines.push(`const ${name} = Schema.Union([${parts.join(", ")}])`, `type ${name} = typeof ${name}.Type`)
  return name
}
const plain = (d: number): string => d <= 0 ? pick([text, number, words, () => "Schema.Boolean"])() : pick([text, number, words, () => `Schema.Array(${pick([value, orNull])(d - 1)})${some(lengths())}`, () => union(d)])()
const value = (d: number): string => d > 0 && rnd(3) === 0 ? made(d) : plain(d)
const orNull = (d: number): string => `Schema.NullOr(${d > 0 && rnd(3) === 0 ? made(d) : plain(d)})`

for (let i = 0; i < count; i++) {
  const of = value(3)
  lines.push(`export const f${i} = Schema.decodeUnknownEffect(Schema.fromJsonString(${of}))`)
}
const out = path.join(import.meta.dir, "..", "out", "fuzz", `schema${seed}.ts`)
await Bun.write(out, `import { Schema } from "effect"\n${lines.join("\n")}\n`)
const r = Bun.spawnSync(["bun", path.join(import.meta.dir, "compare.ts"), "--cases", "150", "--seed", String(seed), out])
/** What isn't supported by intention. */
const WHY = /^skipped .*(told apart by _tag alone|several fixed fields that may be missing)$/
const told = (r.stdout.toString() + r.stderr.toString()).trim().split("\n").filter((l) => !l.startsWith("not reached") && !l.includes("building the converter")), same = told.filter((l) => l.startsWith("same")).length, refused = told.filter((l) => WHY.test(l)).length
const ok = same + refused === count && same > count / 2
console.log(`schemas ${seed}: ${same} converted and same, ${refused} refused, ${count - same - refused} wrong`)
if (!ok) for (const l of told) if (!l.startsWith("same") && !WHY.test(l)) console.log(`  ${l.slice(0, 420)}`)
process.exitCode = ok ? 0 : 1
