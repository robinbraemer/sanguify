import { blood } from "transfuse"

export const trim = (s: string): string => blood("library.trim", s)

export const clean = (s: string): string => s.trim()
export const padded = (s: string): string => ` \t\n${s}\r\n `.trim()
export const wide = (s: string): string => `\u00a0\ufeff\u2003${s}\u2028\u3000`.trim()
export const kept = (s: string): string => `\u0085${s}\u200b`.trim()
