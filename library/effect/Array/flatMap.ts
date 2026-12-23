import { Array, pipe } from "effect"

export const flatMap = <A, B>(xs: ReadonlyArray<A>, f: (a: A, i: number) => ReadonlyArray<B>): Array<B> => {
  const out: Array<B> = []
  let i = 0
  for (const a of xs) {
    for (const b of f(a, i)) out.push(b)
    i++
  }
  return out
}

export const twice = (xs: ReadonlyArray<number>, by: number): Array<number> => Array.flatMap(xs, (x) => [x, x * by])
export const words = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.flatMap((x) => x.split(" ")))
export const placed = (xs: ReadonlyArray<string>): Array<string> => Array.flatMap(xs, (s, i) => [`${i}`, s])
