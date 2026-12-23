export const flat = <A>(xs: ReadonlyArray<ReadonlyArray<A>>): Array<A> => {
  const out: Array<A> = []
  for (const inner of xs) for (const a of inner) out.push(a)
  return out
}

export const numbers = (xs: ReadonlyArray<ReadonlyArray<number>>): Array<number> => xs.flat()
export const texts = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): Array<string> => [a, [], b, a].flat()
export const once = (s: string): Array<Array<string>> => [[[s], []], [[s, s]]].flat()
