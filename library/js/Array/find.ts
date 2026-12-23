export const find = <A>(xs: ReadonlyArray<A>, is: (a: A) => boolean): A | undefined => {
  for (const a of xs) if (is(a)) return a
  return undefined
}

interface User { readonly name: string; readonly age: number }
export const over = (xs: ReadonlyArray<number>, limit: number): number | undefined => xs.find((x) => x > limit)
export const named = (xs: ReadonlyArray<User>, name: string): number => {
  const u = xs.find((x) => x.name === name)
  return u === undefined ? -1 : u.age
}
