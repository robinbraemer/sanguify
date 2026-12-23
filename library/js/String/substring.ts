import { blood } from "transfuse"

export const substring = (s: string, start: number, end = Number.MAX_SAFE_INTEGER): string =>
  blood("library.substring(str, f64, f64) -> str", s, start, end)

export const between = (s: string, a: number, b: number): string => s.substring(a % 30, b % 30)
export const from = (s: string, a: number): string => s.substring(a)
export const swapped = (s: string): string => `ab${s}cd`.substring(3, -2)
export const half = (s: string, a: number): string => `abc${s}def`.substring(a / 2, 4.5)
export const wide = (s: string, a: number, b: number): string => `😀ä€${s}`.substring(a % 12, b % 12)
