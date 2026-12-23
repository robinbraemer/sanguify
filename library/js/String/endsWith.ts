import { blood } from "transfuse"

export const endsWith = (s: string, end: string): boolean => blood(".ends_with", s, end)

export const ends = (s: string, end: string): boolean => s.endsWith(end)
export const closes = (s: string, end: string): boolean => (s + end).endsWith(end)
