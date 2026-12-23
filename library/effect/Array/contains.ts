import { Array, pipe } from "effect"

export const contains = <A>(xs: ReadonlyArray<A>, a: A): boolean => {
  // Effect compares with Equal.equals, for which NaN is equal to NaN
  for (const x of xs) if (x === a || (x !== x && a !== a)) return true
  return false
}

export const number = (xs: ReadonlyArray<number>, a: number): boolean => Array.contains(xs, a)
export const half = (xs: ReadonlyArray<number>, a: number): boolean => Array.contains(xs.map((x) => x / a), a / a)
export const text = (xs: ReadonlyArray<string>, a: string): boolean => pipe(xs, Array.contains(a))
