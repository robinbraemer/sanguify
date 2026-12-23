// a program in several files, with the same names in two of them
import { Console, Effect } from "effect"
import { Low, type Line, price, total } from "./files/shop/price.ts"
import * as Stock from "./files/stock.ts"

const line = (name: string, count: number): Line => ({ name, count })
const order = (lines: ReadonlyArray<Line>) => Effect.gen(function* () {
  for (const l of lines) yield* Stock.take(l.name, l.count)
  return total(lines)
})
const cheapest = (lines: ReadonlyArray<Line>): number => lines.reduce((least, l) => Math.min(least, price(l.name)), 1000)
const label = (n: number): string => `${n} in ${Stock.label(n)}`

const lines = [line("pen", 2), line("book", 1)]
Effect.runPromise(Effect.gen(function* () {
  yield* Console.log(`${yield* order(lines)} ${cheapest(lines)} ${label(3)}`)
  yield* Console.log(`${yield* order([line("pen", 99)]).pipe(Effect.catchTag("Low", (e: Low) => Effect.succeed(-e.left)))}`)
}))
