import { Option } from "effect"

export const filter = <A>(self: Option.Option<A>, is: (a: A) => boolean): Option.Option<A> => Option.flatMap(self, (a) => is(a) ? Option.some(a) : Option.none())

export const small = (a: Option.Option<number>): Option.Option<number> => Option.filter(a, (n) => n < 100)
export const named = (a: Option.Option<string>, b: string): Option.Option<string> => a.pipe(Option.filter((s) => s !== b), Option.map((s) => `${s}.`))
