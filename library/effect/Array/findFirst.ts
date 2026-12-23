import { Array, Option, pipe } from "effect"

export const findFirst = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): Option.Option<A> => {
  let i = 0
  for (const a of xs) {
    if (is(a, i)) return Option.some(a)
    i++
  }
  return Option.none()
}

interface User { readonly name: string; readonly age: number }
export const over = (xs: ReadonlyArray<number>, limit: number): Option.Option<number> => Array.findFirst(xs, (x) => x > limit)
export const named = (xs: ReadonlyArray<User>, name: string): number =>
  pipe(xs, Array.findFirst((u) => u.name === name), Option.match({ onNone: () => -1, onSome: (u) => u.age }))
export const later = (xs: ReadonlyArray<string>, from: number): Option.Option<string> => Array.findFirst(xs, (s, i) => i >= from % 4 && s !== "")
