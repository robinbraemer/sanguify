import { Array, pipe } from "effect"

export const reverse = <A>(xs: ReadonlyArray<A>): Array<A> => {
  const out: Array<A> = []
  for (let i = 0; i < xs.length; i++) out.push(xs[xs.length - 1 - i]!)
  return out
}

export const numbers = (xs: ReadonlyArray<number>): Array<number> => Array.reverse(xs)
export const texts = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.reverse)
