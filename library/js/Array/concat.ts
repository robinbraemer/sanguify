export const concat = <A>(xs: ReadonlyArray<A>, more: ReadonlyArray<A>): Array<A> => [...xs, ...more]

export const numbers = (xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): Array<number> => xs.concat(ys)
export const texts = (xs: ReadonlyArray<string>): Array<string> => xs.concat(["z", ""])
export const nested = (xs: ReadonlyArray<ReadonlyArray<number>>, x: number): Array<ReadonlyArray<number>> => {
  // two steps: Blood refuses a list of lists written in the loop itself
  const more = [[x], []]
  return xs.concat(more)
}
