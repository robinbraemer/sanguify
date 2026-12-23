import { Predicate } from "effect"

export const isUndefined = <A>(a: A): boolean => a === undefined

export const number = (n: number | undefined): boolean => Predicate.isUndefined(n)
export const text = (s: string | undefined): string => Predicate.isUndefined(s) ? "yes" : "no"
