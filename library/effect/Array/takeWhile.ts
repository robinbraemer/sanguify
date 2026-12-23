import { Array, pipe } from "effect"

export const takeWhile = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): Array<A> => {
  const out: Array<A> = []
  let i = 0
  for (const a of xs) {
    if (!is(a, i)) break
    out.push(a)
    i++
  }
  return out
}

export const over = (xs: ReadonlyArray<number>, limit: number): Array<number> => Array.takeWhile(xs, (x) => x > limit)
export const full = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.takeWhile((s) => s !== ""))
export const placed = (xs: ReadonlyArray<string>): Array<string> => Array.takeWhile(xs, (s, i) => s.length >= i)
