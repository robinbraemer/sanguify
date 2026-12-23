import { Array, Option, pipe } from "effect"

export const get = <A>(xs: ReadonlyArray<A>, index: number): Option.Option<A> =>
  index >= 0 && index < xs.length ? Option.some(xs[Math.floor(index)]!) : Option.none()

interface User { readonly name: string; readonly age: number }
export const number = (xs: ReadonlyArray<number>, i: number): Option.Option<number> => Array.get(xs, i % 7)
export const text = (xs: ReadonlyArray<string>, i: number): Option.Option<string> => pipe(xs, Array.get(i % 7))
export const user = (xs: ReadonlyArray<User>): number => Option.match(Array.get(xs, 1), { onNone: () => -1, onSome: (u) => u.age })
