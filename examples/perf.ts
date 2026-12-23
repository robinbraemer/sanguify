import { Console, Context, Data, Effect, Layer } from "effect"

class TooMany extends Data.TaggedError("TooMany")<{ readonly by: number }> {}
interface Line { readonly id: number; readonly price: number; readonly quantity: number }

class Stock extends Context.Service<Stock, {
  readonly available: (id: number) => Effect.Effect<number>
}>()("Stock") {}
const StockLive = Layer.succeed(Stock, {
  available: (id) => Effect.succeed((id * 7919) % 100)
})

const reserve = (line: Line) => Effect.gen(function* () {
  const stock = yield* Stock
  const left = yield* stock.available(line.id)
  if (left < line.quantity) return yield* Effect.fail(new TooMany({ by: line.quantity - left }))
  return line.price * line.quantity
})

const makeLines = (count: number): ReadonlyArray<Line> => {
  const lines: Array<Line> = []
  for (let i = 0; i < count; i++) lines.push({ id: i, price: i % 50 + 0.25, quantity: i % 60 })
  return lines
}

const program = Effect.gen(function* () {
  const lines = makeLines(2000000)
  let sold = 0
  let refused = 0
  for (const line of lines) {
    const value = yield* reserve(line).pipe(
      Effect.catchTag("TooMany", (e) => Effect.sync(() => {
        refused += e.by
        return 0
      }))
    )
    sold += value
  }
  yield* Console.log(`sold ${sold} refused ${refused}`)
})

Effect.runPromise(program.pipe(Effect.provide(StockLive)))
