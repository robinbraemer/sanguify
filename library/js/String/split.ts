import { blood } from "transfuse"

export const split = (s: string, separator: string): Array<string> =>
  separator === "" ? blood("library.split_units", s) : blood(".split", s, separator)

export const words = (s: string): Array<string> => s.split(" ")
export const letters = (s: string): Array<string> => s.split("")
export const parts = (s: string, separator: string): Array<string> => s.split(separator)
