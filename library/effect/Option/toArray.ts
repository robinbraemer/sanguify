import { Option, pipe } from "effect"

export const toArray = <A>(self: Option.Option<A>): Array<A> => Option.isSome(self) ? [self.value] : []

export const number = (a: Option.Option<number>): Array<number> => Option.toArray(a)
export const text = (a: Option.Option<string>): number => pipe(a, Option.toArray).length
