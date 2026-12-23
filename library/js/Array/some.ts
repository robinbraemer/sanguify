export const some = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): boolean => {
  for (let i = 0; i < xs.length; i++) if (is(xs[i]!, i)) return true
  return false
}

export const same = (xs: ReadonlyArray<number>): boolean => xs.some((x, i) => x === i)
export const later = (xs: ReadonlyArray<string>, n: number): boolean => xs.some((x, i) => i > n && x !== "")
