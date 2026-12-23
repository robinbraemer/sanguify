export const findLast = <A>(xs: ReadonlyArray<A>, is: (a: A) => boolean): A | undefined => {
  let i = xs.length - 1
  while (i >= 0) {
    if (is(xs[i]!)) return xs[i]
    i--
  }
  return undefined
}

interface User { readonly name: string; readonly age: number }
export const over = (xs: ReadonlyArray<number>, limit: number): number | undefined => xs.findLast((x) => x > limit)
export const named = (xs: ReadonlyArray<User>, name: string): number => {
  const u = xs.findLast((x) => x.name === name)
  return u === undefined ? -1 : u.age
}
export const older = (xs: ReadonlyArray<User>): string => xs.findLast((x) => x.age > 0)?.name ?? "nobody"
