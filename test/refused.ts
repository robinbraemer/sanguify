// bun test/refused.ts  Code without an exact counterpart has to be refused, with the right reason.
import * as fs from "node:fs"
import * as path from "node:path"
import { convertFile } from "../src/package.ts"

const HEAD = `import { Console, Context, Data, Deferred, Effect, Fiber, Layer, Schedule } from "effect"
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
const dir = path.join(import.meta.dir, "..", "out", "refused")
fs.mkdirSync(dir, { recursive: true })
let bad = 0
for (const [name, [reason, body]] of Object.entries(cases)) {
  const file = path.join(dir, `${name.replace(/\W+/g, "_")}.ts`)
  fs.writeFileSync(file, `${HEAD}const stop = (n: number) => Effect.fail(new Bad({ n }))\nconst program = Effect.gen(function* () {\n  yield* ${body}\n})\nEffect.runPromise(program)\n`)
  const r = convertFile(file, "refused", false)
  const got = "refused" in r ? r.refused.join("; ") : "converted"
  if (!got.includes(reason) || !/\.ts:\d+/.test(got)) { bad++; console.log(`WRONG ${name}: ${got}`) }
}
console.log(`refusals: ${Object.keys(cases).length - bad} of ${Object.keys(cases).length} as expected`)
process.exitCode = bad ? 1 : 0
