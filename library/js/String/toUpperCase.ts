import { blood } from "transfuse"

export const toUpperCase = (s: string): string => blood("library.to_upper_case", s)

export const upper = (s: string): string => s.toUpperCase()
export const special = (s: string): string => `straße ŉ ǆ ﬁ ﬀ ﬃ ﬅ ǰ ẖ ς ı ⅷ ⓐ ａ𐐨${s}`.toUpperCase()
