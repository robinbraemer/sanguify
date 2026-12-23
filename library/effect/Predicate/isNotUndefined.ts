import { Predicate } from "effect"

export const isNotUndefined = <A>(a: A): boolean => a !== undefined

export const number = (n: number | undefined): boolean => Predicate.isNotUndefined(n)
export const text = (s: string | undefined): string => Predicate.isNotUndefined(s) ? "yes" : "no"
