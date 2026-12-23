import { blood } from "transfuse"

export const trimStart = (s: string): string => blood("library.trim_start", s)

export const clean = (s: string): string => s.trimStart()
export const padded = (s: string): string => ` \t\n${s}\r\n `.trimStart()
export const wide = (s: string): string => `\u00a0\ufeff\u2003${s}\u2028\u3000`.trimStart()
export const kept = (s: string): string => `\u0085${s}\u200b`.trimStart()
export const blank = (s: string): string => `  ${s.slice(0, 0)}\t`.trimStart()
