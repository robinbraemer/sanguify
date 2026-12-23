export const every = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): boolean => {
  for (let i = 0; i < xs.length; i++) if (!is(xs[i]!, i)) return false
  return true
}

export const different = (xs: ReadonlyArray<number>): boolean => xs.every((x, i) => x !== i)
export const early = (xs: ReadonlyArray<string>, n: number): boolean => xs.every((x, i) => i < n || x !== "")
