import { Array, pipe } from "effect"

export const zip = <A, B>(xs: ReadonlyArray<A>, ys: ReadonlyArray<B>): Array<[A, B]> => {
  const out: Array<[A, B]> = []
  const n = Math.min(xs.length, ys.length)
  for (let i = 0; i < n; i++) out.push([xs[i]!, ys[i]!])
  return out
}

export const pairs = (xs: ReadonlyArray<number>, ys: ReadonlyArray<string>): Array<[number, string]> => Array.zip(xs, ys)
export const texts = (xs: ReadonlyArray<string>, ys: ReadonlyArray<string>): Array<[string, string]> => pipe(xs, Array.zip(ys))
