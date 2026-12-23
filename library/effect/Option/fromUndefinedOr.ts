import { Option } from "effect"

export const fromUndefinedOr = <A>(a: A | undefined): Option.Option<A> => Option.fromNullishOr(a)

export const text = (s: string | undefined): Option.Option<string> => Option.fromUndefinedOr(s)
export const there = (n: number): number => Option.getOrElse(Option.fromUndefinedOr(n), () => -1)
export const last = (xs: ReadonlyArray<string>): Option.Option<string> => Option.fromUndefinedOr(xs.at(-1))
