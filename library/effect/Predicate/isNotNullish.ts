import { Option, Predicate } from "effect"

export const isNotNullish = <A>(a: A): boolean => a === undefined ? false : a === null ? false : true

export const count = (s: string | undefined): number => Predicate.isNotNullish(s) ? 1 : 0
export const text = (s: string | null): string => Predicate.isNotNullish(s) ? "yes" : "no"
export const number = (n: number): boolean => Predicate.isNotNullish(n)
