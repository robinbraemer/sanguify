import { Array, pipe } from "effect"

export const isArrayEmpty = <A>(xs: Array<A>): boolean => xs.length === 0

export const numbers = (xs: Array<number>): boolean => Array.isArrayEmpty(xs)
export const texts = (xs: Array<string>): string => pipe(xs, Array.isArrayEmpty) ? "yes" : "no"
