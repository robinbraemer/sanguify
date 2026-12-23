import { Array, pipe } from "effect"

export const filter = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): Array<A> => {
  const out: Array<A> = []
  let i = 0
  for (const a of xs) {
    if (is(a, i)) out.push(a)
    i++
  }
  return out
}

export const over = (xs: ReadonlyArray<number>, limit: number): Array<number> => Array.filter(xs, (x) => x > limit)
export const long = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.filter((s) => s.length > 1))
export const even = (xs: ReadonlyArray<string>): Array<string> => Array.filter(xs, (_, i) => i % 2 === 0)
