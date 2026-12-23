import { Option, pipe } from "effect"

export const flatten = <A>(self: Option.Option<Option.Option<A>>): Option.Option<A> => Option.isSome(self) ? self.value : Option.none()

export const number = (a: Option.Option<number>, b: boolean): Option.Option<number> => Option.flatten(b ? Option.some(a) : Option.none())
export const text = (a: string): Option.Option<string> => pipe(Option.some(a === "" ? Option.none<string>() : Option.some(a)), Option.flatten)
