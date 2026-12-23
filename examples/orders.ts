import { Console, Context, Data, Effect, Layer, Option } from "effect"

interface Item { readonly sku: string; readonly price: number }
interface Line { readonly item: Item; readonly quantity: number }
type Discount =
  | { readonly _tag: "Percent"; readonly percent: number }
  | { readonly _tag: "Fixed"; readonly amount: number }

class OutOfStock extends Data.TaggedError("OutOfStock")<{ readonly sku: string; readonly missing: number }> {}
class EmptyOrder extends Data.TaggedError("EmptyOrder")<{}> {}

class Stock extends Context.Service<Stock, {
  readonly available: (sku: string) => Effect.Effect<number>
}>()("Stock") {}

const StockLive = Layer.succeed(Stock, {
  available: (sku) => Effect.succeed(sku.length * 10)
})

const discounted = (total: number, discount: Discount): number => {
  switch (discount._tag) {
    case "Percent": return total - total * discount.percent / 100
    case "Fixed": return Math.max(0, total - discount.amount)
  }
}

const cheapest = (lines: ReadonlyArray<Line>): Option.Option<Line> => {
  let best: Option.Option<Line> = Option.none()
  for (const line of lines) {
    if (Option.isNone(best) || line.item.price < best.value.item.price) best = Option.some(line)
  }
  return best
}

const reserve = (line: Line) => Effect.gen(function* () {
  const stock = yield* Stock
  const left = yield* stock.available(line.item.sku)
  if (left < line.quantity) {
    return yield* Effect.fail(new OutOfStock({ sku: line.item.sku, missing: line.quantity - left }))
  }
  return line.item.price * line.quantity
})

const checkout = (lines: ReadonlyArray<Line>, discount: Discount) => Effect.gen(function* () {
  if (lines.length === 0) return yield* Effect.fail(new EmptyOrder())
  const amounts = yield* Effect.forEach(lines, reserve, { concurrency: 4 })
  const total = amounts.reduce((sum, x) => sum + x, 0)
  return discounted(total, discount)
})

const program = Effect.gen(function* () {
  const lines: Array<Line> = []
  for (let i = 1; i <= 4; i++) {
    lines.push({ item: { sku: `item-${i}`, price: i * 2.5 }, quantity: i * 3 })
  }
  const count = lines.length
  const total = yield* checkout(lines, { _tag: "Percent", percent: 10 })
  yield* Console.log(`${count} lines, total ${total}`)
  const best = Option.match(cheapest(lines), { onNone: () => "nothing", onSome: (line) => line.item.sku })
  yield* Console.log(`cheapest: ${best}`)
  lines.push({ item: { sku: "x", price: 1 }, quantity: 99 })
  const again = yield* checkout(lines, { _tag: "Fixed", amount: 5 }).pipe(
    Effect.map((sum) => `total ${sum}`),
    Effect.catchTag("OutOfStock", (e) => Effect.succeed(`${e.sku} is missing ${e.missing}`)),
    Effect.catchTag("EmptyOrder", () => Effect.succeed("empty"))
  )
  yield* Console.log(again)
})

Effect.runPromise(program.pipe(Effect.provide(StockLive)))
