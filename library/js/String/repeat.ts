import { blood } from "transfuse"

export const repeat = (s: string, count: number): string => blood("library.repeat(str, f64) -> str", s, count)

export const times = (s: string, n: number): string => s.repeat(n % 20 < 0 ? 0 : n % 20)
export const half = (s: string, n: number): string => s.repeat(n > 0 ? (n % 30) / 2 : -0.5)
export const nothing = (n: number): string => "".repeat(n > 0 ? n : 0)
export const emoji = (n: number): string => "😀ä".repeat(n > 0 ? n % 5 : 0)
