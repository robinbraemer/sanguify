export const map = <A, B>(xs: ReadonlyArray<A>, f: (a: A, i: number) => B): Array<B> => {
  const out: Array<B> = []
  for (let i = 0; i < xs.length; i++) out.push(f(xs[i]!, i))
  return out
}

export const placed = (xs: ReadonlyArray<string>): Array<string> => xs.map((x, i) => `${i}${x}`)
export const by = (xs: ReadonlyArray<number>, n: number): Array<number> => xs.map((x, i) => x * n - i)
