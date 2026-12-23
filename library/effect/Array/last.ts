import { Array, Option, pipe } from "effect"

export const last = <A>(xs: ReadonlyArray<A>): Option.Option<A> => xs.length > 0 ? Option.some(xs[xs.length - 1]!) : Option.none()

export const number = (xs: ReadonlyArray<number>): Option.Option<number> => Array.last(xs)
export const text = (xs: ReadonlyArray<string>): string => pipe(xs, Array.last, Option.getOrElse(() => "none"))
