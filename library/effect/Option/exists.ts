import { Option, pipe } from "effect"

export const exists = <A>(self: Option.Option<A>, is: (a: A) => boolean): boolean => Option.isSome(self) && is(self.value)

export const big = (a: Option.Option<number>): boolean => Option.exists(a, (n) => n > 100)
export const empty = (a: Option.Option<string>): boolean => pipe(a, Option.exists((s) => s === ""))
