import { Option, pipe } from "effect"

export const getOrNull = <A>(self: Option.Option<A>): A | null => Option.isSome(self) ? self.value : null

export const number = (a: Option.Option<number>): number => Option.getOrNull(a) ?? -1
export const long = (a: Option.Option<string>): string => pipe(a, Option.map((s) => s + "!"), Option.getOrNull) ?? "none"
