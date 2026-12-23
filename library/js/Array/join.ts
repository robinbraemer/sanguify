import { blood } from "transfuse"

export const join = (xs: ReadonlyArray<string>, separator = ","): string => blood("std.text.join", xs, separator)

export const joined = (xs: ReadonlyArray<string>, separator: string): string => xs.join(separator)
export const listed = (xs: ReadonlyArray<string>): string => xs.join()
