import { Option, Predicate } from "effect"

export const isNullish = <A>(a: A): boolean => a === undefined ? true : a === null ? true : false

export const count = (s: string | undefined): number => Predicate.isNullish(s) ? 1 : 0
export const text = (s: string | null): string => Predicate.isNullish(s) ? "yes" : "no"
export const number = (n: number): boolean => Predicate.isNullish(n)
