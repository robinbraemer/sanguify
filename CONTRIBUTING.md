# Adding to the library

Transfuse knows the language and a few basic functions itself. Pure functions of Effect are read from Effect's own source, in the version the program uses, and need nothing here. Everything else is in [`library/`](library): one small file for each function of JavaScript or Effect, written by whoever needed it first. If transfuse says that a function has no entry, you can add it in a few minutes, and your project can use it right away.

This page is for people and agents alike.

## An entry

The path is the name. `xs.findIndex(..)` is [`library/js/Array/findIndex.ts`](library/js/Array/findIndex.ts), `Effect.mapError` is [`library/effect/Effect/mapError.ts`](library/effect/Effect/mapError.ts), and a global function such as `String(..)` is in `library/js/global/`.

```ts
export const findIndex = <A>(xs: ReadonlyArray<A>, is: (a: A) => boolean): number => {
  for (let i = 0; i < xs.length; i++) if (is(xs[i]!)) return i
  return -1
}

export const over = (xs: ReadonlyArray<number>, limit: number): number => xs.findIndex((x) => x > limit)
export const empty = (xs: ReadonlyArray<string>): number => xs.findIndex((x) => x === "")
```

**The first function says what the original does**, in TypeScript that transfuse can already convert.

- It has the name of the file. If that is a keyword, put `_` behind it: `try_`.
- What a method is called on is the first parameter. For Effect that is the form `Effect.mapError(self, f)`; transfuse sorts out pipes.
- Parameters end up in people's code, so give them names you'd like to read there. An argument that may be left out gets a default: `end = xs.length`.
- It may use other functions of the library. It must not call itself.
- Effect hands the position to most functions for arrays as well: `f: (a: A, i: number) => B`.
- A `for` loop has to count whole numbers. If a parameter may be a fraction, use `while`.
- Options you don't handle are not in its parameters. Then transfuse refuses them instead of ignoring them.

**The other functions are the proof.** Each calls the original the way a program would. Transfuse runs them as TypeScript, with the real function, and as Blood, with your entry, on several hundred inputs: empty lists, `NaN`, emoji and random values. So give them parameters that reach every branch, use the function with different types, and call it once inside itself. Arrays and texts have no `.pipe`, so write `pipe(xs, Array.take(2))`.

Numbers are tried twice. Transfuse uses integers where it can, but the next program may pass `x / 2` or `NaN`, so your entry has to be right for those too, or be refused.

```sh
bunx github:robinbraemer/transfuse prove transfused/library/js/Array/findIndex.ts
```

If it differs, you see the shortest input that shows it. If it is right, you see how your entry reads in Blood.

## When TypeScript can't say it well

`blood` calls a function of Blood itself:

```ts
import { blood } from "transfuse"

export const startsWith = (s: string, start: string): boolean => blood(".starts_with", s, start)
```

`.starts_with` is a method of the first argument, `std.text.lower` a function by its path. With numbers, write down the types, because Blood has several kinds: `blood("library.slice(str, i64, i64) -> str", s, start, end)`. A parameter of the type `f64` takes integers too, so it is the one for numbers that may be fractions or `NaN`.

`library.` stands for your own Blood code in a file beside the entry, as in [`slice.ts`](library/js/String/slice.ts) and [`slice.blood`](library/js/String/slice.blood). The names of its functions start with the name of the entry. It can only compute: without `needs`, Blood doesn't let it reach files, the network or the screen.

Look out for what the two languages count differently. JavaScript measures text in UTF-16 units, Blood in bytes, and even `trim` and `toUpperCase` disagree about some characters. If a rare case can't be right, stop the program there with `requires` or `assert`, and keep it out of the proof: to the comparison a stop is a difference. Never return something else. If a common case can't be right, there should be no entry, because a refusal is better than a program that stops.

## When it can't be an entry

An entry can only use types that transfuse knows. For functions around `Stream`, `Schema`, fibers or promises the converter itself has to learn something first, which [AGENTS.md](AGENTS.md) explains. Please open an issue with a small example.

## Sharing it

1. Look for an open pull request with the same name: `gh pr list --repo robinbraemer/transfuse --search "js/Array/findIndex in:title"`. If there is one, use it. You don't have to wait until it is merged: `gh pr diff NUMBER --repo robinbraemer/transfuse | git apply --directory=transfused`. Read it first, it becomes part of your program.
2. **Agents: ask your user before you publish anything.**
3. Copy the file from `transfused/library/` to `library/` and open a pull request with the name as its title: `js/Array/findIndex`. One entry, one pull request.
4. Nothing in it may come from the project you needed it for: no code, no names, no data.

GitHub proves the entry again and shows the reviewer the Blood that comes out. So what is left to review is a few lines.
