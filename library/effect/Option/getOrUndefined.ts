import { Option } from "effect"

export const getOrUndefined = <A>(self: Option.Option<A>): A | undefined => Option.isSome(self) ? self.value : undefined

export const number = (a: Option.Option<number>): number | undefined => Option.getOrUndefined(a)
export const long = (a: Option.Option<string>): string => a.pipe(Option.map((s) => s + "!"), Option.getOrUndefined) ?? "none"
