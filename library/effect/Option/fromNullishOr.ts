import { Option } from "effect"

export const fromNullishOr = <A>(a: A): Option.Option<NonNullable<A>> => a === undefined ? Option.none() : a === null ? Option.none() : Option.some(a)

export const text = (s: string | undefined): Option.Option<string> => Option.fromNullishOr(s)
export const orNull = (s: string | null): Option.Option<string> => Option.fromNullishOr(s)
export const there = (s: string): string => Option.getOrElse(Option.fromNullishOr(s), () => "none")
