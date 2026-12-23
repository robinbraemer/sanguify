import { Array, pipe } from "effect"

export const reduce = <A, B>(xs: ReadonlyArray<A>, start: B, f: (b: B, a: A, i: number) => B): B => {
  let out = start
  let i = 0
  for (const a of xs) {
    out = f(out, a, i)
    i++
  }
  return out
}

export const sum = (xs: ReadonlyArray<number>, start: number): number => Array.reduce(xs, start, (b, x) => b + x)
export const joined = (xs: ReadonlyArray<string>): string => pipe(xs, Array.reduce("", (b, s) => b + s))
export const placed = (xs: ReadonlyArray<string>): number => Array.reduce(xs, 0, (b, s, i) => b + s.length * i)
