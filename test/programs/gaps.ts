// Two functions can't be converted. test/gaps.ts writes them in Blood, rightly and wrongly.
import { Data, Effect } from "effect"

class Bad extends Data.TaggedError("Bad")<{ readonly n: number }> {}

const twice = (n: number): number => n * 2
const half = (n: number): number => { const { x, ...rest } = { x: twice(n), by: 4 }; return x / rest.by }
const check = (n: number) => Effect.gen(function* () {
  const { a, ...rest } = { a: n, by: 1 }
  if (a > 5) return yield* new Bad({ n: a })
  return a + rest.by
})
const add = (xs: Array<number>, n: number): number => { const [x, ...rest] = [n, 1]; xs.push(x * rest[0]!); return xs.length }

/** Not in Blood because of its type. */
export const sizes = (m: ReadonlyMap<string, number>): number => m.size
export const safe = (n: number) => check(n).pipe(Effect.catchTag("Bad", (e) => Effect.succeed(-e.n)))
export const quarter = (n: number): number => half(n) / 2
export const grown = (n: number): number => { const xs = [1, 2]; return add(xs, n) + xs.length }
export const alone = (s: string): string => s + "!"
