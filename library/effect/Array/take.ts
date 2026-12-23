import { Array, pipe } from "effect"

export const take = <A>(xs: ReadonlyArray<A>, n: number): Array<A> => {
  const out: Array<A> = []
  for (const a of xs) {
    if (!(out.length + 1 <= n)) break
    out.push(a)
  }
  return out
}

export const some = (xs: ReadonlyArray<number>, n: number): Array<number> => Array.take(xs, n % 9)
export const two = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.take(2))
export const many = (xs: ReadonlyArray<string>, n: number): Array<string> => Array.take(xs, n)
