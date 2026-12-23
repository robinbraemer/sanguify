// bun test/refused.ts  Code without an exact counterpart has to be refused, with the right reason.
import * as fs from "node:fs"
import * as path from "node:path"
import { convertFile } from "../src/package.ts"

const HEAD = `import { Console, Context, Data, Deferred, Effect, Fiber, Layer, Option, Ref, Schedule } from "effect"
class Bad extends Data.TaggedError("Bad")<{ readonly n: number }> {}
const bad = (n: number): Effect.Effect<number, Bad> => n > 1 ? Effect.fail(new Bad({ n })) : Effect.succeed(n)
`
const cases: Record<string, [reason: string, program: string]> = {
  "both sides of a race can fail": ["Effect.race with an effect that can fail", "Effect.race(bad(1), bad(2))"],
  "one side of a race can fail": ["Effect.race with an effect that can fail", "Effect.race(Effect.succeed(1), bad(2))"],
  "race options": ["Effect.race with options", "Effect.race(Effect.succeed(1), Effect.succeed(2), { onWinner: () => {} })"],
  "repeat returns the schedule's output": ["schedule", "Effect.succeed(5).pipe(Effect.repeat(Schedule.recurs(2)))"],
  "delayed retry": ["schedule", "bad(1).pipe(Effect.retry(Schedule.exponential(10)))"],
  "retry condition": ["schedule", "bad(1).pipe(Effect.retry({ times: 2, while: (e) => e.n > 3 }))"],
  "concurrent zip": ["Effect.zip with options", "Effect.zip(bad(1), bad(1), { concurrent: true })"],
  "all with discard": ["option discard", "Effect.all([bad(1), bad(1)], { discard: true })"],
  "catchTag with a fallback": ["Effect.catchTag with options", "bad(1).pipe(Effect.catchTag(\"Bad\", () => Effect.succeed(1), () => Effect.succeed(2)))"],
  "fiber": ["Effect.forkChild", "Effect.forkChild(Effect.succeed(1))"],
  "promise": ["Effect.promise", "Effect.promise(() => Promise.resolve(1))"],
  "never succeeds": ["function whose effect never succeeds", "stop(2)"]
}
// JavaScript hands on the same object here, so a copy would lose the change
const SHARED = `interface Box { count: number }
interface Outer { inner: Box }
interface Bag { items: Array<number> }
const bump = (b: Box): void => { b.count = b.count + 1 }
const both = (a: Box, b: Box): number => { a.count = a.count + 1; return b.count }
const same = (b: Box): Box => b
const wrap = (xs: ReadonlyArray<number>): { readonly items: ReadonlyArray<number> } => ({ items: xs })
const store = (b: Bag, xs: Array<number>): void => { b.items = xs }
const total = (xs: ReadonlyArray<number>): number => xs.reduce((a, b) => a + b, 0)
`
const box = "const a: Box = { count: n }", bag = "const a: Bag = { items: [n] }", list = "const l: Array<number> = [n]", boxes = "const l: Array<Box> = [{ count: n }]"
const shared: Record<string, string> = {
  name: `${box}; const b = a; b.count = b.count + 1; return a.count`,
  original: `${box}; const b = a; a.count = a.count + 1; return b.count`,
  increment: `${box}; const b = a; b.count++; return a.count`,
  field: `${box}; const o: Outer = { inner: a }; a.count = a.count + 1; return o.inner.count`,
  shorthand: `const inner: Box = { count: n }; const o: Outer = { inner }; inner.count = 5; return o.inner.count`,
  element: `${boxes}; const x = l[0]!; x.count = x.count + 1; return l[0]!.count`,
  inList: `${box}; const l: Array<Box> = [a]; a.count = a.count + 1; return l[0]!.count`,
  pushed: `${box}; const l: Array<Box> = []; l.push(a); a.count = a.count + 1; return l[0]!.count`,
  loop: `${boxes}; for (const x of l) { x.count = x.count + 1 } return l[0]!.count`,
  each: `${boxes}; l.forEach((x) => { x.count = x.count + 1 }); return l[0]!.count`,
  part: `const o: Outer = { inner: { count: n } }; const x = o.inner; x.count = x.count + 1; return o.inner.count`,
  spread: `const o: Outer = { inner: { count: n } }; const p = { ...o }; p.inner.count = 7; return o.inner.count`,
  spreadList: `${boxes}; const m = [...l]; m[0]!.count = 7; return l[0]!.count`,
  filtered: `${boxes}; const m = l.filter((x) => x.count === x.count); m[0]!.count = 7; return l[0]!.count`,
  mapped: `${boxes}; const m = l.map((x) => x); m[0]!.count = 7; return l[0]!.count`,
  returned: `${box}; const b = same(a); b.count = b.count + 1; return a.count`,
  twice: `${box}; return both(a, a)`,
  choice: `${box}; const b: Box = { count: 1 }; const c = n > 0 ? a : b; c.count = c.count + 1; return a.count`,
  assigned: `${box}; let b: Box = { count: 0 }; b = a; b.count = b.count + 1; return a.count`,
  option: `${box}; const o = Option.some(a); a.count = 9; return Option.isSome(o) ? o.value.count : 0`,
  list: `${list}; const m = l; m.push(1); return l.length`,
  listField: `${bag}; const l = a.items; l.push(1); return a.items.length`,
  listInField: `${list}; const a: Bag = { items: l }; l.push(1); return a.items.length`,
  fieldOfList: `${list}; const a: Bag = { items: l }; a.items.push(1); return l.length`,
  readonlyList: `${list}; const r: ReadonlyArray<number> = l; l.push(1); return r.length`,
  wrapped: `${list}; const w = wrap(l); l.push(1); return w.items.length`,
  stored: `const a: Bag = { items: [] }; ${list}; store(a, l); l.push(1); return a.items.length`,
  inLoop: `${box}; const l: Array<Box> = []; for (let i = 0; i < 3; i++) { a.count = i; l.push(a) } return l[0]!.count`,
  ref: `const r = yield* Ref.make<Box>({ count: n }); const a = yield* Ref.get(r); a.count = 9; return (yield* Ref.get(r)).count`,
  laterEffect: `const l: Array<number> = [n]; const add = Effect.sync(() => { l.push(1) }); const a: Bag = { items: l }; yield* add; return a.items.length`
}

const dir = path.join(import.meta.dir, "..", "out", "refused")
fs.mkdirSync(dir, { recursive: true })
let bad = 0
const expect = (name: string, reason: string, program: string): void => {
  const file = path.join(dir, `${name.replace(/\W+/g, "_")}.ts`)
  fs.writeFileSync(file, program)
  const r = convertFile(file, "refused", false)
  const got = "refused" in r ? r.refused.join("; ") : "converted"
  if (!got.includes(reason) || !/\.ts:\d+/.test(got)) { bad++; console.log(`WRONG ${name}: ${got}`) }
}
for (const [name, [reason, body]] of Object.entries(cases)) expect(name, reason, `${HEAD}const stop = (n: number) => Effect.fail(new Bad({ n }))\nconst program = Effect.gen(function* () {\n  yield* ${body}\n})\nEffect.runPromise(program)\n`)
for (const [name, body] of Object.entries(shared)) {
  const f = body.includes("yield*") ? `Effect.gen(function* () { ${body} })` : `Effect.sync(() => g(n))\nconst g = (n: number): number => { ${body} }`
  expect(`shared ${name}`, "change", `${HEAD}${SHARED}const f = (n: number) => ${f}\nEffect.runPromise(f(1).pipe(Effect.flatMap((x) => Console.log(\`\${x}\`))))\n`)
}
const all = Object.keys(cases).length + Object.keys(shared).length
console.log(`refusals: ${all - bad} of ${all} as expected`)
process.exitCode = bad ? 1 : 0
