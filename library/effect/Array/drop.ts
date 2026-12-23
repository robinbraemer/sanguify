import { Array, pipe } from "effect"

export const drop = <A>(xs: ReadonlyArray<A>, n: number): Array<A> => {
  const out: Array<A> = []
  let i = 0
  for (const a of xs) {
    i++
    if (!(i <= n)) out.push(a)
  }
  return out
}

export const some = (xs: ReadonlyArray<number>, n: number): Array<number> => Array.drop(xs, n % 9)
export const two = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.drop(2))
export const many = (xs: ReadonlyArray<string>, n: number): Array<string> => Array.drop(xs, n)
