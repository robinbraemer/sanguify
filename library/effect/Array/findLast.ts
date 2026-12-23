import { Array, Option, pipe } from "effect"

export const findLast = <A>(xs: ReadonlyArray<A>, is: (a: A, i: number) => boolean): Option.Option<A> => {
  for (let n = 1; n <= xs.length; n++) {
    const i = xs.length - n
    if (is(xs[i]!, i)) return Option.some(xs[i]!)
  }
  return Option.none()
}

interface User { readonly name: string; readonly age: number }
export const over = (xs: ReadonlyArray<number>, limit: number): Option.Option<number> => Array.findLast(xs, (x) => x > limit)
export const named = (xs: ReadonlyArray<User>, name: string): number =>
  pipe(xs, Array.findLast((u) => u.name === name), Option.match({ onNone: () => -1, onSome: (u) => u.age }))
export const earlier = (xs: ReadonlyArray<string>, before: number): Option.Option<string> => Array.findLast(xs, (s, i) => i < before % 4 && s !== "")
