import { blood } from "transfuse"

export const startsWith = (s: string, start: string): boolean => blood(".starts_with", s, start)

export const starts = (s: string, start: string): boolean => s.startsWith(start)
export const continues = (s: string, start: string): boolean => (start + s).startsWith(start)
