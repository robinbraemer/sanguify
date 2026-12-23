# transfuse

Transfuse turns [Effect](https://effect.website) TypeScript into readable, native [Blood](https://github.com/anomalyco/blood).

You write this:

```ts
const reserve = (line: Line) => Effect.gen(function* () {
  const stock = yield* Stock
  const left = yield* stock.available(line.item.sku)
  if (left < line.quantity) {
    return yield* Effect.fail(new OutOfStock({ sku: line.item.sku, missing: line.quantity - left }))
  }
  return line.item.price * line.quantity
})
```

and get this:

```blood
fn reserve(line: Line) -> f64 needs { Stock } fails { OutOfStock } {
    let left = Stock.available(line.item.sku)
    if left < line.quantity {
        fail OutOfStock { sku: line.item.sku.clone(), missing: line.quantity - left }
    }
    line.item.price * line.quantity.to_f64()
}
```

The output is ordinary Blood: structs, enums, services and layers. There is no JavaScript engine, garbage collector or Effect runtime inside. The whole example is in [`examples/orders.ts`](examples/orders.ts) and [`examples/orders.blood`](examples/orders.blood).

Transfuse covers a subset of Effect and is an experiment, not a production tool. Code it can't convert is refused with the file, the line and the reason.

## Why it works

An Effect type already says what a Blood signature needs to say.

| Effect | Blood |
|---|---|
| `Effect<A, E, R>` | `-> A needs { R } fails { E }` |
| `Context.Tag`, `Layer.succeed`, `Effect.provide` | `service`, `layer`, `provide` |
| `yield*` | a call, with `?` if it can fail |
| `Effect.catchTag`, `Effect.catchTags` | `try { } catch { }` |
| `Effect.all`, `Effect.forEach` with `concurrency` | `all { }`, `scope` and `fork` |
| `Data.TaggedError`, tagged unions | `struct`, `enum` |

TypeScript infers the types and Transfuse reads them. It also works out which numbers can be integers (`i64`) and which need fractions (`f64`), and where a value can be borrowed instead of copied.

## Quick start

You need [Bun](https://bun.sh) and Blood 0.0.19 on your `PATH`.

```sh
bun install
bun src/cli.ts examples/orders.ts out/orders
cd out/orders && blood run
```

```
4 lines, total 202.5
cheapest: item-1
x is missing 89
```

A program is one file that ends in `Effect.runPromise`, `Effect.runSync` or `Effect.runFork`.

Text output matches the original exactly. If a program turns fractional numbers into text, that takes one small extra file, `exact.blood`. With `--native` the file is left out and Blood formats those numbers itself, so very large and very small ones look different (`1e17` instead of `100000000000000000`).

## Is the result the same?

Run your own functions both ways and see:

```sh
bun run compare examples/orders.ts
```

```
same      discounted: 343 inputs
same      cheapest: 313 inputs
same      reserve: 321 inputs
same      checkout: 335 inputs
```

This calls every function it can as TypeScript and as Blood with the same inputs. The inputs come from the parameter types: first the awkward ones, such as `-0`, `NaN`, empty lists and emoji, then random ones. When results differ, it shows the shortest input that proves it. Functions it can't test are listed with the reason.

`bun run fuzz` goes one step further and makes up the functions too.

## Speed

[`examples/perf.ts`](examples/perf.ts) checks stock for two million order lines. Times include startup, on an Apple M4 Pro.

| | Time | Memory |
|---|---:|---:|
| Effect on Node 22 | 5.2 s | 870 MB |
| Effect on Bun 1.4 | 1.2 s | 450 MB |
| Transfused Blood | 0.02 s | 49 MB |

This is pure computation, where Effect's runtime costs the most. A program that mostly waits for a network or a disk gains far less.

## What it converts

| | Converted | Refused |
|---|---|---|
| Effects | `gen`, `map`, `flatMap`, `tap`, `all`, `forEach`, `race`, `sleep`, `ensuring`, `exit`, `option`, `match` | `promise`, `scoped`, `Stream`, `Schema` |
| Errors | tagged errors, `catchTag`, `catchTags`, `catchAll`, `retry` a number of times | schedules with a delay |
| Services | `Context.Tag`, `Layer.succeed`, `Layer.merge` | layers built by an effect |
| Concurrency | `concurrency` on `all` and `forEach` | `fork`, `Deferred`, `Queue` |
| State | `Ref`, local variables, arrays | `Map`, mutable globals |
| Language | functions, records, tagged unions, optional fields, `Option` | generics, classes with methods, destructuring, `async` |
| Modules | one file | imports from your own files or other npm packages |

Lists are not complete. Transfuse is tested with Effect 3.

One difference is not reported: integers beyond 2^53 are exact in Blood, while JavaScript rounds them. An integer that outgrows 64 bits stops the program.

## Working on it

```sh
bun run test       # everything, about a minute
bun run test 20    # with more random functions
```

[AGENTS.md](AGENTS.md) explains the code and the rules it follows.
