import { blood } from "transfuse"

export const trimEnd = (s: string): string => blood("library.trim_end", s)

export const clean = (s: string): string => s.trimEnd()
export const padded = (s: string): string => ` \t\n${s}\r\n `.trimEnd()
export const wide = (s: string): string => `\u00a0\ufeff\u2003${s}\u2028\u3000`.trimEnd()
export const kept = (s: string): string => `\u200b${s}\u0085`.trimEnd()
export const blank = (s: string): string => `  ${s.slice(0, 0)}\t`.trimEnd()
