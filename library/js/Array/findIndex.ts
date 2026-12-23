export const findIndex = <A>(xs: ReadonlyArray<A>, is: (a: A) => boolean): number => {
  for (let i = 0; i < xs.length; i++) if (is(xs[i]!)) return i
  return -1
}

export const over = (xs: ReadonlyArray<number>, limit: number): number => xs.findIndex((x) => x > limit)
export const empty = (xs: ReadonlyArray<string>): number => xs.findIndex((x) => x === "")
