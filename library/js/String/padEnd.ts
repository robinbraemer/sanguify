import { blood } from "transfuse"

export const padEnd = (s: string, length: number, fill = " "): string =>
  blood("library.pad_end(str, f64, str) -> str", s, length, fill)

export const spaces = (s: string, n: number): string => s.padEnd(n % 40)
export const dots = (s: string): string => s.padEnd(12, ".")
export const filled = (s: string, n: number, fill: string): string => s.padEnd(n % 40, fill)
export const half = (s: string, n: number): string => s.padEnd(n / 2 < 40 ? n / 2 : 40, "ab")
export const emoji = (s: string, n: number): string => `😀${s}`.padEnd(n % 30, "ä😀")
