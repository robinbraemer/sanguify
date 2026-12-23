import { Option } from "effect"

export const orElse = <A, B>(self: Option.Option<A>, other: () => Option.Option<B>): Option.Option<A | B> => Option.isSome(self) ? self : other()

export const second = (a: Option.Option<number>, b: Option.Option<number>): Option.Option<number> => Option.orElse(a, () => b)
export const piped = (a: Option.Option<string>, b: string): Option.Option<string> => a.pipe(Option.orElse(() => Option.some(b)))
