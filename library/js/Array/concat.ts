export const concat = <A>(xs: ReadonlyArray<A>, more: ReadonlyArray<A>): Array<A> => [...xs, ...more]

export const numbers = (xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): Array<number> => xs.concat(ys)
export const texts = (xs: ReadonlyArray<string>): Array<string> => xs.concat(["z", ""])
export const nested = (xs: ReadonlyArray<ReadonlyArray<number>>, x: number): Array<ReadonlyArray<number>> => {
  return xs.concat([[x], []])
}
export const twice = (xs: ReadonlyArray<string>, a: string): Array<string> => xs.concat([a, ""]).concat(xs)
