export const findLastIndex = <A>(xs: ReadonlyArray<A>, is: (a: A) => boolean): number => {
  let i = xs.length - 1
  while (i >= 0) {
    if (is(xs[i]!)) return i
    i--
  }
  return -1
}

export const over = (xs: ReadonlyArray<number>, limit: number): number => xs.findLastIndex((x) => x > limit)
export const empty = (xs: ReadonlyArray<string>): number => xs.findLastIndex((x) => x === "")
