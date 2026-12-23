export const flatMap = <A, B>(xs: ReadonlyArray<A>, f: (a: A) => ReadonlyArray<B>): Array<B> => {
  const out: Array<B> = []
  for (const a of xs) for (const b of f(a)) out.push(b)
  return out
}

export const twice = (xs: ReadonlyArray<number>, by: number): Array<number> => xs.flatMap((x) => [x, x * by])
export const words = (xs: ReadonlyArray<string>): Array<string> => xs.flatMap((x) => x.split(" "))
