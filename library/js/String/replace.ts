import { blood } from "transfuse"

export const replace = (s: string, part: string, by: string): string => blood("library.replace_first", s, part, by)

export const one = (s: string, part: string, by: string): string => s.replace(part, by)
export const first = (s: string, by: string): string => `${s}-a-${s}`.replace("a", by)
export const patterns = (s: string, part: string): string => `😀${s}abab`.replace(part, "[$&|$`|$'|$$|$1|$<n>|$]")
export const front = (s: string): string => s.replace("", "$'$&$`")
