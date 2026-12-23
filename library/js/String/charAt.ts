import { blood } from "transfuse"

export const charAt = (s: string, index: number): string => blood("library.char_at(str, f64) -> str", s, index)

export const one = (s: string, i: number): string => s.charAt(i % 20)
export const wide = (s: string, i: number): string => `äb€${s}😀`.charAt(i % 16)
export const half = (s: string, i: number): string => `abc${s}`.charAt(i / 2)
