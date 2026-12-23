export const toReversed = <A>(xs: ReadonlyArray<A>): Array<A> => {
  const out: Array<A> = []
  let i = xs.length - 1
  while (i >= 0) {
    out.push(xs[i]!)
    i--
  }
  return out
}

interface User { readonly name: string; readonly age: number }
export const numbers = (xs: ReadonlyArray<number>): Array<number> => xs.toReversed()
export const texts = (xs: ReadonlyArray<string>): Array<string> => xs.toReversed()
export const users = (xs: ReadonlyArray<User>): Array<User> => xs.toReversed()
