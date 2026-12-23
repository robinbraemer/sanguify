# transfuse

**Turn the code you have into fast, native [Blood](https://github.com/anomalyco/blood).** Starting with [Effect](https://effect.website) TypeScript.

```
$ transfuse examples/perf.ts

  3 functions converted to transfused/perf/main.blood
  561 checks against your TypeScript: all identical

  before    1.00 s   433 MB   needs Bun
  after      31 ms    49 MB   one file, 218 KB
```

Don't ask your agent to rewrite everything. Give it a head start:

```
Move this project to Blood. Start with https://github.com/robinbraemer/transfuse
```

Transfuse converts what it can and proves it. Your agent takes it from there.

Or run it yourself, with [Bun](https://bun.sh) and Blood 0.0.19 installed. Most of transfuse is written in Blood itself, so the first run takes a second longer to build it:

```sh
bunx github:robinbraemer/transfuse app.ts
```

## Two ways to use it

**Move once.** Convert your project, let your agent finish the rest, and carry on in Blood. The code is yours to edit.

**Follow the original.** Somebody else maintains the project and you want it native. Convert it, and convert it again whenever it changes. What your agent wrote stays in a file of its own and is compared again each time.

## You keep code you can read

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

## Why not let an agent rewrite it?

- **It's proven, not promised.** Transfuse runs your functions as TypeScript and as Blood on the same inputs: first the nasty ones like `-0`, `NaN`, empty lists and emoji, then ones made from the words in your code to take it through its branches. If a result differs, you get the shortest input that shows it. If no input came by a place, you are told.
- **It never guesses.** Code without an exact counterpart is left out, with the file, the line and the reason. That is where your agent takes over.
- **It costs no tokens** and gives the same result every time.

## Your agent only writes what is left

A function transfuse can't convert doesn't stop the others. It goes to `gaps.blood`, with the signature the rest of the program expects:

```blood
// app.ts:2
// Not converted: regular expression
//
//     export const numbers = (text: string): number => words(text).filter((w) => /^\d+$/.test(w)).length
pub fn numbers(text: str) -> f64 requires false { numbers(text) }
```

Your agent writes the code and runs the same command again. Transfuse keeps it and compares it with the original like everything else:

```
  2 functions converted to transfused/app/main.blood, 1 written by hand in gaps.blood
  2 of 3 functions differ from your TypeScript:
    half(2 should give 1)
    third(2 should give 2)
```

## It learns from everyone who uses it

Many functions of Effect are read from the source that comes with it. For the others, and for those of JavaScript, no converter knows every one there is. When yours meets a new one, it tells your agent how to add it:

```
app.ts:12: Array.findLast has no entry in the library

You can add what has no entry in the library yet. An entry is one small file, and this project can use it
right away:

  js/Array/findLast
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
$ transfuse prove library/js/Array/find.ts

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

## What works today

Transfuse is young. It converts programs that use Effect 4, and files with functions for others. Expect your agent to write a good part of a real project itself.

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

Five things to know:

- The example at the top is pure computation, where Effect's runtime costs the most. A program that mostly waits for a network or a disk gains far less.
- Integers beyond 2^53 are exact in Blood, while JavaScript rounds them. One that outgrows 64 bits stops the program.
- JavaScript can cut an emoji in half, for example with `slice`. Blood has no such text and stops the program there. In JSON it reads half an emoji as `�`.
- To see what a schema asks for, transfuse starts your file without its top-level calls, such as `Effect.runPromise(..)`. Whatever else runs when the file is loaded runs then too.
- JSON nested deeper than 128 levels is an error in Blood.

## Where this is going

Every new language asks for the same thing: rewrite what you already have. Transfuse should make that step disappear, from any language to Blood.

1. **Effect TypeScript.** Whole projects, then npm packages, so that an Effect library can be used from Blood.
2. **TypeScript** without Effect.
3. **Kotlin, Java, Go** and others.

Effect comes first because its types already say what a function needs and how it can fail, which is what Blood wants to know. The promise is the same for every language: the original decides what is right, and every function that can be compared is.

## Options

```
transfuse PROGRAM.ts [OUT_DIR]
transfuse prove [--brief] ENTRY.ts...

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
