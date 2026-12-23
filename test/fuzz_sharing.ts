// bun test/fuzz_sharing.ts [--seed N] [--count N]  random functions that pass changing objects around: converted exactly or refused, never wrong
import * as path from "node:path"
const arg = (n: string, d: number) => { const i = process.argv.indexOf(n); return i < 0 ? d : Number(process.argv[i + 1]) }
const seed = arg("--seed", 1), count = arg("--count", 120)
let s = seed * 7919 + 1
const rnd = (n: number) => { s = (s * 48271) % 2147483647; return Math.floor(s / 7) % n }
const pick = <A>(xs: ReadonlyArray<A>): A => xs[rnd(xs.length)]!

/** Every function has types of its own, because one change concerns all values of that type. */
const fn = (i: number): string => {
  const B = `Box${i}`, P = `Pair${i}`, c = `c${i}`, left = `l${i}`, all = `all${i}`
  const vars: Record<"box" | "pair" | "list", string[]> = { box: ["b0"], pair: [], list: [] }
  let n = 0, calls = new Set<string>()
  const box = (): string => pick([() => pick(vars.box), () => pick(vars.box), () => `{ ${c}: ${rnd(9)} }`, () => vars.pair.length ? `${pick(vars.pair)}.${left}` : pick(vars.box), () => vars.list.length ? `${pick(vars.list)}[0]!` : pick(vars.box), () => { calls.add("same"); return `same${i}(${pick(vars.box)})` }, () => `(n > 3 ? ${pick(vars.box)} : ${pick(vars.box)})`])()
  const list = (): string => vars.list.length === 0 || rnd(3) === 0 ? `[${box()}]` : pick([() => pick(vars.list), () => `[...${pick(vars.list)}]`, () => `${pick(vars.list)}.filter((v) => v.${c} < 1000)`, () => `${pick(vars.list)}.map((v) => v)`, () => `[${box()}, ...${pick(vars.list)}]`])()
  const add = (kind: "box" | "pair" | "list", type: string, value: string): string => { const v = `${kind[0]}${++n}`; vars[kind].push(v); return `${pick(["const", "let"])} ${v}: ${type} = ${value}` }
  const step = (d: number): string => pick([
    () => add("box", B, box()),
    () => add("list", `Array<${B}>`, list()),
    () => add("pair", P, vars.pair.length && rnd(3) === 0 ? `{ ...${pick(vars.pair)} }` : `{ ${left}: ${box()}, ${all}: ${list()} }`),
    () => `${pick(vars.box)}.${c} += ${1 + rnd(5)}`,
    () => `${pick(vars.box)}.${c}++`,
    () => { calls.add("bump"); return `bump${i}(${pick(vars.box)})` },
    () => vars.list.length ? `${pick(vars.list)}.push(${box()})` : `${pick(vars.box)}.${c} = n`,
    () => vars.pair.length ? `${pick(vars.pair)}.${pick([`${left}.${c} = 3`, `${left} = ${box()}`, `${all}.push(${box()})`])}` : `${pick(vars.box)}.${c} = 2`,
    () => d ? `for (let i${n} = 0; i${n} < 2; i${n}++) {\n    ${inner(d)}\n  }` : `${pick(vars.box)}.${c} = 4`
  ])()
  // names from inside a loop end with it
  const inner = (d: number): string => { const old = Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, [...v]])) as typeof vars; const out = Array.from({ length: 1 + rnd(3) }, () => step(d - 1)).join("\n    "); Object.assign(vars, old); return out }
  const steps = Array.from({ length: 2 + rnd(3) }, () => step(1))
  const seen = [...vars.box.map((v) => `${v}.${c}`), ...vars.pair.flatMap((v) => [`${v}.${left}.${c}`, `${v}.${all}.length`]), ...vars.list.map((v) => `${v}.reduce((s, v) => s * 3 + v.${c}, 0)`)]
  const helpers = [calls.has("same") && `const same${i} = (b: ${B}): ${B} => b`, calls.has("bump") && `const bump${i} = (b: ${B}): void => { b.${c} += 10 }`].filter(Boolean)
  return [`interface ${B} { ${c}: number }`, `interface ${P} { ${left}: ${B}; ${all}: Array<${B}> }`, ...helpers, `const f${i} = (n: number): string => {`, `  const b0: ${B} = { ${c}: n % 100 }`, ...steps.map((l) => `  ${l}`), `  return \`${seen.map((e) => `\${${e}}`).join(" ")}\``, "}"].join("\n")
}
const out = path.join(import.meta.dir, "..", "out", "fuzz", `sharing${seed}.ts`)
await Bun.write(out, `export {}\n${Array.from({ length: count }, (_, i) => fn(i)).join("\n")}\n`)
const r = Bun.spawnSync(["bun", path.join(import.meta.dir, "compare.ts"), "--cases", "10", "--seed", String(seed), out])
/** A function counts as refused only for what this test is about, in it or in its helper. */
const WHY = /^skipped +(?:f|same|bump)(\d+): .*(, which changes|change of an element through \w+)$/
const lines = (r.stdout.toString() + r.stderr.toString()).trim().split("\n").filter((l) => !/^same +(same|bump)\d+:/.test(l))
const same = lines.filter((l) => l.startsWith("same")).length, refused = new Set(lines.flatMap((l) => l.match(WHY)?.[1] ?? [])).size
const ok = same + refused === count && same > count / 10
console.log(`sharing ${seed}: ${same} converted and same, ${refused} refused, ${count - same - refused} wrong`)
if (!ok) for (const l of lines) if (!l.startsWith("same") && !WHY.test(l)) console.log(`  ${l.slice(0, 420)}`)
process.exitCode = ok ? 0 : 1
