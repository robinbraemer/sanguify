import { blood } from "transfuse"

export const at = (s: string, index: number): string | undefined =>
  blood("library.at_unit(str, f64) -> Option<str>", s, index)

export const one = (s: string, i: number): string | undefined => s.at(i % 20)
export const last = (s: string): string => s.at(-1) ?? "none"
export const wide = (s: string, i: number): string | undefined => `😀äb€${s}xy`.at(i % 16)
export const half = (s: string, i: number): string | undefined => `abc${s}`.at(i / 2)
