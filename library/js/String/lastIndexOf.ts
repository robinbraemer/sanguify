import { blood } from "transfuse"

export const lastIndexOf = (s: string, part: string, position = Number.MAX_SAFE_INTEGER): number =>
  blood("library.last_index_of(str, str, f64) -> i64", s, part, position)

export const at = (s: string, part: string): number => s.lastIndexOf(part)
export const overlapping = (s: string, p: number): number => `aaa${s}aaaa`.lastIndexOf("aa", p % 12)
export const before = (s: string, part: string, p: number): number => `😀ä${s}${part}😀${part}`.lastIndexOf(part, p % 16)
export const empty = (s: string, p: number): number => `😀${s}`.lastIndexOf("", p % 9)
export const half = (s: string, p: number): number => `a😀a${s}a`.lastIndexOf("a", p / 2)
