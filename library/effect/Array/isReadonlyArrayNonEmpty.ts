import { Array, pipe } from "effect"

export const isReadonlyArrayNonEmpty = <A>(xs: ReadonlyArray<A>): boolean => xs.length > 0

export const numbers = (xs: ReadonlyArray<number>): boolean => Array.isReadonlyArrayNonEmpty(xs)
export const texts = (xs: ReadonlyArray<string>): string => pipe(xs, Array.isReadonlyArrayNonEmpty) ? "yes" : "no"
