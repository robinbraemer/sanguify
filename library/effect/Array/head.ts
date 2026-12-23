import { Array, Option, pipe } from "effect"

export const head = <A>(xs: ReadonlyArray<A>): Option.Option<A> => xs.length > 0 ? Option.some(xs[0]!) : Option.none()

export const number = (xs: ReadonlyArray<number>): Option.Option<number> => Array.head(xs)
export const text = (xs: ReadonlyArray<string>): string => pipe(xs, Array.head, Option.getOrElse(() => "none"))
