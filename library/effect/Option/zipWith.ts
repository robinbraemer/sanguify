import { Option, pipe } from "effect"

export const zipWith = <A, B, C>(self: Option.Option<A>, other: Option.Option<B>, f: (a: A, b: B) => C): Option.Option<C> =>
  Option.isSome(self) ? Option.map(other, (b) => f(self.value, b)) : Option.none()

export const sum = (a: Option.Option<number>, b: Option.Option<number>): Option.Option<number> => Option.zipWith(a, b, (x, y) => x + y)
export const label = (a: Option.Option<string>, b: Option.Option<number>): Option.Option<string> => pipe(a, Option.zipWith(b, (x, y) => `${x}${y}`))
