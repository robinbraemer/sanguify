import { Array, pipe } from "effect"

export const some = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): boolean => {
  let i = 0
  for (const a of xs) {
    if (is(a, i)) return true
    i++
  }
  return false
}

export const over = (xs: ReadonlyArray<number>, limit: number): boolean => Array.some(xs, (x) => x > limit)
export const empty = (xs: ReadonlyArray<string>): boolean => pipe(xs, Array.some((s) => s === ""))
export const placed = (xs: ReadonlyArray<string>): boolean => Array.some(xs, (s, i) => s.length === i)
