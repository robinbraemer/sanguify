import { blood } from "transfuse"

export const slice = (s: string, start = 0, end = Number.MAX_SAFE_INTEGER): string =>
  blood("library.slice(str, i64, i64) -> str", s, start, end)

export const between = (s: string, a: number, b: number): string => s.slice(a % 30, b % 30)
export const from = (s: string, a: number): string => s.slice(a)
export const whole = (s: string): string => s.slice()
export const short = (s: string): string => s.slice(1, -1)
export const last = (s: string): string => s.slice(-2)
