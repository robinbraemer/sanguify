# sanguify

**Your agent rewrites your code in native [Blood](https://github.com/anomalyco/blood). Sanguify checks that it still does the same.** Starting with [Effect](https://effect.website) TypeScript.

Your code:

```ts
export const validName = (name: string): boolean => /^\S+$/.test(name) && name.length <= 20
```

Your agent's version. Looks fine:

```blood
pub fn valid_name(name: str) -> bool { name != "" && !name.contains(" ") && name.len() <= 20 }
```

It isn't:

```
$ sanguify signup.ts

  1 function converted to sanguified/signup/main.blood, 1 written by hand in gaps.blood
  1 of 2 functions differ from your TypeScript:
    validName("a\nb" should give false)
```

Sanguify ran both versions on hundreds of inputs and shows the shortest one that gives it away.

## Try it

Tell your agent:

```
Move this project to Blood. Start with https://github.com/robinbraemer/sanguify
```

Or run it yourself, with [Bun](https://bun.sh) and Blood 0.0.19 installed. The first run takes a few seconds longer, because most of sanguify is written in Blood and gets built then:

```sh
bunx github:robinbraemer/sanguify app.ts
```

> [!NOTE]
> This is an early preview, and Blood itself is pre-alpha. In the one real project we tried so far, sanguify converted less than a tenth of the code itself. The agent wrote the rest, and sanguify checked it.

## What it does

1. **It converts what it can.** This costs no tokens and gives the same result every time.
2. **It leaves you the rest.** Code without an exact counterpart is never guessed. You get the file, the line and the reason, and a place to write it with the signature the program expects.
3. **It compares everything it can run**, its own code and your agent's, with the original. First on nasty inputs like `-0`, `NaN`, empty lists and emoji, then on ones made from the words in your code to take it through its branches.
4. **It says what it doesn't know.** Branches that no input reached and functions it can't compare are listed. Those are functions that take other functions, print, or use a service that isn't converted, such as a database.

What is left to write goes to `gaps.blood`:

```blood
// signup.ts:1
// Not converted: regular expression
//
//     export const validName = (name: string): boolean => /^\S+$/.test(name) && name.length <= 20
pub fn valid_name(name: str) -> bool requires false { valid_name(name) }
```

Your agent writes the code and runs the same command again, until the two agree. Sanguify never changes what it wrote.

## Code you want to keep

Your Effect:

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

Your Blood, a language with Effect's ideas built in:

```blood
fn reserve(line: Line) -> f64 needs { Stock } fails { OutOfStock } {
    let left = Stock.available(line.item.sku)
    if left < line.quantity {
        fail OutOfStock { sku: line.item.sku.clone(), missing: line.quantity - left }
    }
    line.item.price * line.quantity.to_f64()
}
```

Services, layers and typed errors stay what they were. There is no JavaScript engine, garbage collector or Effect runtime inside. See a whole program [before](examples/orders.ts) and [after](examples/orders.blood).

And it is fast. The same calculation, [examples/perf.ts](examples/perf.ts), on an Apple Silicon Mac:

```
  before    955 ms   438 MB   needs Bun
  after      26 ms    49 MB   one file, 218 KB
```

This is pure computation, where Effect's runtime costs the most. A program that mostly waits for a network or a disk gains far less.

## What works today

Sanguify reads programs that use Effect 4, and files with functions for others. What is refused, your agent writes.

| | Works | Refused for now |
|---|---|---|
| Effects | `gen`, `fn`, `map`, `flatMap`, `tap`, `all`, `forEach`, `raceFirst`, `sleep`, `ensuring`, `exit`, `match` | `promise`, `scoped`, `Stream` |
| Schema | `decodeUnknownEffect` of JSON text: `Struct`, `Class`, `Array`, `NullOr`, `optional`, `Literals`, unions by `_tag`, limits for numbers and lengths, with Effect's error messages | patterns and checks of your own, transformations, `Record`, `encode` |
| Errors | tagged errors, `catch`, `catchTag`, `catchTags`, `retry` a number of times | schedules with a delay |
| Services | `Context.Service`, `Layer.succeed`, `Layer.merge` | layers built by an effect |
| Concurrency | `concurrency` on `all` and `forEach`, `raceFirst` and `race` if one side waits | fibers, `Deferred`, `Queue`, effects at the same time that print, share state, or wait and can fail |
| State | `Ref`, local variables, arrays | `Map`, mutable globals, changing an object that has a second name |
| Language | functions, also generic ones and as arguments, records, tagged unions, optional fields, destructuring, `Option` | functions kept in a variable or a record, classes with methods, regular expressions, `async` |
| Functions | what Effect's own source says of `Array`, `Option` and `Predicate`, what is in the [library](library), and what you add | |
| Modules | your files, also those of other packages in a workspace | npm packages |

Four things to know:

- Integers beyond 2^53 are exact in Blood, while JavaScript rounds them. One that outgrows 64 bits stops the program.
- JavaScript can cut an emoji in half, for example with `slice`. Blood has no such text and stops the program there. In JSON it reads half an emoji as `�`.
- To see what a schema asks for, sanguify starts your file without its top-level calls, such as `Effect.runPromise(..)`. Whatever else runs when the file is loaded runs then too.
- JSON nested deeper than 128 levels is an error in Blood.

## It learns from everyone who uses it

Many functions of Effect are read from the source that comes with it. For the others, and for those of JavaScript, there is a [library](library). When your code uses one that is missing, sanguify tells your agent how to add it:

```
app.ts:12: Array.findLast has no entry in the library
```

An entry says in a few lines of TypeScript what the function does. Below that it calls the original, which is the proof:

```ts
export const find = <A>(xs: ReadonlyArray<A>, is: (a: A) => boolean): A | undefined => {
  for (const a of xs) if (is(a)) return a
  return undefined
}

export const over = (xs: ReadonlyArray<number>, limit: number): number | undefined => xs.find((x) => x > limit)
```

```
$ sanguify prove library/js/Array/find.ts

proven  js/Array/find
  over: 326 inputs, all the same
  named: 327 inputs, all the same
  over: 334 inputs with fractions and NaN, all the same
```

Your project can use it at once. Share it, and the next one doesn't need to write it. [How to add an entry](CONTRIBUTING.md)

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/how-it-works-dark.png">
  <img src="docs/how-it-works-light.png" alt="An adapter for each language reads what the code means, one core writes Blood from it, refused code goes to your agent, and the result is compared with the original.">
</picture>

Only the adapter knows your language. Everything else is shared, so a new language needs a new adapter and nothing more.

## Where this is going

1. **Better checks.** Functions that use services, compared with made-up answers for both sides.
2. **More of Effect TypeScript**, then TypeScript without Effect.
3. **Other languages**, such as Kotlin, Java and Go.

The promise stays the same for every one: the original decides what is right.

## Options

```
sanguify PROGRAM.ts [OUT_DIR]
sanguify prove [--brief] ENTRY.ts...

  --native     format floats the way Blood does (1e17), not the way JavaScript does
  --no-check   only write the Blood code
```

## Contributing

The quickest way to help is an [entry for the library](CONTRIBUTING.md). For the converter itself:

```sh
bun install
bun run test
```

[AGENTS.md](AGENTS.md) explains the design and the rules, for people too.

## License

[MIT](LICENSE)
