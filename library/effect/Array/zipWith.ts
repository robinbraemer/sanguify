import { Array, pipe } from "effect"

export const zipWith = <A, B, C>(xs: ReadonlyArray<A>, ys: ReadonlyArray<B>, f: (a: A, b: B) => C): Array<C> => {
  const out: Array<C> = []
  const n = Math.min(xs.length, ys.length)
  for (let i = 0; i < n; i++) out.push(f(xs[i]!, ys[i]!))
  return out
}

export const sums = (xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): Array<number> => Array.zipWith(xs, ys, (x, y) => x + y)
export const labels = (xs: ReadonlyArray<string>, ys: ReadonlyArray<number>): Array<string> => pipe(xs, Array.zipWith(ys, (x, y) => `${x}${y}`))
