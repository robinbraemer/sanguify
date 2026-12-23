import { Array, pipe } from "effect"

export const isArrayNonEmpty = <A>(xs: Array<A>): boolean => xs.length > 0

export const numbers = (xs: Array<number>): boolean => Array.isArrayNonEmpty(xs)
export const texts = (xs: Array<string>): string => pipe(xs, Array.isArrayNonEmpty) ? "yes" : "no"
