import { Array, pipe } from "effect"

export const dropWhile = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): Array<A> => {
  let i = 0
  while (i < xs.length && is(xs[i]!, i)) i++
  const out: Array<A> = []
  while (i < xs.length) {
    out.push(xs[i]!)
    i++
  }
  return out
}

export const over = (xs: ReadonlyArray<number>, limit: number): Array<number> => Array.dropWhile(xs, (x) => x > limit)
export const full = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.dropWhile((s) => s !== ""))
export const placed = (xs: ReadonlyArray<string>): Array<string> => Array.dropWhile(xs, (s, i) => s.length >= i)
