import { Array, pipe } from "effect"

export const flatten = <A>(xss: ReadonlyArray<ReadonlyArray<A>>): Array<A> => {
  const out: Array<A> = []
  for (const xs of xss) for (const a of xs) out.push(a)
  return out
}

export const numbers = (xs: ReadonlyArray<ReadonlyArray<number>>): Array<number> => Array.flatten(xs)
export const texts = (xs: ReadonlyArray<ReadonlyArray<string>>): Array<string> => pipe(xs, Array.flatten)
