import { Option, pipe } from "effect"

export const contains = <A>(self: Option.Option<A>, a: A): boolean => {
  // Effect compares with Equal.equals, for which NaN is equal to NaN
  return Option.isSome(self) && (self.value === a || (self.value !== self.value && a !== a))
}

export const number = (a: Option.Option<number>, b: number): boolean => Option.contains(a, b)
export const half = (a: number, b: number): boolean => Option.contains(Option.some(a / b), b / b)
export const text = (a: Option.Option<string>, b: string): boolean => pipe(a, Option.contains(b))
