export const reduce = <A, B>(xs: ReadonlyArray<A>, f: (b: B, a: A, i: number) => B, start: B): B => {
  let out = start
  for (let i = 0; i < xs.length; i++) out = f(out, xs[i]!, i)
  return out
}

export const weighed = (xs: ReadonlyArray<number>): number => xs.reduce((sum, x, i) => sum + (x % 1000) * i, 0)
export const listed = (xs: ReadonlyArray<string>, first: string): string => xs.reduce((s, x, i) => i === 0 ? s + x : `${s},${x}`, first)
