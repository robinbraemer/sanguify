import { Array, pipe } from "effect"

export const appendAll = <A>(xs: ReadonlyArray<A>, ys: ReadonlyArray<A>): Array<A> => [...xs, ...ys]

export const numbers = (xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): Array<number> => Array.appendAll(xs, ys)
export const texts = (xs: ReadonlyArray<string>, ys: ReadonlyArray<string>): Array<string> => pipe(xs, Array.appendAll(ys))
