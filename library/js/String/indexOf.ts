import { blood } from "transfuse"

export const indexOf = (s: string, part: string): number => blood("library.index_of(str, str) -> i64", s, part)

export const at = (s: string, part: string): number => s.indexOf(part)
export const behind = (s: string, part: string): number => `😀ä${s}${part}`.indexOf(part)
