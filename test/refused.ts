// bun test/refused.ts  Code without an exact counterpart has to be refused, with the right reason.
import * as fs from "node:fs"
import * as path from "node:path"
import { convert } from "../src/package.ts"

const HEAD = `import { Array as Arr, Console, Context, Data, Deferred, Effect, Fiber, Layer, Option, Ref, Schedule } from "effect"
class Bad extends Data.TaggedError("Bad")<{ readonly n: number }> {}
const bad = (n: number): Effect.Effect<number, Bad> => n > 1 ? Effect.fail(new Bad({ n })) : Effect.succeed(n)
class Out extends Context.Service<Out, { readonly say: (n: number) => Effect.Effect<void> }>()("Out") {}
const OutLive = Layer.succeed(Out)({ say: (n) => Console.log(\`say \${n}\`) })
const say = (n: number) => Console.log(\`n \${n}\`)
const slow = (n: number) => Effect.sleep(n).pipe(Effect.as(n))
const late = (n: number): Effect.Effect<number, Bad> => Effect.sleep(n).pipe(Effect.andThen(bad(n)))
const sometimes = (n: number): Effect.Effect<number> => Effect.gen(function* () { if (n > 1) yield* Effect.sleep(n); return n })
const early = (n: number): Effect.Effect<number> => Effect.gen(function* () { if (n > 1) return n; yield* Effect.sleep(n); return n })
const forever = (n: number): Effect.Effect<number> => Effect.gen(function* () { while (n > 0) { yield* Effect.sleep(1) } return n })
const again = (n: number): Effect.Effect<number> => Effect.sleep(1).pipe(Effect.flatMap(() => again(n + 1)))
const either = (a: Effect.Effect<number>, b: Effect.Effect<number>) => Effect.raceFirst(a, b)
`
const cases: Record<string, [reason: string, program: string]> = {
  "both sides of a race can fail": ["Effect.race with an effect that can fail", "Effect.race(late(1), late(2))"],
  "one side of a race can fail": ["Effect.race with an effect that can fail", "Effect.race(slow(1), late(2))"],
  "race options": ["Effect.race with options", "Effect.race(slow(1), slow(2), { onWinner: () => {} })"],
  "repeat returns the schedule's output": ["schedule", "Effect.succeed(5).pipe(Effect.repeat(Schedule.recurs(2)))"],
  "delayed retry": ["schedule", "bad(1).pipe(Effect.retry(Schedule.exponential(10)))"],
  "retry condition": ["schedule", "bad(1).pipe(Effect.retry({ times: 2, while: (e) => e.n > 3 }))"],
  "concurrent zip": ["Effect.zip with options", "Effect.zip(bad(1), bad(1), { concurrent: true })"],
  "all with discard": ["option discard", "Effect.all([bad(1), bad(1)], { discard: true })"],
  "catchTag with a fallback": ["Effect.catchTag with options", "bad(1).pipe(Effect.catchTag(\"Bad\", () => Effect.succeed(1), () => Effect.succeed(2)))"],
  "fiber": ["Effect.forkChild", "Effect.forkChild(Effect.succeed(1))"],
  "promise": ["Effect.promise", "Effect.promise(() => Promise.resolve(1))"],
  "concurrent output": ["at the same time that print", "Effect.all([Console.log(\"a\"), Console.log(\"b\")], { concurrency: 2 })"],
  "concurrent output in a function": ["at the same time that print", "Effect.forEach([1, 2], say, { concurrency: \"unbounded\" })"],
  "concurrent output in a service": ["at the same time that print", "Effect.gen(function* () { const o = yield* Out; return yield* Effect.forEach([1, 2], (n) => o.say(n), { concurrency: 2 }) }).pipe(Effect.provide(OutLive))"],
  "race with output": ["at the same time that print", "Effect.raceFirst(slow(5), slow(1).pipe(Effect.tap(() => Console.log(\"b\"))))"],
  "race without waiting": ["both finish without waiting", "Effect.raceFirst(Effect.succeed(1), Effect.succeed(2))"],
  "race that may not wait": ["both finish without waiting", "Effect.raceFirst(sometimes(1), Effect.succeed(2))"],
  "race that ends before it waits": ["both finish without waiting", "Effect.raceFirst(early(1), Effect.succeed(2))"],
  "race with an endless loop": ["waits in an endless loop", "Effect.raceFirst(slow(5), forever(1))"],
  "race with an endless recursion": ["waits in an endless loop", "Effect.raceFirst(slow(5), again(1))"],
  "failure stops an endless loop": ["waits in an endless loop", "Effect.all([bad(2), forever(1)], { concurrency: 2 })"],
  "two late failures": ["wait and can fail", "Effect.all([late(5), late(1)], { concurrency: 2 })"],
  "late failures in a list": ["wait and can fail", "Effect.forEach([5, 1], late, { concurrency: 2 })"],
  "concurrent change": ["change something they share", "Effect.gen(function* () { let c = 0; yield* Effect.forEach([1, 2], (n) => Effect.sync(() => { c = c * 2 + n }), { concurrency: 2 }); return c })"],
  "concurrent list": ["change something they share", "Effect.gen(function* () { const l: Array<number> = []; yield* Effect.forEach([1, 2], (n) => Effect.sync(() => { l.push(n) }), { concurrency: 2 }); return l.length })"],
  "concurrent ref": ["change something they share", "Effect.gen(function* () { const r = yield* Ref.make(0); yield* Effect.all([Ref.update(r, (n) => n + 1), Ref.update(r, (n) => n * 5)], { concurrency: 2 }); return yield* Ref.get(r) })"],
  "all with a limit": ["fewer at a time", "Effect.all([slow(1), slow(2), slow(3)], { concurrency: 2 })"],
  "effect from outside": ["passed in from outside", "either(slow(1), slow(2))"],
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
const id = <A>(a: A): A => a
const firstOf = <A>(xs: ReadonlyArray<A>): A => xs[0]!
const with_ = <A>(a: A, f: (a: A) => void): A => { f(a); return a }
const keep = <A>(xs: Array<A>, a: A): void => { xs.push(a) }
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
  mappedWithPlace: `${boxes}; const m = l.map((x, i) => x); m[0]!.count = 7; return l[0]!.count`,
  fromIterable: `${list}; const m = Arr.fromIterable(l); m.push(1); return l.length`,
  taken: `${boxes}; const m = Arr.take(l, 1); m[0]!.count = 7; return l[0]!.count`,
  kept: `${boxes}; const m = Arr.filter(l, (x) => x.count > 0); m[0]!.count = 7; return l[0]!.count`,
  unpacked: `const o: Outer = { inner: { count: n } }; const { inner } = o; inner.count = 7; return o.inner.count`,
  unpackedList: `${boxes}; for (const { count } of l) { l[0]!.count = count + 1 } const [x] = l; x!.count = 7; return l[0]!.count`,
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
  found: `${boxes}; const x = l.find((y) => y.count === n); if (x !== undefined) { x.count = 9 } return l[0]!.count`,
  atPlace: `${boxes}; const x = l.at(0); if (x !== undefined) { x.count = 9 } return l[0]!.count`,
  sliced: `${boxes}; const m = l.slice(0); m[0]!.count = 7; return l[0]!.count`,
  flat: `${boxes}; const m = l.flatMap((x) => [x]); m[0]!.count = 7; return l[0]!.count`,
  callback: `${boxes}; const i = l.findIndex((x) => { x.count = 9; return true }); return l[0]!.count + i`,
  generic: `${box}; const b = id(a); b.count = 9; return a.count`,
  genericFirst: `${boxes}; const b = firstOf(l); b.count = 9; return l[0]!.count`,
  passedChange: `${box}; const b = with_(a, (x) => { x.count = 9 }); return a.count + b.count`,
  passedBoth: `${box}; const b = with_(a, () => { a.count = 9 }); return a.count + b.count`,
  passedBothRead: `${box}; const at = (b: Box, f: () => void): number => { f(); return b.count }; return at(a, () => { a.count = 9 })`,
  passedList: `${list}; const i = l.findIndex((x) => { l.push(x); return l.length > 5 }); return i`,
  genericPush: `${box}; const l: Array<Box> = []; keep(l, a); a.count = 9; return l[0]!.count`,
  piped: `${box}; const o = Option.some(a).pipe(Option.filter((x) => x.count > 0)); if (Option.isSome(o)) { o.value.count = 9 } return a.count`,
  ref: `const r = yield* Ref.make<Box>({ count: n }); const a = yield* Ref.get(r); a.count = 9; return (yield* Ref.get(r)).count`,
  laterEffect: `const l: Array<number> = [n]; const add = Effect.sync(() => { l.push(1) }); const a: Bag = { items: l }; yield* add; return a.items.length`
}

const dir = path.join(import.meta.dir, "..", "out", "refused")
fs.mkdirSync(dir, { recursive: true })
let bad = 0
const expect = async (name: string, reason: string, program: string): Promise<void> => {
  const file = path.join(dir, `${name.replace(/\W+/g, "_")}.ts`)
  fs.writeFileSync(file, program)
  const { refused } = await convert(file, "refused")
  const got = refused.length > 0 ? refused.map((r) => `${r.file}:${r.line}: ${r.why}`).join("; ") : "converted"
  if (!got.includes(reason) || !/\.ts:\d+/.test(got)) { bad++; console.log(`WRONG ${name}: ${got}`) }
}
const todo = Object.entries(cases).map(([name, [reason, body]]) => () => expect(name, reason, `${HEAD}const stop = (n: number) => Effect.fail(new Bad({ n }))\nconst program = Effect.gen(function* () {\n  yield* ${body}\n})\nEffect.runPromise(program)\n`))
for (const [name, body] of Object.entries(shared)) {
  const f = body.includes("yield*") ? `Effect.gen(function* () { ${body} })` : `Effect.sync(() => g(n))\nconst g = (n: number): number => { ${body} }`
  todo.push(() => expect(`shared ${name}`, "change", `${HEAD}${SHARED}const f = (n: number) => ${f}\nEffect.runPromise(f(1).pipe(Effect.flatMap((x) => Console.log(\`\${x}\`))))\n`))
}
// the first problem doesn't hide the others
todo.push(() => expect("every problem", "rest of a destructured value", `${HEAD}const a = (n: number) => new Map([[n, 1]]).size
const b = (n: number): number => a(n) + 1
const c = (n: number) => { const { x, ...rest } = { x: n, y: 1 }; return x + rest.y }
Effect.runPromise(Console.log(\`\${b(1)} \${c(2)}\`))
`))
// a global object is there once
for (const [n, f, call] of [["pushed", "(n: number): number => { xs.push(n); return xs.length }", "f(1)"], ["passed", "(l: Array<number>): number => { l.push(1); return l.length }", "f(xs)"], ["renamed", "(n: number): number => { const o = xs; o.push(n); return xs.length }", "f(1)"]] as const)
  todo.push(() => expect(`global ${n}`, "xs, which is there once", `${HEAD}const xs: Array<number> = [1]\nconst f = ${f}\nEffect.runPromise(Console.log(\`\${${call}} \${${call}} \${xs.length}\`))\n`))
// what a function of the library can't do is said where it is called
todo.push(() => expect("inside the library", "inside_the_library.ts:14: for loop over fractions, in js/Array/slice of the library", `${HEAD}const a = (xs: ReadonlyArray<number>, n: number): number => xs.slice(n / 2).length\nEffect.runPromise(Console.log(\`\${a([1], 2)}\`))\n`))
todo.push(() => expect("functions in functions", "several places", `${HEAD}const twice = (n: number, f: (n: number) => boolean): boolean => f(n) && f(n + 1)
const a = (xs: ReadonlyArray<number>, n: number): boolean => twice(n, (x) => xs.every((y) => y > x))
Effect.runPromise(Console.log(\`\${a([1], 2)}\`))\n`))
todo.push(() => expect("a step that would be left out", "`continue` in a for loop", `${HEAD}const a = (n: number): number => { let s = 0; for (let i = n; i > 0; i--) { if (i % 3 === 0) continue; s += i } return s }\nEffect.runPromise(Console.log(\`\${a(5)}\`))\n`))
todo.push(() => expect("a loop without an end", "without all of its three parts", `${HEAD}const a = (n: number): number => { for (let i = 0; ; i++) if (i * i > n) return i }\nEffect.runPromise(Console.log(\`\${a(5)}\`))\n`))
// what a schema asks for and Blood wouldn't check
const schemas: Record<string, [reason: string, schema: string, rest?: string]> = {
  "a check of its own": ["a check of its own", "Schema.Struct({ a: Schema.String.check(Schema.makeFilter((s) => s.length > 2)) })"],
  "a check over all fields": ["a check of its own", "Schema.Struct({ a: Schema.Number, b: Schema.Number }).check(Schema.makeFilter((x) => x.a < x.b))"],
  "pattern": ["the check isPattern", "Schema.String.check(Schema.isPattern(/a/))"],
  "isInt too late": ["put isInt first", "Schema.Number.check(Schema.isGreaterThan(1), Schema.isInt())"],
  "another value": ["turns its value into another", "Schema.Struct({ a: Schema.NumberFromString })"],
  "a default": ["turns its value into another", "Schema.Struct({ a: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed(\"x\"))) })"],
  "tuple": ["a tuple", "Schema.Tuple([Schema.String, Schema.Number])"],
  "any keys": ["type { readonly [x: string]: number; }", "Schema.Struct({ a: Schema.Record(Schema.String, Schema.Number) })"],
  "text or number": ["union string | number", "Schema.Union([Schema.String, Schema.Number])"],
  "two fixed fields or null": ["several fixed fields", "Schema.NullOr(Schema.TaggedStruct(\"A\", { a: Schema.Literal(\"b\") }))"],
  "two tags": ["told apart by _tag alone", "Schema.Struct({ x: U })", "const U = Schema.Union([Schema.TaggedStruct(\"A\", { k: Schema.Literal(\"k\") }), Schema.TaggedStruct(\"B\", { k: Schema.String })])\ntype U = typeof U.Type"],
  "JSON in JSON": ["JSON inside of JSON", "Schema.Struct({ a: Schema.fromJsonString(Schema.Struct({ b: Schema.Number })) })"],
  "a program that doesn't start": ["the program doesn't start: error: no database", "Schema.String", "const db = (() => { throw new Error(\"no database\") })()"]
}
const decodes: Record<string, [reason: string, body: string]> = {
  "options": ["decoding with options", "Schema.decodeUnknownEffect(Schema.fromJsonString(S), { errors: \"all\" })(text)"],
  "options at the call": ["decoding with options", "decode(text, { errors: \"all\" })"],
  "a value": ["put `Schema.fromJsonString(..)`", "Schema.decodeUnknownEffect(S)(text)"],
  "a schema of a function": ["made from values of the function around it", "Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.String.check(Schema.isMinLength(text.length))))(text)"]
}
const schema = (name: string, reason: string, s: string, f: string, rest = "") => todo.push(() => expect(`schema: ${name}`, reason, `import { Effect, Schema } from "effect"\n${rest}\nconst S = ${s}\nconst decode = Schema.decodeUnknownEffect(Schema.fromJsonString(S))\nexport const f = (text: string) => ${f}\n`))
for (const [name, [reason, s, rest]] of Object.entries(schemas)) schema(name, reason, s, "decode(text)", rest)
for (const [name, [reason, body]] of Object.entries(decodes)) schema(name, reason, "Schema.Struct({ a: Schema.Number })", body)
for (const f of todo) await f()
const all = todo.length
console.log(`refusals: ${all - bad} of ${all} as expected`)
process.exitCode = bad ? 1 : 0
