import { Array, pipe } from "effect"

export const map = <A, B>(xs: ReadonlyArray<A>, f: (a: A, i: number) => B): Array<B> => {
  const out: Array<B> = []
  let i = 0
  for (const a of xs) {
    out.push(f(a, i))
    i++
  }
  return out
}

export const plus = (xs: ReadonlyArray<number>, by: number): Array<number> => Array.map(xs, (x) => x + by)
export const named = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.map((s) => `${s}.`))
export const placed = (xs: ReadonlyArray<string>): Array<string> => Array.map(xs, (s, i) => `${i}:${s}`)
export const lengths = (xs: ReadonlyArray<string>): Array<number> => pipe(xs, Array.map((s) => s.length))
