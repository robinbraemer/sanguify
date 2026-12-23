import { Array, pipe } from "effect"

export const every = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): boolean => {
  let i = 0
  for (const a of xs) {
    if (!is(a, i)) return false
    i++
  }
  return true
}

export const over = (xs: ReadonlyArray<number>, limit: number): boolean => Array.every(xs, (x) => x > limit)
export const full = (xs: ReadonlyArray<string>): boolean => pipe(xs, Array.every((s) => s !== ""))
export const placed = (xs: ReadonlyArray<string>): boolean => Array.every(xs, (s, i) => s.length >= i)
