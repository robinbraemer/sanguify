import { Array, Option, pipe } from "effect"

export const findFirstIndex = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): Option.Option<number> => {
  let i = 0
  for (const a of xs) {
    if (is(a, i)) return Option.some(i)
    i++
  }
  return Option.none()
}

export const over = (xs: ReadonlyArray<number>, limit: number): Option.Option<number> => Array.findFirstIndex(xs, (x) => x > limit)
export const empty = (xs: ReadonlyArray<string>): number => pipe(xs, Array.findFirstIndex((s) => s === ""), Option.getOrElse(() => -1))
export const placed = (xs: ReadonlyArray<string>): Option.Option<number> => Array.findFirstIndex(xs, (s, i) => s.length === i)
