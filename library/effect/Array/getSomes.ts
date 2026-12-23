import { Array, Option, pipe } from "effect"

export const getSomes = <A>(xs: ReadonlyArray<Option.Option<A>>): Array<A> => {
  const out: Array<A> = []
  for (const a of xs) if (Option.isSome(a)) out.push(a.value)
  return out
}

export const numbers = (xs: ReadonlyArray<number>): Array<number> =>
  Array.getSomes(xs.map((x) => x > 0 ? Option.some(x) : Option.none<number>()))
export const texts = (xs: ReadonlyArray<string>): Array<string> =>
  pipe(xs.map((x) => x === "" ? Option.none<string>() : Option.some(x)), Array.getSomes)
export const given = (a: Option.Option<string>, b: Option.Option<string>): Array<string> => Array.getSomes([a, b])
