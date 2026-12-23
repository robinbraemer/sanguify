import { Array, pipe } from "effect"

export const isReadonlyArrayEmpty = <A>(xs: ReadonlyArray<A>): boolean => xs.length === 0

export const numbers = (xs: ReadonlyArray<number>): boolean => Array.isReadonlyArrayEmpty(xs)
export const texts = (xs: ReadonlyArray<string>): string => pipe(xs, Array.isReadonlyArrayEmpty) ? "yes" : "no"
