import { Array, pipe } from "effect"

export const dedupe = <A>(xs: ReadonlyArray<A>): Array<A> => {
  const out: Array<A> = []
  // Effect compares with Equal.equals, for which NaN is equal to NaN
  for (const a of xs) if (!out.some((b) => b === a || (b !== b && a !== a))) out.push(a)
  return out
}

export const number = (xs: ReadonlyArray<number>): Array<number> => Array.dedupe(xs)
export const half = (xs: ReadonlyArray<number>, a: number): Array<number> => Array.dedupe(xs.map((x) => x / a))
export const text = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.dedupe)
