import { Option } from "effect"

export const firstSomeOf = <A>(all: ReadonlyArray<Option.Option<A>>): Option.Option<A> => {
  for (const a of all) if (Option.isSome(a)) return a
  return Option.none()
}

export const number = (a: Option.Option<number>, b: Option.Option<number>): Option.Option<number> => Option.firstSomeOf([a, b])
export const text = (xs: ReadonlyArray<string>): Option.Option<string> => Option.firstSomeOf(xs.map((x) => x === "" ? Option.none<string>() : Option.some(x)))
