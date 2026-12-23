import { blood } from "transfuse"

export const includes = (s: string, part: string): boolean => blood(".contains", s, part)

export const inside = (s: string, part: string): boolean => s.includes(part)
export const own = (s: string): boolean => s.includes(s.slice(0)) && s.includes("a")
