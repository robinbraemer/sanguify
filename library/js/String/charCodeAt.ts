import { blood } from "transfuse"

export const charCodeAt = (s: string, index: number): number => blood("library.char_code_at(str, f64) -> f64", s, index)

export const code = (s: string, i: number): number => s.charCodeAt(i % 20)
export const halves = (s: string, i: number): number => `😀ä€${s}𐐀`.charCodeAt(i % 16)
export const half = (s: string, i: number): number => `a😀b${s}`.charCodeAt(i / 2)
