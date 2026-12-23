import { blood } from "transfuse"

export const replaceAll = (s: string, part: string, by: string): string => blood("library.replace_all", s, part, by)

export const all = (s: string, part: string, by: string): string => s.replaceAll(part, by)
export const overlapping = (s: string, by: string): string => `aaaaa${s}aaa`.replaceAll("aa", by)
export const patterns = (s: string, part: string): string => `😀${s}abab`.replaceAll(part, "[$&|$`|$'|$$|$1|$<n>|$]")
export const between = (s: string): string => s.replaceAll("", "-")
export const around = (s: string): string => s.replaceAll("", "<$`|$'|$&>")
