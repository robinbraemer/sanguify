export const at = <A>(xs: ReadonlyArray<A>, index: number): A | undefined => {
  const i = Number.isNaN(index) ? 0 : Math.trunc(index)
  const place = i < 0 ? xs.length + i : i
  return place >= 0 && place < xs.length ? xs[place] : undefined
}

interface User { readonly name: string; readonly age: number }
export const numbers = (xs: ReadonlyArray<number>, i: number): number | undefined => xs.at(i)
export const last = (xs: ReadonlyArray<string>): string | undefined => xs.at(-1)
export const user = (xs: ReadonlyArray<User>, i: number): string => xs.at(i % 5)?.name ?? "nobody"
