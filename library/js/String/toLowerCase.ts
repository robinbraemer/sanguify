import { blood } from "transfuse"

export const toLowerCase = (s: string): string => blood("library.to_lower_case", s)

export const lower = (s: string): string => s.toLowerCase()
export const special = (s: string): string => `ÀÉẞΑΒ I ǅ Ⅷ Ⓐ Ａ𐐀İ${s}`.toLowerCase()
