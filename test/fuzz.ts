// bun test/fuzz.ts [--seed N] [--count N]  writes random functions to out/fuzz/fuzz.ts and compares them
import * as path from "node:path"
const arg = (n: string, d: number) => { const i = process.argv.indexOf(n); return i < 0 ? d : Number(process.argv[i + 1]) }
const seed = arg("--seed", 1), count = arg("--count", 60)
let s = seed * 7919 + 1
const rnd = (n: number) => { s = (s * 48271) % 2147483647; return s % n }
const pick = <A>(xs: ReadonlyArray<A>): A => xs[rnd(xs.length)]!

/** Are there two options `o` and `h` to ask? */
let asked = false
// Products are kept small: integers beyond 2^53 are a known, documented difference.
const small = (x: string) => `(${x}) % ${pick([7, 100, 1000])}`
const num = (d: number): string => {
  if (d === 0) return pick(["a", "b", "c", "x / 8", "y / 3", String(rnd(20)), "0.5", "xs.length"])
  const l = () => num(d - 1)
  return pick([
    () => `${l()} + ${l()}`, () => `${l()} - ${l()}`, () => `${l()} - (${l()} - ${l()})`, () => `(${l()} + ${l()}) - ${l()}`,
    () => `${small(l())} * (${small(l())})`, () => `(${l()}) / (${l()})`, () => `(${l()}) / 4`, () => small(l()), () => `-(${l()})`,
    () => `(xs[${pick(["a % 5", "a / 2", "xs.length - 1", l()])}] ?? ${l()})`,
    () => `Math.max(${l()}, ${l()})`, () => `Math.min(${l()}, ${l()})`, () => `Math.abs(${l()})`,
    () => `Math.${pick(["floor", "ceil", "trunc", "round"])}(${small(l())})`, () => `(${bool(d - 1)} ? ${l()} : ${l()})`,
    () => `xs.reduce((s, v) => s + v % 10, ${l()})`, () => `xs.filter((v) => v ${pick([">", "<=", "!=="])} ${rnd(9)}).length`,
    // entries of the library, with positions that can be fractions, negative or NaN
    () => `(xs.at(${small(l())}) ?? ${l()})`, () => `xs.slice(${place()}, ${place()}).length`, () => `(xs.find((v) => v > ${l()}) ?? ${l()})`,
    () => `xs.findIndex((v) => ${bool(d - 1)} && v !== ${rnd(9)})`, () => `xs.flatMap((v) => v > ${rnd(9)} ? [v, ${l()}] : []).length`, () => `(${text(d - 1)}).indexOf(${text(0)})`,
    () => `(Number.isNaN(${l()}) ? ${pick(["NaN", "Infinity", "1e20", "9007199254740992"])} : ${l()})`, () => `[xs, [${l()}], []].concat([xs]).length`,
    // callbacks that look at the position, and functions read from Effect's source
    () => `xs.reduce((s, v, i) => s + v % 10 * i, ${l()})`, () => `xs.filter((v, i) => v > i && ${bool(d - 1)}).length`, () => `Arr.${pick(["take", "drop"])}(xs, ${place()}).length`,
    () => `Option.getOrElse(Arr.get(xs, ${l()}), () => ${l()})`, () => `Arr.reduce(xs, ${l()}, (s, v, i) => s - v % 10 * i)`, () => `Arr.appendAll(xs, Arr.takeWhile(xs, (v) => ${bool(d - 1)} && v > ${rnd(9)})).length`,
    () => asked ? `(Option.isSome(o) && ${bool(d - 1)} && Option.isSome(h) ? ${pick(["o.value - h.value", "h.value", "o.value"])} : ${l()})` : `Math.abs(${l()})`,
    // generic functions
    () => `either(${bool(d - 1)}, ${l()}, ${l()})`, () => `apply(${l()}, (v) => v - ${l()})`
  ])()
}
const place = () => pick(["a % 9", "-(b % 5)", "-2", "1", "xs.length - 1"])
const bool = (d: number): string => {
  if (d === 0) return pick(["p", "q", "a < b", "c >= 3", "x === y", 't === "a"', "t.length > 2"])
  const l = () => bool(d - 1)
  return pick([() => `(${l()} && ${l()})`, () => `(${l()} || ${l()})`, () => `!(${l()})`, () => `${num(d - 1)} ${pick(["<", ">", "<=", ">=", "===", "!=="])} ${num(d - 1)}`, () => `xs.${pick(["some", "every"])}((v) => v > ${num(0)})`])()
}
const text = (d: number): string => d === 0 ? pick(["t", '"k"', "u"]) : pick([() => `\`${"${"}${num(d - 1)}}|${"${"}${text(d - 1)}}\``, () => `${text(d - 1)} + ${text(d - 1)}`, () => `(${bool(d - 1)} ? ${text(d - 1)} : ${text(d - 1)})`,
  () => `${text(0)}.slice(${pick(["1", "-1", "a % 5", "t.length - 2"])}, ${pick(["3", "-1", "b % 9"])})`, () => `${text(0)}.padStart(c % 9, ${text(0)})`, () => `(${text(d - 1)}).trim()`,
  // a function of the library inside itself
  () => `(${text(d - 1)}).replace(${text(rnd(d))}, ${text(rnd(d))})`, () => `[[${text(rnd(d))}, "z"].join(${text(rnd(d))}), ${text(d - 1)}].join(${text(rnd(d))})`,
  () => `either(${bool(d - 1)}, ${text(d - 1)}, ${text(d - 1)})`, () => `apply(${num(d - 1)}, (v) => \`\${v}\`)`])()
const PARAMS = "a: number, b: number, c: number, x: number, y: number, p: boolean, q: boolean, t: string, u: string, xs: ReadonlyArray<number>"
const fn = (i: number): string => {
  const kind = pick(["number", "number", "boolean", "string"] as const), d = 2 + rnd(2)
  const long = rnd(3) === 0, parts = long && rnd(2) === 0
  asked = long
  const e = kind === "number" ? num(d) : kind === "boolean" ? bool(d) : text(d)
  return long
    ? `const f${i} = (${PARAMS}): ${kind} => {\n  let acc = ${rnd(5)}\n  ${rnd(2) ? "for (const v of xs) {\n    if (v % 3 === 0) continue" : `for (let i = ${pick(["xs.length - 1; i >= 0; i--", "0; i < xs.length; i += 2", "0, n = 9; i < xs.length && n > 0; i++"])}) {\n    const v = xs[i]!`}\n    acc += v % 5${rnd(2) ? " / 2" : ""}\n    if (acc > ${20 + rnd(50)}) break\n  }\n  const o = Arr.get(xs, a % 5), h = Arr.last(xs)
  const ${parts ? `{ r, at: [, z] } = { r: ${e}, at: [${num(1)}, ${num(1)}] as const }\n  acc += z > 1 ? 1 : 0` : `r = ${e}`}\n  return ${kind === "number" ? "acc - r" : kind === "boolean" ? "acc > 5 !== r" : "`${acc} ${r}`"}\n}`
    : `const f${i} = (${PARAMS}): ${kind} => ${e}`
}
/** `x` and `y` are floats only if somebody passes one, and only then NaN and -0 get in. */
const call = (i: number): string => `const call${i} = () => f${i}(1, 2, 3, 0.5, 1.5, true, false, "a", "b", [1, 2])`
const out = path.join(import.meta.dir, "..", "out", "fuzz", `fuzz${seed}.ts`)
// TypeScript would complain about `13 === 0.5`
await Bun.write(out, `// @ts-nocheck\nimport { Array as Arr, Option } from "effect"\nexport {}
const either = <A>(yes: boolean, a: A, b: A): A => yes ? a : b
const apply = <A, B>(a: A, f: (a: A) => B): B => f(a)
${Array.from({ length: count }, (_, i) => i % 2 ? fn(i) : `${fn(i)}\n${call(i)}`).join("\n")}\n`)
const r = Bun.spawnSync(["bun", path.join(import.meta.dir, "compare.ts"), "--cases", "40", "--seed", String(seed), out])
const lines = (r.stdout.toString() + r.stderr.toString()).trim().split("\n").filter((l) => !/^same +call\d+:|^skipped +(either|apply): .*generic function$|inputs skipped|^not reached/.test(l.trim()))
const same = lines.filter((l) => l.startsWith("same")).length
console.log(`seed ${seed}: ${same} of ${count} functions same`)
for (const l of lines) if (!l.startsWith("same")) console.log(`  ${l.slice(0, 420)}`)
process.exitCode = same === count ? 0 : 1
