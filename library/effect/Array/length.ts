import { Array, pipe } from "effect"

export const length = <A>(xs: ReadonlyArray<A>): number => xs.length

export const numbers = (xs: ReadonlyArray<number>): number => Array.length(xs)
export const texts = (xs: ReadonlyArray<string>): number => pipe(xs, Array.length)
