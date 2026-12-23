// Loops that don't just count up, and lists that are asked for a place they may not have.
import { Array as Arr } from "effect"

export const down = (xs: ReadonlyArray<number>): number => { let sum = 0; for (let i = xs.length - 1; i >= 0; i--) { if (xs[i]! > 100) break; sum += xs[i]! * i } return sum }
export const steps = (n: number): Array<number> => { const out: Array<number> = []; for (let i = 0, k = 1; i < n % 50; i += 2) { out.push(i * k); k++ } return out }
export const grows = (s: string): number => { const xs = [s]; for (let i = 0; i < xs.length && i < 5; i++) xs.push(s + i); return xs.length }
export const word = (args: ReadonlyArray<string>, i: number): string => args[i] ?? "none"
export const first = (args: ReadonlyArray<string>): string => args[0] ?? ""
export const next = (args: ReadonlyArray<number>, i: number): number => (args[i + 1] ?? i) - 1
export const half = (args: ReadonlyArray<number>, i: number): number => args[i / 2] ?? 7
export const closing = (s: string): number => {
  let depth = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.at(i)
    if (c === "(") depth++
    else if (c === ")") { depth--; if (depth === 0) return i }
  }
  return -1
}
export const same = (s: string | undefined, t: string): boolean => s !== t
export const rounded = (xs: ReadonlyArray<string>, i: number): string => xs[Math.floor(i / 2)] ?? "none"
export const between = (xs: ReadonlyArray<string>, i: number): string => xs[i / 2]!
export const inside = (xs: ReadonlyArray<number>, i: number): number => Arr.reduce(xs, xs[i] ?? 4, (a, b) => a + b % 10)
/** Has the same name as a variable of the comparison. */
export const after = (n: number): number => n + 1
