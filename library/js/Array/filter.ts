export const filter = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): Array<A> => {
  const out: Array<A> = []
  for (let i = 0; i < xs.length; i++) if (is(xs[i]!, i)) out.push(xs[i]!)
  return out
}

export const later = (xs: ReadonlyArray<string>, n: number): Array<string> => xs.filter((x, i) => i > n % 5 || x === "")
export const different = (xs: ReadonlyArray<number>): Array<number> => xs.filter((x, i) => x !== i)
